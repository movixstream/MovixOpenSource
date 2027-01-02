package com.movix.tv.data.explore

import com.movix.tv.data.local.LocalStore
import com.movix.tv.data.local.iso
import com.movix.tv.data.movix.MovixApi
import com.movix.tv.data.tmdb.TmdbReleaseCountry
import kotlinx.coroutines.CancellationException
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.put
import java.io.IOException
import java.time.Instant
import java.time.LocalDate

/** Sortie d'un film attendue par son alerte ; [path] : mot du site et du serveur. */
enum class MovieRelease(val path: String) { HOME("home"), CINEMA("cinema") }

/** Prochain épisode daté d'une série. */
data class NextEpisode(val season: Int, val episode: Int, val airDate: String)

/**
 * Alertes d'un film pas encore sorti ou de toute une série, et dates relues de toutes les alertes.
 * Port de `movieRelease.ts` et `releaseAlerts.ts` du site, mêmes cas de test
 * (`tests/fixtures/alertes-films.json`, `alertes-series.json`). Fonctions pures.
 */
object ReleaseAlerts {
    /** Clés à part : les anciennes versions ne lisent que des épisodes dans [Explore.ALERTS]. */
    const val MOVIES = "movieReleaseAlerts"
    const val SHOWS = "showReleaseAlerts"
    val KEYS = listOf(Explore.ALERTS, MOVIES, SHOWS)

    private fun day(raw: String?): String? = raw?.take(10)?.takeIf { runCatching { LocalDate.parse(it) }.isSuccess }

    /** Jour de chaque sortie, comme `GET /api/releases` ; [primary] : date principale de TMDB. */
    fun days(countries: List<TmdbReleaseCountry>, primary: String?): Map<MovieRelease, String?> {
        val dates = countries.flatMap { it.dates }.mapNotNull { r -> day(r.day)?.let { r.type to it } }
        fun first(types: IntRange) = dates.filter { it.first in types }.minOfOrNull { it.second }
        val home = first(4..6)
        return mapOf(MovieRelease.HOME to home, MovieRelease.CINEMA to (first(2..3) ?: if (home != null) null else day(primary) ?: first(1..6)))
    }

    /**
     * Sorties qu'on peut encore attendre le jour [today]. Sortie à la maison
     * inconnue : seulement dans l'année du cinéma, TMDB n'a souvent pas la date
     * des films plus anciens.
     */
    fun awaited(days: Map<MovieRelease, String?>, today: String): List<MovieRelease> {
        val cinema = days[MovieRelease.CINEMA]
        val home = days[MovieRelease.HOME]
        val yearAgo = "${today.take(4).toInt() - 1}${today.drop(4)}"
        return listOfNotNull(
            MovieRelease.HOME.takeIf { if (home != null) home > today else cinema == null || cinema >= yearAgo },
            MovieRelease.CINEMA.takeIf { if (cinema != null) cinema > today else home == null },
        )
    }

    private fun id(movie: Int) = "movie_$movie"

    fun has(raw: String?, movie: Int) = id(movie) in readAlerts(raw)

    /** Pose l'alerte d'un film, une par film ; sans date connue, elle attend. */
    fun add(raw: String?, movie: Int, title: String, release: MovieRelease, airDate: String?, daysBefore: Int, now: Instant = Instant.now()): String =
        JsonObject(readAlerts(raw) + (id(movie) to buildJsonObject {
            put("id", id(movie))
            put("movieId", movie)
            put("title", title)
            put("release", release.path)
            put("airDate", airDate)
            put("notifyBeforeDays", daysBefore)
            put("createdAt", iso(now))
            put("dismissed", false)
        })).toString()

    fun remove(raw: String?, movie: Int): String = JsonObject(readAlerts(raw) - id(movie)).toString()

    private fun showId(show: Int) = "show_$show"

    fun hasShow(raw: String?, show: Int) = showId(show) in readAlerts(raw)

    fun isShow(alert: JsonObject) = alert.field("id").orEmpty().startsWith("show_")

