package com.movix.tv.data.explore

import com.movix.tv.data.local.Library
import com.movix.tv.data.local.Shelf
import com.movix.tv.data.local.ShelfEntry
import com.movix.tv.data.local.Shelves
import com.movix.tv.data.local.iso
import com.movix.tv.data.tmdb.Genres
import com.movix.tv.data.tmdb.MediaItem
import com.movix.tv.data.tmdb.MediaType
import com.movix.tv.data.tmdb.RowSpec
import com.movix.tv.data.tmdb.TmdbItem
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put
import java.time.Duration
import java.time.Instant
import java.time.ZoneId
import java.util.Locale

enum class DiscoverSort { POPULAR, RATING, NEWEST, OLDEST, VOTES }

/** Origine d'une œuvre, avec les paramètres TMDB qui la choisissent ; [genre] : « K-Drama » donne les mêmes titres que le raccourci du site. */
enum class DiscoverOrigin(val param: String, val value: String, val language: String? = null, val genre: Int? = null) {
    FRENCH("with_original_language", "fr"),
    AMERICAN("with_origin_country", "US"),
    BRITISH("with_origin_country", "GB"),
    KOREAN("with_origin_country", "KR", language = "ko", genre = 18),
    JAPANESE("with_origin_country", "JP"),
    CHINESE("with_origin_country", "CN"),
    THAI("with_origin_country", "TH"),
    TURKISH("with_origin_country", "TR"),
    INDIAN("with_origin_country", "IN"),
    SPANISH("with_original_language", "es"),
    NORDIC("with_origin_country", "SE|DK|NO|FI|IS"),
}

/** [years] : première et dernière année ; [provider] : plateforme TMDB, en France ; [keyword] : mot-clé TMDB. */
data class DiscoverFilter(
    val type: MediaType = MediaType.MOVIE,
    val genres: Set<Int> = emptySet(),
    val sort: DiscoverSort = DiscoverSort.POPULAR,
    val years: Pair<Int, Int>? = null,
    val minRating: Int = 0,
    val origin: DiscoverOrigin? = null,
    val provider: Int? = null,
    val keyword: Int? = null,
) : java.io.Serializable {
    fun params(now: Instant = Instant.now(), zone: ZoneId = ZoneId.systemDefault()): Map<String, String> = buildMap {
        val date = if (type == MediaType.MOVIE) "primary_release_date" else "first_air_date"
        put("sort_by", when (sort) {
            DiscoverSort.POPULAR -> "popularity.desc"
            DiscoverSort.RATING -> "vote_average.desc"
            DiscoverSort.NEWEST -> "$date.desc"
            DiscoverSort.OLDEST -> "$date.asc"
            DiscoverSort.VOTES -> "vote_count.desc"
        })
        put("include_adult", "false")
        val wanted = genres + setOfNotNull(origin?.genre)
        if (wanted.isNotEmpty()) put("with_genres", wanted.sorted().joinToString(","))
        keyword?.let { put("with_keywords", "$it") }
        // Rien qui ne soit pas encore sorti, comme sur le site.
        val today = Explore.day(now, zone)
        put("$date.lte", listOfNotNull(today, years?.let { "${it.second}-12-31" }).min())
        if (years != null) put("$date.gte", "${years.first}-01-01")
        if (minRating > 0) put("vote_average.gte", minRating.toString())
        // Peu de votes : la moyenne ne veut rien dire, et le tri par date commence par des fiches vides.
        if (minRating > 0 || sort == DiscoverSort.RATING) put("vote_count.gte", "100")
        else if (sort == DiscoverSort.NEWEST || sort == DiscoverSort.OLDEST) put("vote_count.gte", "5")
        origin?.let {
            put(it.param, it.value)
            it.language?.let { code -> put("with_original_language", code) }
        }
        provider?.let {
            put("with_watch_providers", it.toString())
            put("watch_region", "FR")
        }
    }

    fun spec() = RowSpec(id = "discover", title = "", titleEn = "", path = "/discover/${type.path}", fallbackType = type, params = { params() }, described = true)

    /** Même filtre pour l'autre type ; un genre sans équivalent est retiré. */
    fun with(type: MediaType): DiscoverFilter {
        val known = Genres.filters(type)
        val same = if (type == MediaType.MOVIE) TO_MOVIE else TO_TV
        return copy(type = type, genres = genres.mapNotNull { if (it in known) it else same[it] }.toSet())
    }

    companion object {
        /** Mot-clé TMDB « anime » : le genre Animation seul prend aussi les productions occidentales. */
        const val ANIME_KEYWORD = 210024
        private val TO_TV = mapOf(28 to 10759, 12 to 10759, 878 to 10765, 14 to 10765, 10752 to 10768)
        private val TO_MOVIE = mapOf(10759 to 28, 10765 to 878, 10768 to 10752, 10762 to 10751)
    }
}

