package com.movix.tv.data.tmdb

import com.movix.tv.R
import com.movix.tv.data.explore.MovieRelease
import com.movix.tv.data.explore.NextEpisode
import com.movix.tv.data.explore.ReleaseAlerts
import androidx.compose.runtime.Immutable
import kotlinx.serialization.SerialName
import kotlinx.serialization.Serializable

// ---------- Réponses TMDB (seuls les champs lus sont déclarés) ----------

@Serializable
data class TmdbPage(
    val page: Int = 1,
    val results: List<TmdbItem> = emptyList(),
    @SerialName("total_pages") val totalPages: Int = 1,
)

@Serializable
data class TmdbItem(
    val id: Int,
    val title: String? = null,
    val name: String? = null,
    @SerialName("media_type") val mediaType: String? = null,
    @SerialName("poster_path") val posterPath: String? = null,
    @SerialName("backdrop_path") val backdropPath: String? = null,
    val overview: String? = null,
    @SerialName("vote_average") val voteAverage: Double? = null,
    @SerialName("vote_count") val voteCount: Int = 0,
    @SerialName("release_date") val releaseDate: String? = null,
    @SerialName("first_air_date") val firstAirDate: String? = null,
    val adult: Boolean = false,
    val popularity: Double = 0.0,
    @SerialName("genre_ids") val genreIds: List<Int> = emptyList(),
)

/** Réponse de `/find/{id}` : le titre TMDB d'un identifiant IMDb. */
@Serializable
data class TmdbFind(
    @SerialName("movie_results") val movies: List<TmdbItem> = emptyList(),
    @SerialName("tv_results") val tv: List<TmdbItem> = emptyList(),
)

@Serializable
data class TmdbNamed(val id: Int = 0, val name: String = "")

@Serializable
data class TmdbCollection(
    val name: String? = null,
    val overview: String? = null,
    @SerialName("poster_path") val posterPath: String? = null,
    @SerialName("backdrop_path") val backdropPath: String? = null,
    val parts: List<TmdbItem> = emptyList(),
)

/** Personne trouvée par `/search/person`. */
@Serializable
data class TmdbPersonHit(
    val id: Int = 0,
    val name: String = "",
    val gender: Int = 0,
    @SerialName("profile_path") val profilePath: String? = null,
    @SerialName("known_for_department") val department: String? = null,
    @SerialName("known_for") val knownFor: List<TmdbItem> = emptyList(),
)

@Serializable
data class TmdbPeople(val results: List<TmdbPersonHit> = emptyList())

@Serializable
data class TmdbProvider(
    @SerialName("provider_id") val id: Int,
    @SerialName("provider_name") val name: String = "",
    @SerialName("logo_path") val logo: String? = null,
    @SerialName("display_priority") val rank: Int = 999,
)

@Serializable
data class TmdbProviders(val results: List<TmdbProvider> = emptyList())

@Serializable
data class TmdbSeasonSummary(
    @SerialName("season_number") val seasonNumber: Int,
    val name: String? = null,
    @SerialName("episode_count") val episodeCount: Int = 0,
    @SerialName("air_date") val airDate: String? = null,
)

@Serializable
data class TmdbLastEpisode(
    @SerialName("season_number") val seasonNumber: Int = 0,
    @SerialName("episode_number") val episodeNumber: Int = 0,
    @SerialName("air_date") val airDate: String? = null,
)

@Serializable
data class TmdbVideo(
    val key: String = "",
    val site: String = "",
    val type: String = "",
    val name: String = "",
    @SerialName("iso_639_1") val language: String? = null,
    val official: Boolean = false,
    val size: Int = 0,
    @SerialName("published_at") val published: String = "",
)

@Serializable
data class TmdbCast(
    /** Identifiant TMDB de la personne : ouvre son écran (filmographie). */
    val id: Int = 0,
    val name: String = "",
    val character: String? = null,
    @SerialName("profile_path") val profilePath: String? = null,
    val order: Int = 999,
    val job: String? = null,
)

@Serializable
data class TmdbCredits(val cast: List<TmdbCast> = emptyList(), val crew: List<TmdbCast> = emptyList())

@Serializable
data class TmdbVideos(val results: List<TmdbVideo> = emptyList())

@Serializable
data class TmdbRating(@SerialName("iso_3166_1") val country: String = "", val rating: String = "")

@Serializable
data class TmdbRatings(val results: List<TmdbRating> = emptyList())

