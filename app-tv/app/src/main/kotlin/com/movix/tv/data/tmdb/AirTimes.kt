package com.movix.tv.data.tmdb

import android.content.Context
import com.movix.tv.R
import java.io.IOException
import java.time.Instant
import java.time.LocalDate
import java.time.OffsetDateTime
import java.time.ZonedDateTime
import java.time.format.DateTimeFormatter
import java.time.temporal.ChronoUnit
import java.util.Locale
import kotlin.math.abs
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.Json
import okhttp3.HttpUrl
import okhttp3.HttpUrl.Companion.toHttpUrl
import okhttp3.OkHttpClient
import okhttp3.Request

/**
 * Heure exacte de sortie d'un épisode, donnée par TVmaze (sans clé). Même règle
 * que `src/utils/episodeDates.ts` et `app-webos/src/app/lib/start.ts` ; cas
 * communs : `tests/fixtures/heure-de-sortie.json`.
 */
class AirTimes(
    private val http: OkHttpClient,
    private val json: Json,
    private val tmdb: TmdbApi,
    private val baseUrl: HttpUrl = "https://api.tvmaze.com/".toHttpUrl(),
) {
    /** `null` si l'heure est inconnue, ou si TVmaze parle d'un autre épisode que TMDB ([day]). */
    suspend fun of(tvId: Int, season: Int, episode: Int, day: String): Instant? {
        val ids = tmdb.externalIds(tvId)
        val imdb = ids.imdbId?.takeIf { IMDB.matches(it) }
        val show = when {
            imdb != null -> get<Show>("lookup/shows", mapOf("imdb" to imdb))
            ids.tvdbId != null -> get<Show>("lookup/shows", mapOf("thetvdb" to "${ids.tvdbId}"))
            else -> return null
        }
        val ep = get<Airing>("shows/${show.id}/episodebynumber", mapOf("season" to "$season", "number" to "$episode"))
        return if (ep.airdate == day) exact(ep.airtime, ep.airstamp) else null
    }

    private suspend inline fun <reified T> get(path: String, params: Map<String, String>): T {
        val url = baseUrl.newBuilder().addPathSegments(path).apply { params.forEach { (k, v) -> addQueryParameter(k, v) } }.build()
        val body = withContext(Dispatchers.IO) {
            http.newCall(Request.Builder().url(url).build()).execute().use { res ->
                if (!res.isSuccessful) throw IOException("TVmaze ${res.code}")
                res.body.string()
            }
        }
        return json.decodeFromString(body)
    }

    @Serializable
    private data class Show(val id: Int)

    @Serializable
    private data class Airing(val airdate: String? = null, val airtime: String? = null, val airstamp: String? = null)

    companion object {
        private val IMDB = Regex("tt\\d+")
        private val TIME = Regex("(?:[01]\\d|2[0-3]):[0-5]\\d")

        /** TVmaze invente un [airstamp] quand [airtime] est vide. */
        fun exact(airtime: String?, airstamp: String?): Instant? =
            if (airtime == null || !TIME.matches(airtime)) null
            else runCatching { OffsetDateTime.parse(airstamp.orEmpty()).toInstant() }.getOrNull()

        /** L'heure ne change la réponse que la veille, le jour même ou le lendemain. */
        fun needed(airDate: String?, today: LocalDate = LocalDate.now()): Boolean =
            runCatching { LocalDate.parse(airDate.orEmpty()) }.getOrNull()?.let { abs(ChronoUnit.DAYS.between(today, it)) <= 1 } == true

        /** « À venir · aujourd’hui à 21:00 » ; `null` si l'instant est passé. */
        fun label(context: Context, instant: Instant): String? {
            val locale = EpisodeDates.locale(context)
            val (text, values) = parts(instant, ZonedDateTime.now(), locale) ?: return null
            return context.getString(text, *values.toTypedArray())
        }

        internal fun parts(instant: Instant, now: ZonedDateTime, locale: Locale): Pair<Int, List<String>>? {
            if (!instant.isAfter(now.toInstant())) return null
            val at = instant.atZone(now.zone)
            val time = at.format(DateTimeFormatter.ofPattern(if (locale.language == "fr") "HH:mm" else "hh:mm a", locale))
            return when (at.toLocalDate()) {
                now.toLocalDate() -> R.string.airing_today to listOf(time)
                now.toLocalDate().plusDays(1) -> R.string.airing_tomorrow to listOf(time)
                else -> R.string.airing_at to listOf(EpisodeDates.format(at.toLocalDate(), locale), time)
            }
        }
    }
}
