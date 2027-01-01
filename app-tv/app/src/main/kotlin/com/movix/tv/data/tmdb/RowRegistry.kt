package com.movix.tv.data.tmdb

import java.time.LocalDate
import java.time.ZoneOffset
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.Json

/** Rangées de chaque page, les mêmes sur toutes les applis : `src/data/rows.json`, mis dans l'appli au build. */
object RowRegistry {
    @Serializable
    private class Row(
        val fr: String,
        val en: String,
        val path: String = "",
        val type: String = "movie",
        val params: Map<String, String> = emptyMap(),
        val rank: Boolean = false,
        val anime: Boolean = false,
        val month: Int? = null,
        val kind: String? = null,
        val each: Map<String, String>? = null,
    )

    @Serializable
    private class RowsFile(val rows: Map<String, Row>, val pages: Map<String, List<String>>, val homeExtras: List<String>, val providers: List<Int>, val sagas: List<Int>)

    private val file: RowsFile =
        Json { ignoreUnknownKeys = true }.decodeFromString(checkNotNull(RowRegistry::class.java.getResourceAsStream("/rows.json")).bufferedReader().use { it.readText() })

    /** Rangées chargées avant le premier affichage, puis par paquet. */
    const val FIRST_WAVE = 3
    const val NEXT_WAVE = 6

    private val DAYS = Regex("-\\d+")

    /** « -120 » : la date (UTC) d'il y a 120 jours, recalculée à chaque chargement. */
    private fun dated(params: Map<String, String>) = params.mapValues { (_, v) ->
        if (DAYS.matches(v)) LocalDate.now(ZoneOffset.UTC).plusDays(v.toLong()).toString() else v
    }

    val all: Map<String, RowSpec> = file.rows.mapValues { (id, r) ->
        RowSpec(
            id = id,
            title = r.fr,
            titleEn = r.en,
            path = r.path,
            fallbackType = if (r.type == "tv") MediaType.TV else MediaType.MOVIE,
            params = { dated(r.params) },
            layout = if (r.rank) RowLayout.RANK else RowLayout.POSTER,
            limit = if (r.rank) 10 else null,
            dedupe = !r.rank,
            source = if (r.anime) RowSource.ANIME_CATALOGUE else RowSource.TMDB,
            kind = r.kind?.let { k -> RowKind.entries.first { it.key == k } },
            month = r.month,
            each = r.each,
        )
    }

    private fun page(name: String) = file.pages.getValue(name).map(all::getValue)
    val home: List<RowSpec> = page("home")
    val movies: List<RowSpec> = page("movies")
    val series: List<RowSpec> = page("series")
    val anime: List<RowSpec> = page("anime")

    /** Plateformes et sagas proposées (identifiants TMDB). */
    val providers: List<Int> = file.providers
    val sagas: List<Int> = file.sagas

    /** Rangées proposées pour l'accueil : les siennes, puis celles qu'on peut y ajouter. */
    fun homeChoices(): List<RowSpec> = home + file.homeExtras.map(all::getValue)

    /**
     * Rangées de l'accueil selon le réglage : celles de [order], puis les autres de [home] dans
     * l'ordre d'office, sans celles de [hidden]. Une rangée en plus n'est là que si elle est dans [order].
     * Tout caché : la disposition d'office revient (un accueil vide serait une page d'erreur).
     */
    fun homeRows(order: List<String>, hidden: Set<String>): List<RowSpec> {
        val choices = homeChoices().associateBy { it.id }
        val picked = order.distinct().mapNotNull { choices[it] }
        return (picked + home.filter { it !in picked }).filter { it.id !in hidden }.ifEmpty { home }
    }

    /** Sans les rangées d'une autre saison (Noël, Halloween). */
    fun inSeason(specs: List<RowSpec>, month: Int = LocalDate.now().monthValue): List<RowSpec> = specs.filter { it.month == null || it.month == month }

    /** Ordre de chargement d'une page : les premières rangées d'abord, puis les autres par paquets, dans l'ordre d'affichage. */
    fun waves(specs: List<RowSpec>): List<List<RowSpec>> = (listOf(specs.take(FIRST_WAVE)) + specs.drop(FIRST_WAVE).chunked(NEXT_WAVE)).filter { it.isNotEmpty() }

    /** Une rangée du registre, ou `null` si l'identifiant est inconnu. */
    fun find(id: String): RowSpec? = all[id]
}
