package com.movix.tv.data.net

import android.content.Context
import android.util.Log
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import okhttp3.CacheControl
import okhttp3.Call
import okhttp3.Callback
import okhttp3.Interceptor
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.Response
import okhttp3.HttpUrl.Companion.toHttpUrlOrNull
import java.io.IOException
import java.net.ConnectException
import java.net.UnknownHostException
import java.util.concurrent.CompletableFuture
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.TimeUnit
import javax.net.ssl.SSLException

/**
 * Domaine actuel de la Main API, trouvé comme l'appli mobile
 * (app/src/services/addressResolver.ts) : rentry.co/movix donne un miroir,
 * son `address.json` la liste des domaines actifs, principal en tête.
 *
 * Les FAI bloquent les anciens domaines par DNS (Bouygues : tous sauf le
 * principal) : on garde le premier `api.<domaine>` qui répond vraiment en
 * HTTPS. Une page de blocage n'a pas de certificat valide, elle est écartée.
 * Un domaine qui redirige vers un autre est écarté lui aussi : la clé VIP ne
 * suit pas la redirection.
 *
 * Ces listes ne font qu'ordonner les domaines connus ([OFFICIAL_DOMAINS], plus
 * ceux acceptés sur la télé). Un domaine inconnu ne sert qu'une fois accepté :
 * voir [proposed].
 */
class ApiHostResolver(context: Context, base: OkHttpClient, private val json: Json) {
    private val prefs = context.getSharedPreferences("movix_api_host", Context.MODE_PRIVATE)
    private val probe = base.newBuilder()
        .connectTimeout(4, TimeUnit.SECONDS)
        .readTimeout(5, TimeUnit.SECONDS)
        .callTimeout(8, TimeUnit.SECONDS)
        .build()
    private val lock = Any()

    /** Domaines acceptés sur la télé, en plus de ceux du projet. */
    @Volatile private var accepted: Set<String> = prefs.getStringSet(ACCEPTED, null).orEmpty()

    @Volatile private var host: String? = prefs.getString(KEY, null)?.takeIf { it.removePrefix("api.") in trusted() }

    /** Refusés jusqu'au prochain lancement : chaque appel en échec relance la recherche. */
    private val refused = ConcurrentHashMap.newKeySet<String>()
    private val _proposed = MutableStateFlow<String?>(null)
    /** Domaine inconnu annoncé quand aucun domaine connu ne l'est plus : à accepter ([accept]) ou non ([refuse]). */
    val proposed: StateFlow<String?> = _proposed.asStateFlow()

    private fun trusted() = OFFICIAL_DOMAINS + (accepted - OFFICIAL_DOMAINS.toSet())

    /** Domaine du site déjà connu, sans recherche ; `null` avant la première. */
    val site: String? get() = host?.removePrefix("api.")

    /** Hôte à utiliser : celui gardé, sinon une recherche bloquante (premier lancement). */
    fun current(): String = host ?: synchronized(lock) { host ?: resolve(exclude = null) }

    /** [failed] ne répond plus : nouvelle recherche, une seule à la fois. */
    fun refresh(failed: String): String = synchronized(lock) {
        host?.takeIf { it != failed } ?: resolve(exclude = failed)
    }

    /** À appeler hors du fil de l'écran : une recherche en cours est attendue. */
    fun accept(domain: String) = synchronized(lock) {
        _proposed.value = null
        accepted = accepted + domain
        prefs.edit().putStringSet(ACCEPTED, accepted).apply()
        keep("api.$domain")
    }

    fun refuse(domain: String) {
        refused += domain
        _proposed.value = null
    }

    private fun resolve(exclude: String?): String {
        val active = activeDomains()
        val trusted = trusted()
        val known = (active.filter { it in trusted } + trusted).distinct().map { "api.$it" }
        val found = firstAnswering(known - setOfNotNull(exclude))
        // Une adresse encore annoncée répond : rien à demander.
        if (found == null || (active.isNotEmpty() && active.none { it in trusted })) {
            val unknown = active.filter { it !in trusted && it !in refused && PLAIN_DOMAIN.matches(it) }
            firstAnswering(unknown.map { "api.$it" })?.let { _proposed.value = it.removePrefix("api.") }
        }
        return keep(found ?: CANONICAL)
    }

    private fun keep(chosen: String): String {
        Log.i(TAG, "API : $chosen")
        host = chosen
        prefs.edit().putString(KEY, chosen).apply()
        return chosen
    }

    /** Essayés tous ensemble ; rend le premier de la liste qui répond, dès que ceux d'avant ont échoué. */
    private fun firstAnswering(hosts: List<String>): String? {
        val tries = hosts.map { api ->
            val answer = CompletableFuture<Boolean>()
            val call = probe.newCall(Request.Builder().url("https://$api/").head().cacheControl(CacheControl.FORCE_NETWORK).build())
            call.enqueue(object : Callback {
                override fun onFailure(call: Call, e: IOException) { answer.complete(false) }
                override fun onResponse(call: Call, response: Response) = response.use { answer.complete(it.request.url.host == api); Unit }
            })
            Triple(api, answer, call)
        }
        return try {
            tries.firstOrNull { (_, answer) -> answer.get() }?.first
        } finally {
            tries.forEach { (_, _, call) -> call.cancel() }
        }
    }

