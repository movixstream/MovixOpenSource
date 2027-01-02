package com.movix.tv.data.tmdb

/** Type de média TMDB ; `path` est le segment d'URL (`/movie/…`, `/tv/…`). */
enum class MediaType(val path: String) { MOVIE("movie"), TV("tv") }

/**
 * D'où viennent les titres d'une rangée : TMDB (`path` + `params`), ou le
 * catalogue d'anime-sama de la Main API (`/anime/catalogue`, `params` = filtres
 * `lang`, `status`, `sort`…), qui ne liste que des œuvres jouables.
 */
enum class RowSource { TMDB, ANIME_CATALOGUE }

/** Rangées remplies autrement que par une liste TMDB ; les trois dernières sont les recommandations du profil. */
enum class RowKind(val key: String) {
    PROVIDERS("providers"), SAGAS("sagas"), BECAUSE("because"), GENRES("genres"), ALSO("also");

    val personal get() = this >= BECAUSE
}

/** Gabarit de carte d'une rangée. Par défaut, l'affiche. */
enum class RowLayout { POSTER, STILL, RANK }

/**
 * Rangée TMDB. `params` est une fonction : les dates « récents » se recalculent à chaque chargement.
 *
 * @property titleEn titre anglais, le même que sur LG et Apple TV.
 * @property fallbackType type supposé des résultats quand TMDB ne renvoie pas `media_type`.
 * @property limit tronque la rangée à ce nombre de titres. Un Top 10 qui en montre vingt
 *   n'est plus un Top 10.
 * @property dedupe `false` exempte la rangée du dédoublonnage. Nécessaire à un classement :
 *   retirer le n° 3 parce qu'il figure dans la sélection juste au-dessus décalerait tous les
 *   rangs suivants. Les titres de la rangée sont néanmoins enregistrés comme vus, pour les
 *   rangées qui suivent.
 * @property kind rangée qui ne vient pas d'une demande TMDB.
 * @property month la rangée n'existe que ce mois-là.
 * @property each titre de chaque groupe, par langue ; `{{name}}` est remplacé.
 */
data class RowSpec(
    val id: String,
    val title: String,
    val titleEn: String,
    val path: String,
    val fallbackType: MediaType,
    val params: () -> Map<String, String> = { emptyMap() },
    val layout: RowLayout = RowLayout.POSTER,
    val limit: Int? = null,
    val dedupe: Boolean = true,
    val source: RowSource = RowSource.TMDB,
    /** Laisse de côté les titres sans résumé, comme la recherche du site. */
    val described: Boolean = false,
    val kind: RowKind? = null,
    val month: Int? = null,
    val each: Map<String, String>? = null,
) {
    /** Titre dans la langue de l'appli : l'anglais, sinon le français. */
    fun titleIn(language: String): String = if (language == "en") titleEn else title

    /** Rangée d'un seul groupe : « Parce que tu as regardé Dune ». */
    fun group(key: String, name: String): RowSpec =
        copy(id = "$id:$key", title = each?.get("fr").orEmpty().replace("{{name}}", name), titleEn = each?.get("en").orEmpty().replace("{{name}}", name))
}