data class SagaProgress(val watched: List<Int>, val next: Int?)

/**
 * Sortie d'un jour (`AAAA-MM-JJ`) ; [mine] : titre d'« À voir », des alertes ou de « Reprendre » ;
 * [last] : dernier épisode, quand plusieurs d'une même saison sortent le même jour.
 */
data class CalendarEvent(
    val day: String, val type: MediaType, val id: Int, val kind: Kind, val mine: Boolean,
    val season: Int? = null, val episode: Int? = null, val last: Int? = null, val anime: AnimeRelease? = null,
) {
    enum class Kind { CINEMA, DIGITAL, SERIES, EPISODE, ANIME }

    val key: String get() = "${type.path}:$id" + when (kind) {
        Kind.EPISODE -> ":$season:$episode"
        Kind.ANIME -> ":anime:$day:${anime?.label}:${anime?.lang}"
        else -> ""
    }
}

/** Sortie d'un animé : heure d'ici, épisode et langue. */
data class AnimeRelease(val time: String?, val label: String, val lang: String, val delayed: Boolean, val estimated: Boolean)

/** Alerte à montrer ; [release] : sortie d'un film, `null` pour un épisode. */
data class DueAlert(val id: String, val title: String, val season: Int?, val episode: Int?, val release: MovieRelease?, val airDate: String)

/** Règles d'« Explorer » (cas communs : `tests/fixtures/explorer.json`). Fonctions pures. */
object Explore {
    const val CALENDAR_DAYS = 30L
    const val ALERTS = "episodeReleaseAlerts"

    fun day(at: Instant, zone: ZoneId = ZoneId.systemDefault()): String = at.atZone(zone).toLocalDate().toString()

    private val sagaSuffix = Regex("""\s*(?:[-–—:]\s*(?:saga|collection)|\s+collection)\s*$""", RegexOption.IGNORE_CASE)

    /** Nom à afficher, sans le suffixe de TMDB (`stripSagaSuffix` du site) ; les listes gardent le nom complet. */
    fun sagaName(name: String): String = name.replace(sagaSuffix, "").trim().ifEmpty { name }

    /** « 2001 – 2011 », « 2001 » pour une seule année, `null` sans date connue. */
    fun sagaYears(dates: List<String?>): String? {
        val years = dates.mapNotNull { it?.take(4)?.toIntOrNull() }.filter { it > 0 }
        return if (years.isEmpty()) null else setOf(years.min(), years.max()).joinToString(" – ")
    }

    /** Note moyenne ; un film sans note (pas encore sorti) ne la tire pas vers le bas. */
    fun sagaRating(ratings: List<Double?>): Double? = ratings.filterNotNull().filter { it > 0 }.takeIf { it.isNotEmpty() }?.average()

    /** Ordre de sortie ; sans date, à la fin. */
    fun <T> sagaOrder(parts: List<T>, date: (T) -> String?): List<T> = parts.sortedBy { date(it)?.ifEmpty { null } ?: "9999" }

    /** Films marqués « Vu », et le prochain à voir parmi ceux qui sont sortis. [films] : identifiant et date de sortie ; [today] : `AAAA-MM-JJ`. */
    fun sagaProgress(films: List<Pair<Int, String?>>, values: Map<String, String>, today: String): SagaProgress {
        val watched = films.map { it.first }.filter { Shelves.has(values, Shelf.WATCHED, ShelfEntry(it, "movie", "", null)) }
        return SagaProgress(watched, films.firstOrNull { (id, date) -> id !in watched && !date.isNullOrEmpty() && date <= today }?.first)
    }

    enum class LuckyError { DOWN, NONE }

    /** Titres à tirer « Au hasard » ; une page en panne vaut `null`. Un résumé et une image, affiche ou grande image. Sans titre : la panne d'abord, sinon rien n'est permis à ce profil. */
    fun lucky(pages: List<List<MediaItem>?>): Pair<List<MediaItem>, LuckyError?> {
        val pool = pages.filterNotNull().flatten().filter { it.overview.isNotBlank() && (it.posterPath ?: it.backdropPath) != null }.distinctBy { it.key }
        return pool to if (pool.isNotEmpty()) null else if (null in pages) LuckyError.DOWN else LuckyError.NONE
    }

