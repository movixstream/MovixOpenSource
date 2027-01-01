package com.movix.tv.data.cinegraph

import com.movix.tv.data.tmdb.MediaItem
import com.movix.tv.data.tmdb.MediaType
import com.movix.tv.data.tmdb.TmdbNamed
import kotlinx.serialization.SerialName
import kotlinx.serialization.Serializable

enum class CineKind { MOVIE, TV, PERSON }

/** Film, série ou artiste ; les images sont des chemins TMDB. */
data class CineEntity(
    val kind: CineKind,
    val id: Int,
    val title: String,
    val image: String? = null,
    val backdrop: String? = null,
    val year: String? = null,
    val rating: Double? = null,
    /** Artiste trouvé par la recherche : quelques titres connus. */
    val knownFor: String? = null,
    val overview: String = "",
) {
    val key get() = "${kind.name.lowercase()}-$id"
    /** `null` pour un artiste. */
    val item get() = if (kind == CineKind.PERSON) null else MediaItem(id, if (kind == CineKind.TV) MediaType.TV else MediaType.MOVIE, title, image, backdrop, overview, rating, year)
}

/** Autour d'une œuvre : les cinq premières ; autour d'un artiste : les autres. */
enum class CineZoneKind(val limit: Int) { TEAM(8), SAGA(10), DIRECTOR(10), CAST(10), MOOD(8), ROLES(10), CREW(8), PARTNERS(8), DIRECTORS(6) }
enum class CineJob { DIRECTOR, CREATOR, WRITER }

/** Pourquoi un élément est sur la carte. */
sealed interface CineReason {
    /** A réalisé ou créé l'œuvre au centre. */
    data class Crew(val job: CineJob) : CineReason
    /** Joue dans l'œuvre au centre, ou œuvre où joue l'artiste au centre. */
    data class Plays(val character: String?) : CineReason
    /** Œuvre que l'artiste au centre a réalisée, créée ou écrite. */
    data class CrewOn(val job: CineJob) : CineReason
    data class Saga(val name: String, val part: Int, val parts: Int) : CineReason
    data class SameDirector(val people: List<CineEntity>, val job: CineJob) : CineReason
    data class SharedCast(val people: List<CineEntity>) : CineReason
    data class Themes(val keywords: List<String>, val genres: List<TmdbNamed>) : CineReason
    /** Œuvres faites avec l'artiste au centre. */
    data class Together(val works: List<CineEntity>) : CineReason
}

/** [reasons] : la première est celle de la zone ; [related] : éléments de la carte liés à celui-ci, dans les deux sens. */
data class CineItem(val entity: CineEntity, val zone: CineZoneKind, val reasons: List<CineReason>, val related: List<String> = emptyList())

/** [people] : qui explique la zone, et son métier. */
data class CineZone(val kind: CineZoneKind, val items: List<String>, val people: List<CineEntity> = emptyList(), val job: CineJob? = null, val saga: String? = null)

/** [directs] : artiste surtout derrière la caméra, ses partenaires sont les acteurs qu'il dirige. Une zone vide est absente. */
data class CineMap(val root: CineEntity, val genres: List<TmdbNamed>, val directs: Boolean, val zones: List<CineZone>, val items: Map<String, CineItem>)

// ---------- Réponses TMDB ----------

/** Œuvre d'une liste, d'une filmographie ou d'une recherche. */
@Serializable
data class RawWork(
    val id: Int,
    @SerialName("media_type") val mediaType: String? = null,
    val title: String? = null,
    val name: String? = null,
    @SerialName("poster_path") val posterPath: String? = null,
    @SerialName("backdrop_path") val backdropPath: String? = null,
    @SerialName("profile_path") val profilePath: String? = null,
    @SerialName("release_date") val releaseDate: String? = null,
    @SerialName("first_air_date") val firstAirDate: String? = null,
    @SerialName("vote_average") val voteAverage: Double? = null,
    @SerialName("vote_count") val votes: Int = 0,
    @SerialName("genre_ids") val genreIds: List<Int>? = null,
    val adult: Boolean = false,
    val overview: String? = null,
    val character: String? = null,
    val order: Int? = null,
    @SerialName("episode_count") val episodes: Int = 0,
    val job: String? = null,
    @SerialName("known_for") val knownFor: List<RawWork> = emptyList(),
) {
    private val date get() = releaseDate?.ifEmpty { null } ?: firstAirDate.orEmpty()
    /** Projet annoncé, sans date ni vote : pas encore une œuvre. */
    val announced get() = date.isEmpty() && votes == 0

    fun kind(fallback: CineKind? = null) = when (mediaType) { null -> fallback; "movie" -> CineKind.MOVIE; "tv" -> CineKind.TV; else -> null }
    fun entity(kind: CineKind) = CineEntity(
        kind, id, (if (kind == CineKind.MOVIE) title?.ifEmpty { null } ?: name else name?.ifEmpty { null } ?: title).orEmpty(),
        posterPath, backdropPath, date.takeIf { it.length >= 4 }?.take(4), voteAverage?.takeIf { it > 0 }, overview = overview.orEmpty(),
    )
}

@Serializable
data class RawRole(val character: String? = null, @SerialName("episode_count") val episodes: Int = 0)

/** Personne d'une distribution ou d'une équipe ; [roles] : séries, un par personnage. */
@Serializable
data class RawMember(
    val id: Int,
    val name: String = "",
    @SerialName("profile_path") val profilePath: String? = null,
    val popularity: Double = 0.0,
    val character: String? = null,
    val order: Int? = null,
    val job: String? = null,
    val roles: List<RawRole>? = null,
) {
    /** Personnage du film, ou celui de la série aux plus d'épisodes. */
    val mainCharacter get() = if (roles == null) character else roles.maxByOrNull { it.episodes }?.character
    val entity get() = CineEntity(CineKind.PERSON, id, name, profilePath)
}

@Serializable
data class RawCredits(val cast: List<RawMember> = emptyList(), val crew: List<RawMember> = emptyList())

@Serializable
data class RawCareer(val cast: List<RawWork> = emptyList(), val crew: List<RawWork> = emptyList())

@Serializable
data class RawKeywords(val keywords: List<TmdbNamed>? = null, val results: List<TmdbNamed>? = null) {
    val all get() = keywords ?: results.orEmpty()
}

@Serializable
data class RawCollection(val id: Int, val name: String = "", val parts: List<RawWork> = emptyList())

@Serializable
data class RawResults(val results: List<RawWork> = emptyList())

/** Ce que la fiche d'une œuvre donne en plus de [RawWork]. */
@Serializable
data class RawLinks(
    val genres: List<TmdbNamed> = emptyList(),
    @SerialName("belongs_to_collection") val collection: RawCollection? = null,
    val credits: RawCredits = RawCredits(),
    @SerialName("aggregate_credits") val aggregateCredits: RawCredits = RawCredits(),
    @SerialName("created_by") val createdBy: List<RawMember> = emptyList(),
    val keywords: RawKeywords = RawKeywords(),
    val similar: RawResults = RawResults(),
    val recommendations: RawResults = RawResults(),
)

@Serializable
data class RawPerson(
    val id: Int,
    val name: String = "",
    @SerialName("profile_path") val profilePath: String? = null,
    @SerialName("known_for_department") val department: String? = null,
    @SerialName("combined_credits") val career: RawCareer = RawCareer(),
)
