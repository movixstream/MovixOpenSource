package com.movix.tv.data.account

import com.movix.tv.data.live.LiveChannel
import com.movix.tv.data.movix.PlayRequest
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put
import okhttp3.HttpUrl
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import java.io.IOException
import java.util.Calendar

/**
 * Ce que la télé regarde, au format de `POST /api/wrapped/track` (type
 * `viewing`) : `movie`, `tv` ou `anime` (épisode d'anime-sama numéroté comme
 * sur le site), avec l'id TMDB ; `live-tv`, avec l'id et le nom de la chaîne.
 */
data class WrappedView(
    val contentType: String,
    val contentId: String,
    val season: Int? = null,
    val episode: Int? = null,
    val title: String? = null,
) {
    companion object {
        fun of(channel: LiveChannel) = WrappedView("live-tv", channel.id, title = channel.name)

        /** `null` : mode anime pas encore décidé (reprise depuis l'accueil), on attend. */
        fun of(req: PlayRequest): WrappedView? = when {
            !req.isTv -> WrappedView("movie", req.tmdbId.toString())
            req.anime == null -> null
            else -> WrappedView(if (req.isAnimeMode) "anime" else "tv", req.tmdbId.toString(), req.season ?: 1, req.episode ?: 1)
        }
    }
}

/**
 * Cumul du temps de visionnage pour le Wrapped, comme `wrappedTrackerCore.ts`
 * du site :
 * - le temps ne compte que si la lecture est active, l'appli au premier plan
 *   et une cible connue ;
 * - le temps cumulé appartient à la cible en cours : un changement (épisode
 *   suivant, fermeture du lecteur) envoie d'abord le reste à l'ancienne ;
 * - un envoi raté (réseau, 429, 5xx) garde son temps pour l'envoi suivant,
 *   dans la limite d'un envoi accepté par le serveur (60 s).
 *
 * Tous les appels se font sur le même fil (celui du lecteur). [ownerScope]
 * porte les envois qui retouchent le cumul ; [detachedScope] ceux qui doivent
 * finir même quand le lecteur se ferme (reste d'une cible quittée).
 */
class WrappedTracker<T : Any>(
    private val now: () -> Long,
    private val send: suspend (T, Int) -> Boolean,
    private val ownerScope: CoroutineScope,
    private val detachedScope: CoroutineScope,
) {
    private var target: T? = null
    private var active = false
    private var visible = true
    private var pending = 0.0
    private var since: Long? = null
    private var sending = false

    val pendingSeconds: Double get() = pending

    private fun counting() = active && visible && target != null

    // Verse la tranche écoulée dans le cumul, puis repart de maintenant.
    private fun harvest() {
        val t = now()
        since?.let { start ->
            val elapsed = (t - start) / 1000.0
            if (elapsed > 0 && elapsed < MAX_GAP_SECONDS) pending = minOf(MAX_SECONDS_PER_SEND.toDouble(), pending + elapsed)
        }
        since = if (counting()) t else null
    }

    private suspend fun flush(minSeconds: Int): Boolean {
        harvest()
        val sent = target
        if (sending || sent == null || pending < minSeconds) return false
        val seconds = pending.toInt()
        if (seconds < 1) return false
        pending -= seconds
        sending = true
        val delivered = try { send(sent, seconds) } catch (e: IOException) { false }
        sending = false
        // La cible a pu changer pendant l'envoi : ce temps ne lui appartient pas.
        if (!delivered && target == sent) pending = minOf(MAX_SECONDS_PER_SEND.toDouble(), pending + seconds)
        return !delivered
    }

    /** Appelé souvent : ne fait rien tant que la cible ne change pas. */
    fun setTarget(next: T?) {
        if (next == target) return
        harvest()
        val previous = target
        val seconds = pending.toInt()
        target = next
        pending = 0.0
        since = if (counting()) now() else null
        if (previous != null && seconds >= 1) {
            detachedScope.launch { runCatching { send(previous, seconds) } }
        }
    }

    fun setActive(next: Boolean) {
        if (next == active) return
        harvest()
        active = next
        since = if (counting()) now() else null
    }

    fun setVisible(next: Boolean) {
        if (next == visible) return
        harvest()
        visible = next
        since = if (counting()) now() else null
        // Appli en fond : elle peut être tuée, on envoie ce qu'on a.
        if (!next) ownerScope.launch { flush(MIN_SECONDS_TO_SEND) }
    }

    /** Envoi périodique (toutes les 30 s). `true` : envoi raté, à retenter vite. */
    suspend fun tick(): Boolean = flush(MIN_SECONDS_TO_SEND)

    /** Envoi toutes les 30 s, jusqu'à l'annulation ; un envoi raté est retenté une fois, 4 s après. */
    suspend fun run(): Nothing {
        while (true) {
            delay(SEND_INTERVAL_MS)
            if (tick()) {
                delay(RETRY_DELAY_MS)
                tick()
            }
        }
    }

    companion object {
        /** En dessous, un envoi périodique ne vaut pas une requête. */
        const val MIN_SECONDS_TO_SEND = 5
        /** Un trou aussi long entre deux relevés = télé en veille : rien n'est compté. */
        const val MAX_GAP_SECONDS = 60
        /** Durée maximale d'un envoi côté serveur. */
        const val MAX_SECONDS_PER_SEND = 60
        const val SEND_INTERVAL_MS = 30_000L
        /** Le serveur ne crédite que le temps réel récent : un seul nouvel essai, vite. */
        const val RETRY_DELAY_MS = 4_000L
    }
}

/** `POST /api/wrapped/track` avec le jeton de la télé, comme le hook `useWrappedTracker` du site. */
class WrappedApi(private val client: OkHttpClient, private val baseUrl: HttpUrl) {

    /**
     * `true` : livré, ou refus définitif (4xx hors 429, pas de compte) : le
     * temps est abandonné. `false` : à retenter (réseau, 429, 5xx).
     */
    suspend fun track(account: Account?, view: WrappedView, seconds: Int, now: Calendar = Calendar.getInstance()): Boolean {
        if (account == null) return true
        val body = payload(account, view, seconds, now).toString().toRequestBody(JSON)
        val url = baseUrl.newBuilder().addPathSegments("api/wrapped/track").build()
        val req = Request.Builder().url(url).header("Authorization", "Bearer ${account.token}").post(body).build()
        return withContext(Dispatchers.IO) {
            try {
                client.newCall(req).execute().use { res -> res.isSuccessful || (res.code in 400..499 && res.code != 429) }
            } catch (e: IOException) {
                false
            }
        }
    }

    companion object {
        private val JSON = "application/json".toMediaType()

        fun payload(account: Account, view: WrappedView, seconds: Int, now: Calendar): JsonObject = buildJsonObject {
            put("userId", account.userId)
            put("profileId", account.profileId)
            put("type", "viewing")
            put("month", now.get(Calendar.MONTH) + 1)
            put("year", now.get(Calendar.YEAR))
            put("duration", seconds)
            put("contentType", view.contentType)
            put("contentId", view.contentId)
            view.title?.let { put("contentTitle", it) }
            view.season?.let { put("seasonNumber", it) }
            view.episode?.let { put("episodeNumber", it) }
            put("hourOfDay", now.get(Calendar.HOUR_OF_DAY))
        }
    }
}