/** Une sortie d'un pays : `type` 2 et 3 = en salle (préférées pour l'âge, comme sur le site). */
@Serializable
data class TmdbReleaseDate(val certification: String = "", val type: Int = 0, @SerialName("release_date") val day: String? = null)

@Serializable
data class TmdbReleaseCountry(
    @SerialName("iso_3166_1") val country: String = "",
    @SerialName("release_dates") val dates: List<TmdbReleaseDate> = emptyList(),
)

@Serializable
data class TmdbReleaseDates(val results: List<TmdbReleaseCountry> = emptyList())

@Serializable
data class TmdbDetails(
    val id: Int,
    val title: String? = null,
    val name: String? = null,
    val overview: String? = null,
    /** Film pour adultes : 18 ans, sans regarder sa classification (comme le site). */
    val adult: Boolean = false,
    @SerialName("poster_path") val posterPath: String? = null,
    @SerialName("backdrop_path") val backdropPath: String? = null,
    @SerialName("vote_average") val voteAverage: Double? = null,
    @SerialName("release_date") val releaseDate: String? = null,
    @SerialName("first_air_date") val firstAirDate: String? = null,
    val runtime: Int? = null,
    @SerialName("episode_run_time") val episodeRunTime: List<Int> = emptyList(),
    @SerialName("number_of_seasons") val numberOfSeasons: Int? = null,
    val genres: List<TmdbNamed> = emptyList(),
    val networks: List<TmdbNamed> = emptyList(),
    @SerialName("production_companies") val companies: List<TmdbNamed> = emptyList(),
    val seasons: List<TmdbSeasonSummary> = emptyList(),
    val status: String? = null,
    @SerialName("last_episode_to_air") val lastEpisode: TmdbLastEpisode? = null,
    @SerialName("next_episode_to_air") val nextEpisode: TmdbLastEpisode? = null,
    @SerialName("belongs_to_collection") val collection: TmdbNamed? = null,
    val videos: TmdbVideos? = null,
    @SerialName("content_ratings") val contentRatings: TmdbRatings? = null,
    @SerialName("release_dates") val releaseDates: TmdbReleaseDates? = null,
    @SerialName("external_ids") val externalIds: TmdbExternalIds? = null,
    val credits: TmdbCredits? = null,
    @SerialName("created_by") val createdBy: List<TmdbCast> = emptyList(),
    val recommendations: TmdbPage? = null,
    val similar: TmdbPage? = null,
)

@Serializable
data class TmdbExternalIds(
    @SerialName("imdb_id") val imdbId: String? = null,
    @SerialName("tvdb_id") val tvdbId: Int? = null,
)

@Serializable
data class TmdbEpisode(
    @SerialName("episode_number") val episodeNumber: Int,
    val name: String? = null,
    val overview: String? = null,
    @SerialName("still_path") val stillPath: String? = null,
    val runtime: Int? = null,
    @SerialName("air_date") val airDate: String? = null,
)

@Serializable
data class TmdbSeason(
    @SerialName("season_number") val seasonNumber: Int = 0,
    val episodes: List<TmdbEpisode> = emptyList(),
)

// ---------- Modèle de l'appli ----------

@Immutable
data class MediaItem(
    val id: Int,
    val type: MediaType,
    val title: String,
    val posterPath: String?,
    val backdropPath: String?,
    val overview: String,
    val rating: Double?,
    val year: String?,
    /** Titre marqué adulte par TMDB : 18 ans pour la restriction d'âge, sans requête. */
    val adult: Boolean = false,
    /** Sortie, `AAAA-MM-JJ`. */
    val date: String? = null,
) {
    /** Identifiant stable pour les `key` des listes : un film et une série peuvent partager un id TMDB. */
    val key: String get() = "${type.path}:$id"
}

fun TmdbItem.toMediaItem(fallback: MediaType): MediaItem? {
    val type = when (mediaType) {
        "movie" -> MediaType.MOVIE
        "tv" -> MediaType.TV
        null -> fallback
        else -> return null // personnes, collections : pas des titres
    }
    val label = title ?: name ?: return null
    return MediaItem(
        id = id,
        type = type,
        title = label,
        posterPath = posterPath,
        backdropPath = backdropPath,
        overview = overview.orEmpty(),
        rating = voteAverage?.takeIf { it > 0 },
        year = (releaseDate ?: firstAirDate)?.take(4)?.takeIf { it.length == 4 },
        adult = adult,
        date = releaseDate ?: firstAirDate,
    )
}