    /** Séries dont les prochains épisodes intéressent, comme sur le site : « À voir » et « Reprendre », cent au plus de chaque. */
    fun followedShows(values: Map<String, String>, hidden: Map<String, String> = emptyMap()): List<Int> {
        val resumed = Library.continueWatching(values, hidden).filter { it.type == MediaType.TV }.map { it.id }
        val listed = Shelves.entries(values, Shelf.WATCHLIST).filter { it.type == MediaType.TV.path }.map { it.id }
        return (resumed.take(100) + listed.take(100)).distinct()
    }

    /** L'alerte d'un épisode vaut pour lui seul ; celle d'une série, pour son prochain épisode ; celle d'un film, pour la sortie choisie. */
    fun alertEvents(values: Map<String, String>): List<CalendarEvent> = episodeEvents(values) + readAlerts(values[ReleaseAlerts.MOVIES]).values.mapNotNull { raw ->
        val alert = raw as? JsonObject ?: return@mapNotNull null
        val kind = if (alert.field("release") == MovieRelease.CINEMA.path) CalendarEvent.Kind.CINEMA else CalendarEvent.Kind.DIGITAL
        CalendarEvent(alert.field("airDate")?.take(10) ?: return@mapNotNull null, MediaType.MOVIE, alert.field("movieId")?.toIntOrNull() ?: return@mapNotNull null, kind, true)
    }

    private fun episodeEvents(values: Map<String, String>): List<CalendarEvent> =
        (readAlerts(values[ALERTS]).values + readAlerts(values[ReleaseAlerts.SHOWS]).values).mapNotNull { raw ->
        val alert = raw as? JsonObject ?: return@mapNotNull null
        CalendarEvent(
            alert.field("airDate")?.take(10) ?: return@mapNotNull null, MediaType.TV, alert.field("showId")?.toIntOrNull() ?: return@mapNotNull null,
            CalendarEvent.Kind.EPISODE, true, alert.field("season")?.toIntOrNull() ?: return@mapNotNull null, alert.field("episode")?.toIntOrNull() ?: return@mapNotNull null,
        )
    }

    /** Un titre une seule fois (la première liste l'emporte), une carte par saison et par jour, titres suivis d'abord. */
    fun calendar(lists: List<List<CalendarEvent>>, from: String, to: String): List<Pair<String, List<CalendarEvent>>> =
        withoutRepeats(lists.flatten()).filter { it.day in from..to }.distinctBy { it.key }
            .groupBy { it.day }.toSortedMap().map { (day, events) -> day to oneBySeason(events).sortedByDescending { it.mine } }

    /** Une sortie s'efface devant l'épisode du même jour, qui dit plus. */
    private fun withoutRepeats(events: List<CalendarEvent>): List<CalendarEvent> {
        fun told(e: CalendarEvent) = e.kind == CalendarEvent.Kind.EPISODE || e.kind == CalendarEvent.Kind.ANIME
        fun title(e: CalendarEvent) = "${e.day}:${e.type.path}:${e.id}"
        val same = events.filter(::told).mapTo(HashSet(), ::title)
        return events.filter { told(it) || title(it) !in same }
    }

    /** Journaux, talk-shows, téléréalité, feuilletons : diffusés chaque jour, ils noieraient le reste. */
    val AIRING_GENRES_EXCLUDED = listOf(10763, 10767, 10764, 10766)

    /** Une nouvelle série sort une fois : seuls les journaux et les talk-shows sont écartés. */
    val NEW_SHOW_GENRES_EXCLUDED = listOf(10763, 10767)

    /** Pays des dates de sortie, selon la langue (`fr-FR` → `FR`) : un film ne sort pas partout le même jour. */
    fun region(language: String): String = language.substringAfter('-', "FR")

    /** Chaque série coûte deux requêtes : au-delà, le calendrier met trop longtemps à s'afficher. */
    private const val MAX_AIRING_SHOWS = 40

    /** Séries dont on cherche les épisodes : les plus populaires, puis les plus votées ([known]), en plus du plafond. */
    fun airingShows(today: List<TmdbItem>, week: List<TmdbItem>, airing: List<TmdbItem>, known: List<TmdbItem>): List<Int> {
        // `/tv/airing_today` et `/tv/on_the_air` ne savent pas écarter un genre.
        val daily = (today + week).filter { show -> show.genreIds.none { it in AIRING_GENRES_EXCLUDED } }
        val best = (daily + airing).groupBy { it.id }.mapValues { (_, same) -> same.maxOf { it.popularity } }
        return (best.entries.sortedByDescending { it.value }.take(MAX_AIRING_SHOWS).map { it.key } + known.map { it.id }).distinct()
    }

