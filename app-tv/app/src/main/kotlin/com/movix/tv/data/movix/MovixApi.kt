package com.movix.tv.data.movix

import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.put
import okhttp3.CacheControl
import okhttp3.HttpUrl
import okhttp3.HttpUrl.Companion.toHttpUrl
import okhttp3.Interceptor
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import okhttp3.Response
import java.io.IOException
import java.net.ConnectException
import java.util.concurrent.TimeUnit

class SourceBody(val body: String, val pending: Boolean)

/** Réponse HTTP qui n'est ni un succès ni une absence connue (404/502). */
class MovixHttpException(val code: Int, message: String) : IOException(message)

@Serializable
data class VipCheck(
    val vip: Boolean = false,
    val expiresAt: JsonElement? = null,
    val duration: JsonElement? = null,
    val reason: String? = null,
) {
    /** `expiresAt` est une date ISO ou `null` (clé à vie) selon la base. */
    val expiresAtText: String? get() = (expiresAt as? JsonPrimitive)?.contentOrNull
}

@Serializable
private data class ExactKey(val data: Data? = null) {
    @Serializable
    data class Data(val key: String? = null)
}

/**
 * Client de la Main API Movix. **Jamais d'en-tête `Origin` ni `Referer`** :
 * `middleware/security.js` répond alors 404 ou une fausse réponse. OkHttp n'en
 * pose aucun de lui-même ; ne pas en ajouter.
 */
class MovixApi(
    http: OkHttpClient,
    private val json: Json,
    val baseUrl: HttpUrl = "https://api.movix.men/".toHttpUrl(),
) {
    private val client = http.newBuilder().addNetworkInterceptor(::keepVipKeyOnHost).build()

    // Une route de sources peut chercher son catalogue pendant de longues
    // secondes. Le client partagé lit en 20 s.
    private val slowClient: OkHttpClient by lazy {
        client.newBuilder().readTimeout(30, TimeUnit.SECONDS).callTimeout(35, TimeUnit.SECONDS).build()
    }

    /** Lève une exception sur erreur réseau ou HTTP ≥ 500 : l'appelant garde alors l'état connu. */
    suspend fun checkVip(key: String): VipCheck = withContext(Dispatchers.IO) {
        val req = Request.Builder().url(url("api/check-vip")).vipKey(key).build()
        client.newCall(req).execute().use { res ->
            if (!res.isSuccessful) throw MovixHttpException(res.code, "check-vip ${res.code}")
            json.decodeFromString(VipCheck.serializer(), res.body.string())
        }
    }

    /**
     * Route de saisie du site : corrige une lettre confondue (« l » pour « I »)
     * et rend la clé exacte, ou `null`. Cinq essais par quart d'heure : seulement
     * pour une clé tapée. L'en-tête est là pour [keepVipKeyOnHost].
     */
    suspend fun exactVipKey(typed: String): String? = withContext(Dispatchers.IO) {
        val body = buildJsonObject { put("code", typed) }.toString().toRequestBody("application/json".toMediaType())
        val req = Request.Builder().url(url("api/verify-access-code")).vipKey(typed).post(body).build()
        client.newCall(req).execute().use { res ->
            if (res.isSuccessful) json.decodeFromString(ExactKey.serializer(), res.body.string()).data?.key?.takeIf { it.isNotBlank() } else null
        }
    }

    /**
     * Réponse d'une route de source : `null` si la source est absente (404,
     * 502, 204), [SourceBody.pending] si le serveur prépare encore la réponse
     * (202). Les autres erreurs remontent.
     *
     * Jamais de `?resolve=1` : les lecteurs s'extraient sur la télé, le
     * serveur n'extrait plus rien pour elle. [vipKey] part en `x-access-key`
     * sur les seules routes qui s'en servent (Bravo et KissKH : le serveur
     * rend alors une adresse qui passe par son relais).
     */
    suspend fun getSource(path: String, query: Map<String, String>, vipKey: String? = null): SourceBody? =
        withContext(Dispatchers.IO) {
            val u = url(path).newBuilder().apply { query.forEach { (k, v) -> addQueryParameter(k, v) } }.build()
            val req = Request.Builder().url(u).apply { if (vipKey != null) vipKey(vipKey) }.build()
            slowClient.newCall(req).execute().use { res ->
                when {
                    res.code == 404 || res.code == 502 || res.code == 204 -> null
                    res.code == 202 -> SourceBody("", pending = true)
                    !res.isSuccessful -> throw MovixHttpException(res.code, "$path ${res.code}")
                    else -> SourceBody(res.body.string(), pending = false)
                }
            }
        }

    /** Segments (intro, générique) d'un titre, ou `null` s'il n'y en a pas. */
    suspend fun segments(type: String, tmdbId: Int, durationSec: Int, season: Int?, episode: Int?): String? =
        withContext(Dispatchers.IO) {
            val u = url("api/segments/$type/$tmdbId").newBuilder().apply {
                addQueryParameter("duration", durationSec.toString())
                if (season != null) addQueryParameter("season", season.toString())
                if (episode != null) addQueryParameter("episode", episode.toString())
            }.build()
            client.newCall(Request.Builder().url(u).build()).execute().use { res ->
                if (res.isSuccessful) res.body.string() else null
            }
        }

    private fun url(path: String): HttpUrl = baseUrl.newBuilder().addPathSegments(path.trimStart('/')).build()

    /** Sans cache : une redirection relue du cache échapperait à [keepVipKeyOnHost]. */
    private fun Request.Builder.vipKey(key: String) = header("x-access-key", key).cacheControl(CacheControl.FORCE_NETWORK)

    /**
     * Une redirection vers un autre domaine (ou de https vers http) n'est pas
     * suivie : OkHttp retire le jeton, mais y enverrait la clé VIP. Elle compte
     * comme une panne, pour que `ApiHostInterceptor` essaie un autre domaine.
     */
    private fun keepVipKeyOnHost(chain: Interceptor.Chain): Response {
        val request = chain.request()
        val response = chain.proceed(request)
        if (request.header("x-access-key") == null) return response
        val target = response.header("Location")?.let(request.url::resolve) ?: return response
        val sameHost = target.host == request.url.host && (target.isHttps || !request.url.isHttps)
        if (sameHost) return response
        response.close()
        throw ConnectException("redirection vers un autre domaine")
    }
}