@Immutable
data class Episode(
    val number: Int,
    val title: String,
    val overview: String,
    val stillPath: String?,
    val runtime: Int?,
    /** `AAAA-MM-JJ`. */
    val airDate: String? = null,
)

@Immutable
data class Details(
    val item: MediaItem,
    val genres: List<TmdbNamed>,
    val runtime: Int?,
    val seasonNumbers: List<Int>,
    val studio: String?,
    val certification: String?,
    val trailerKey: String?,
    /** Identifiant IMDb : la route Omega (`/api/imdb`) en a besoin. */
    val imdbId: String? = null,
    /** Rangées du bas de la fiche : titres similaires, distribution, vidéos YouTube. */
    val similar: List<MediaItem> = emptyList(),
    /** Réalisateurs d'un film, créateurs d'une série, puis les acteurs dans l'ordre de TMDB ; chaque personne une fois. */
    val cast: List<CastMember> = emptyList(),
    /** Noms des réalisateurs ou des créateurs. */
    val makers: List<String> = emptyList(),
    val videos: List<VideoClip> = emptyList(),
    /**
     * Âge du titre pour la restriction des profils enfant (règles du site,
     * [com.movix.tv.data.age.AgeRules]) ; `null` : aucune classification lisible.
     */
    val age: Int? = null,
    /** Genre « Animation » (16) : la lecture interroge aussi anime-sama. */
    val animation: Boolean = false,
    /** Nombre d'épisodes de chaque saison (saison 0 comprise), pour relier les épisodes d'anime-sama. */
    val episodeCounts: Map<Int, Int> = emptyMap(),
    /** Dernier épisode diffusé (saison, numéro), hors épisodes spéciaux ; `null` : inconnu. */
    val lastAired: Pair<Int, Int>? = null,
    /** Série terminée ou annulée. */
    val ended: Boolean = false,
    /** Saga d'un film. */
    val saga: TmdbNamed? = null,
    /** Saisons montrées dont le premier épisode n'est pas sorti : pas comptées. */
    val upcomingSeasons: Set<Int> = emptySet(),
    /** Épisodes sortis d'une série, hors épisodes spéciaux ([Seasons.airedEpisodes]). */
    val airedEpisodes: Int = 0,
    /** Statut TMDB d'une série (« Ended »…). */
    val status: String? = null,
    /** Jours de sortie d'un film, pour son alerte ; vide pour une série et pour un aperçu. */
    val releases: Map<MovieRelease, String?> = emptyMap(),
    /** Prochain épisode daté d'une série, pour son alerte. */
    val next: NextEpisode? = null,
)

@Immutable
data class CastMember(
    val name: String,
    val character: String?,
    val profilePath: String?,
    val id: Int = 0,
    /** Son métier (texte), s'il a fait le titre. */
    val job: Int? = null,
)

/** Vidéo YouTube de la fiche (bande-annonce, teaser, extrait…), lue dans l'appli. */
@Immutable
data class VideoClip(val key: String, val name: String, val type: String)