    /** Domaines actifs d'après address.json, en passant par le miroir de rentry. */
    private fun activeDomains(): List<String> {
        val mirrors = (listOfNotNull(rentryMirror()) + RESOLVER_HOSTS).distinct()
        for (mirror in mirrors) {
            val body = fetch("https://$mirror/address.json") ?: continue
            val root = runCatching { json.parseToJsonElement(body).jsonObject }.getOrNull() ?: continue
            val list = buildList {
                urlOf(root["primary"] as? JsonObject)?.let(::add)
                runCatching { root["active"]!!.jsonArray }.getOrNull()?.forEach { urlOf(it as? JsonObject)?.let(::add) }
            }.mapNotNull { it.toHttpUrlOrNull()?.host?.removePrefix("www.") }
            if (list.isNotEmpty()) return list
        }
        return emptyList()
    }

    private fun urlOf(o: JsonObject?): String? = o?.get("url")?.jsonPrimitive?.contentOrNull

    /** Premier lien de la page rentry qui n'est pas rentry lui-même. */
    private fun rentryMirror(): String? {
        val html = fetch("https://rentry.co/movix") ?: return null
        val scope = Regex("<article\\b[^>]*>([\\s\\S]*?)</article>", RegexOption.IGNORE_CASE).find(html)?.groupValues?.get(1) ?: html
        return Regex("href=[\"']https?://([^/\"'\\s?#]+)", RegexOption.IGNORE_CASE).findAll(scope)
            .map { it.groupValues[1].lowercase() }
            .firstOrNull { !it.endsWith("rentry.co") && it.contains('.') }
    }

    private fun fetch(url: String): String? = runCatching {
        probe.newCall(Request.Builder().url(url).cacheControl(CacheControl.FORCE_NETWORK).build()).execute().use {
            if (it.isSuccessful) it.body.string() else null
        }
    }.getOrNull()

    companion object {
        /** Hôte écrit dans le code (MovixApi) ; remplacé à la volée par l'intercepteur. */
        const val CANONICAL = "api.movix.men"
        private const val KEY = "host"
        private const val ACCEPTED = "accepted"
        private const val TAG = "MovixApiHost"
        private val RESOLVER_HOSTS = listOf("movix.online")
        /** Domaines du projet, les mêmes sur Apple TV et LG. Un domaine abandonné doit en sortir. */
        private val OFFICIAL_DOMAINS = listOf(
            "movix.ninja", "movix.tokyo", "movix.miami", "movix.dog", "movix.luxe", "movix.men", "movix.fun",
            "movix.show", "movix.date", "movix.chat", "movix.golf", "movix.cloud", "movix.cash",
        )
        /** Nom en ASCII simple : montré tel quel, il ne peut pas en imiter un autre. */
        private val PLAIN_DOMAIN = Regex("(?!.*xn--)[a-z0-9-]+(\\.[a-z0-9-]+)+")
    }
}

/**
 * Envoie les appels à `*.movix.men` (code de l'appli et userscript
 * d'extraction : api, proxiesembed) vers le domaine actuel ; un essai de plus
 * sur un autre domaine s'il ne répond plus, ou s'il redirige un appel qui
 * porte la clé VIP (`MovixApi.keepVipKeyOnHost`).
 */
class ApiHostInterceptor(private val resolver: ApiHostResolver) : Interceptor {
    override fun intercept(chain: Interceptor.Chain): Response {
        val request = chain.request()
        val sub = subdomainOf(request.url.host) ?: return chain.proceed(request)
        val api = resolver.current()
        try {
            return chain.proceed(request.onDomain(sub, api))
        } catch (e: IOException) {
            if (e !is UnknownHostException && e !is ConnectException && e !is SSLException) throw e
            val next = resolver.refresh(failed = api)
            if (next == api) throw e
            return chain.proceed(request.onDomain(sub, next))
        }
    }

    /** `api.movix.men` → `api` ; `null` pour un hôte d'un autre domaine. */
    private fun subdomainOf(host: String): String? =
        if (host.endsWith(".$CANONICAL_DOMAIN")) host.removeSuffix(".$CANONICAL_DOMAIN") else null

    private fun Request.onDomain(sub: String, apiHost: String): Request {
        val host = "$sub.${apiHost.removePrefix("api.")}"
        return if (url.host == host) this else newBuilder().url(url.newBuilder().host(host).build()).build()
    }

    private companion object {
        val CANONICAL_DOMAIN = ApiHostResolver.CANONICAL.removePrefix("api.")
    }
}