    /** Pose l'alerte de toute une série ; sans date connue, elle attend. */
    fun addShow(raw: String?, show: Int, name: String, next: NextEpisode?, daysBefore: Int, now: Instant = Instant.now()): String =
        JsonObject(readAlerts(raw) + (showId(show) to buildJsonObject {
            put("id", showId(show))
            put("showId", show.toString())
            put("showName", name)
            put("season", next?.season)
            put("episode", next?.episode)
            put("airDate", next?.airDate)
            put("notifyBeforeDays", daysBefore)
            put("createdAt", iso(now))
            put("dismissed", false)
        })).toString()

    fun removeShow(raw: String?, show: Int): String = JsonObject(readAlerts(raw) - showId(show)).toString()

    /** Titre d'une alerte pour `GET /api/releases`. */
    fun key(alert: JsonObject): String? = alert.field("movieId")?.let { "movie:$it" }
        ?: alert.field("showId")?.let { if (isShow(alert)) "tv:$it" else "tv:$it:${alert.field("season")}:${alert.field("episode")}" }

    /**
     * L'alerte avec la date du serveur. Date changée : elle redevient active.
     * Titre absent de la réponse, ou épisode sans date : la date connue reste.
     * Une série passe à son prochain épisode.
     */
    fun withDate(alert: JsonObject, dates: JsonObject): JsonObject {
        val found = dates[key(alert) ?: return alert] ?: return alert
        if (isShow(alert)) {
            val next = listOf("season", "episode", "airDate").associateWith { (found as? JsonObject)?.get(it) ?: JsonNull }
            if (next.all { (name, value) -> alert[name] == value }) return alert
            return JsonObject(alert - "lastNotified" + next + ("dismissed" to JsonPrimitive(false)))
        }
        val airDate = if ("movieId" in alert) (found as? JsonObject ?: return alert).field(alert.field("release").orEmpty())
        else (found as? JsonPrimitive)?.contentOrNull ?: return alert
        if (airDate == alert.field("airDate")?.take(10)) return alert
        return JsonObject(alert - "lastNotified" + mapOf("airDate" to (airDate?.let(::JsonPrimitive) ?: JsonNull), "dismissed" to JsonPrimitive(false)))
    }

    /** Toutes les alertes d'une clé ; la même valeur si aucune date n'a changé. */
    fun withDates(raw: String?, dates: JsonObject): String? {
        val all = readAlerts(raw)
        val next = all.mapValues { (_, a) -> if (a is JsonObject) withDate(a, dates) else a }
        return if (next == all) raw else JsonObject(next).toString()
    }
}

internal fun readAlerts(raw: String?): Map<String, JsonElement> =
    raw?.let { runCatching { Json.parseToJsonElement(it) }.getOrNull() } as? JsonObject ?: emptyMap()

internal fun JsonObject.field(name: String): String? = (this[name] as? JsonPrimitive)?.contentOrNull

/** Dates des alertes relues sur le serveur : une sortie peut être repoussée après la pose de l'alerte. */
class AlertDates(private val movix: MovixApi, private val store: LocalStore) {
    private var readAt = 0L

    /** Au plus une fois par heure. Faux sans réponse : une alerte passée est alors gardée, sa date a pu changer. */
    suspend fun refresh(): Boolean {
        val values = store.snapshot()
        val names = ReleaseAlerts.KEYS
        val items = names.flatMap { readAlerts(values[it]).values }.mapNotNull { (it as? JsonObject)?.let(ReleaseAlerts::key) }.distinct()
        if (items.isEmpty() || System.currentTimeMillis() - readAt < 3_600_000) return true
        return try {
            val dates = JsonObject(items.chunked(MAX_ITEMS).flatMap { some ->
                val body = movix.getSource("api/releases", mapOf("items" to some.joinToString(",")))?.body ?: throw IOException("dates de sortie absentes")
                (Json.parseToJsonElement(body).jsonObject["dates"] as? JsonObject).orEmpty().toList()
            }.toMap())
            readAt = System.currentTimeMillis()
            names.filter { ReleaseAlerts.withDates(values[it], dates) != values[it] }.forEach { name -> store.update(name) { ReleaseAlerts.withDates(it, dates) } }
            true
        } catch (e: CancellationException) {
            throw e
        } catch (e: Exception) {
            android.util.Log.w("MovixAlertes", "dates non relues : ${e.message}")
            false
        }
    }

    private companion object {
        /** Le serveur n'en accepte pas plus par appel. */
        const val MAX_ITEMS = 50
    }
}