fun TmdbDetails.toDetails(type: MediaType, language: String = "fr"): Details {
    val item = MediaItem(
        id = id,
        type = type,
        title = title ?: name ?: "",
        posterPath = posterPath,
        backdropPath = backdropPath,
        overview = overview.orEmpty(),
        rating = voteAverage?.takeIf { it > 0 },
        year = (releaseDate ?: firstAirDate)?.take(4)?.takeIf { it.length == 4 },
        adult = adult,
        date = releaseDate ?: firstAirDate,
    )
    val shown = Seasons.shown(this)
    val certification = when (type) {
        MediaType.TV -> contentRatings?.results?.firstOrNull { it.country == "FR" }?.rating
        MediaType.MOVIE -> releaseDates?.results?.firstOrNull { it.country == "FR" }
            ?.dates?.firstOrNull { it.certification.isNotBlank() }?.certification
    }?.takeIf { it.isNotBlank() }
    // Même ordre et même bande-annonce que le site (`components/details/videos.ts`).
    val clips = videos?.results.orEmpty().filter { it.site == "YouTube" && it.key.isNotBlank() }.distinctBy { it.key }
        .sortedWith(
            compareBy<TmdbVideo> { VIDEO_ORDER.indexOf(it.type).let { i -> if (i < 0) VIDEO_ORDER.size else i } }
                .thenByDescending { it.official }.thenByDescending { it.size }.thenByDescending { it.published },
        )
    fun first(kind: String) = listOf(language, "en").firstNotNullOfOrNull { l -> clips.firstOrNull { it.type == kind && it.language == l } }
    val made = (if (type == MediaType.TV) createdBy else credits?.crew.orEmpty().filter { it.job == "Director" })
        .filter { it.name.isNotBlank() }.distinctBy { it.id }
    val played = credits?.cast.orEmpty().sortedBy { it.order }.filter { it.name.isNotBlank() }.distinctBy { it.id }
    fun TmdbCast.member(job: Int? = null) = CastMember(name, played.firstOrNull { it.id == id }?.character?.takeIf { it.isNotBlank() }, profilePath, id, job)
    return Details(
        item = item,
        genres = genres.filter { it.name.isNotBlank() },
        runtime = runtime ?: episodeRunTime.firstOrNull(),
        seasonNumbers = shown.map { it.seasonNumber },
        upcomingSeasons = shown.filterNot { Seasons.started(it, this) }.map { it.seasonNumber }.toSet(),
        studio = (networks.firstOrNull() ?: companies.firstOrNull())?.name,
        certification = certification,
        trailerKey = (first("Trailer") ?: first("Teaser"))?.key,
        imdbId = externalIds?.imdbId?.takeIf { it.startsWith("tt") },
        animation = genres.any { it.id == ANIMATION_GENRE },
        episodeCounts = seasons.associate { it.seasonNumber to it.episodeCount },
        lastAired = lastEpisode?.takeIf { it.seasonNumber > 0 }?.let { it.seasonNumber to it.episodeNumber },
        saga = collection,
        airedEpisodes = if (type == MediaType.TV) Seasons.airedEpisodes(this) else 0,
        status = status?.takeIf { type == MediaType.TV && it.isNotBlank() },
        ended = status == "Ended" || status == "Canceled",
        // Recommandations TMDB, sinon titres « similaires » ; sans le titre lui-même.
        similar = (recommendations?.results.orEmpty().ifEmpty { similar?.results.orEmpty() })
            .mapNotNull { it.toMediaItem(type) }.filter { it.id != id && it.posterPath != null }.take(20),
        cast = made.map { it.member(if (type == MediaType.TV) R.string.cast_created else R.string.search_job_directing) } +
            played.filter { p -> made.none { it.id == p.id } }.take(20).map { it.member() },
        makers = made.map { it.name },
        videos = clips.map { VideoClip(it.key, it.name, it.type) },
        releases = if (type == MediaType.MOVIE) ReleaseAlerts.days(releaseDates?.results.orEmpty(), releaseDate) else emptyMap(),
        next = nextEpisode?.let { n -> n.airDate?.takeIf { it.isNotBlank() }?.let { NextEpisode(n.seasonNumber, n.episodeNumber, it) } },
        // Mêmes données que `/movie/{id}/release_dates` et `/tv/{id}/content_ratings` : aucune requête de plus.
        age = if (adult) 18 else when (type) {
            MediaType.TV -> com.movix.tv.data.age.AgeRules.tvAge(contentRatings?.results.orEmpty())
            MediaType.MOVIE -> com.movix.tv.data.age.AgeRules.movieAge(releaseDates?.results.orEmpty())
        },
    )
}

/** Genre TMDB « Animation » (films et séries). */
private const val ANIMATION_GENRE = 16

private val VIDEO_ORDER = listOf("Trailer", "Teaser", "Clip", "Featurette", "Behind the Scenes", "Opening Credits", "Bloopers")

fun TmdbEpisode.toEpisode() = Episode(
    number = episodeNumber,
    title = name?.takeIf { it.isNotBlank() } ?: "",
    overview = overview.orEmpty(),
    stillPath = stillPath,
    runtime = runtime,
    airDate = airDate?.takeIf { it.isNotBlank() },
)

/** Tailles d'image TMDB : jamais `original` dans une liste (mémoire des petits appareils). */
object TmdbImage {
    private const val BASE = "https://image.tmdb.org/t/p/"
    fun poster(path: String?) = path?.let { "${BASE}w342$it" }
    fun landscape(path: String?) = path?.let { "${BASE}w500$it" }
    fun backdrop(path: String?) = path?.let { "${BASE}w1280$it" }
    fun still(path: String?) = path?.let { "${BASE}w300$it" }
}