    /** Titre surtout en lettres latines : sans traduction, TMDB rend le titre d'origine. */
    fun readable(title: String): Boolean {
        val letters = title.codePoints().toArray().filter(Character::isLetter)
        return letters.count { Character.UnicodeScript.of(it) == Character.UnicodeScript.LATIN } * 2 >= letters.size
    }

    /** Jour et heure d'ici d'une sortie d'animé ; `null` hors de la période. */
    fun animeReleaseAt(day: String, releaseAt: Long?, from: String, to: String, zone: ZoneId = ZoneId.systemDefault()): Pair<String, String?>? {
        val at = releaseAt?.takeIf { it > 0 }?.let { Instant.ofEpochSecond(it).atZone(zone) }
        val shown = at?.toLocalDate()?.toString() ?: day
        return if (shown in from..to) shown to at?.let { "%02d:%02d".format(Locale.ROOT, it.hour, it.minute) } else null
    }

    private fun oneBySeason(events: List<CalendarEvent>): List<CalendarEvent> =
        events.groupBy { if (it.kind == CalendarEvent.Kind.EPISODE) "${it.id}:${it.season}" else it.key }.values.map { same ->
            val numbers = same.mapNotNull { it.episode }
            if (same.size == 1) same[0] else same[0].copy(episode = numbers.min(), last = numbers.max())
        }

    fun alertId(show: Int, season: Int, episode: Int) = "${show}_s${season}_e$episode"

    fun hasAlert(raw: String?, show: Int, season: Int, episode: Int) = alertId(show, season, episode) in readAlerts(raw)

    /** Pose ou retire une alerte, au format du site. */
    fun toggleAlert(raw: String?, show: Int, showName: String, season: Int, episode: Int, episodeName: String, airDate: String, now: Instant = Instant.now()): String {
        val all = readAlerts(raw)
        val id = alertId(show, season, episode)
        if (id in all) return JsonObject(all - id).toString()
        return JsonObject(all + (id to buildJsonObject {
            put("id", id)
            put("showId", show.toString())
            put("showName", showName)
            put("season", season)
            put("episode", episode)
            if (episodeName.isNotEmpty()) put("episodeName", episodeName)
            put("airDate", airDate)
            put("notifyBeforeDays", 1)
            put("createdAt", iso(now))
            put("dismissed", false)
        })).toString()
    }

    /**
     * Alertes à montrer, et la valeur à garder : un titre déjà sorti part, sauf si sa date n'a pas pu être relue
     * ([fresh] faux) ; une alerte montrée attend 12 h. Celle d'une série reste, et se tait si l'épisode
     * a déjà sa cloche ([episodes] : identifiants des alertes d'épisodes).
     */
    fun dueAlerts(raw: String?, now: Instant = Instant.now(), zone: ZoneId = ZoneId.systemDefault(), fresh: Boolean = true, episodes: Set<String> = emptySet()): Pair<List<DueAlert>, String> {
        val due = mutableListOf<DueAlert>()
        val kept = linkedMapOf<String, JsonElement>()
        for ((id, value) in readAlerts(raw).toSortedMap()) {
            kept[id] = value
            val alert = value as? JsonObject ?: continue
            val airDate = alert.field("airDate")?.take(10) ?: continue
            if (airDate < day(now, zone)) { if (fresh && !ReleaseAlerts.isShow(alert)) kept -= id; continue }
            if (ReleaseAlerts.isShow(alert) && "${alert.field("showId")}_s${alert.field("season")}_e${alert.field("episode")}" in episodes) continue
            val ready = day(now + Duration.ofDays(alert.field("notifyBeforeDays")?.toLongOrNull() ?: 0), zone) >= airDate
            val recent = alert.field("lastNotified")?.let { it > iso(now - Duration.ofHours(12)) } == true
            if (!ready || recent || alert.field("dismissed") == "true") continue
            val release = MovieRelease.entries.firstOrNull { it.path == alert.field("release") }
            due += DueAlert(id, (alert.field("showName") ?: alert.field("title")).orEmpty(), alert.field("season")?.toIntOrNull(), alert.field("episode")?.toIntOrNull(), release, airDate)
            kept[id] = JsonObject(alert + ("lastNotified" to JsonPrimitive(iso(now))))
        }
        // La première sortie est la seule nommée ; le même jour, l'ordre des numéros.
        return due.sortedBy { it.airDate } to JsonObject(kept).toString()
    }
}
