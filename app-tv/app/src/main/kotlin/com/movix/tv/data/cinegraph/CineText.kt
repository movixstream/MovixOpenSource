package com.movix.tv.data.cinegraph

import com.movix.tv.R
import com.movix.tv.data.tmdb.TmdbNamed
import com.movix.tv.ui.home.genreLabel

/** Phrases de la carte, dans le même ordre de valeurs que `reasons.ts` et `zones.ts` du site. [say] : texte d'une ressource. */
class CineText(private val map: CineMap, private val say: (Int, Array<out Any>) -> String) {
    private val root = map.root.title
    private fun t(id: Int, vararg values: Any) = say(id, values)

    /** Même nom que dans le reste de l'appli ; un genre inconnu garde celui de TMDB. */
    private fun named(genres: List<TmdbNamed>) = genres.map { g -> genreLabel(g.id)?.let { t(it) } ?: g.name }

    /** Genres de l'œuvre au centre. */
    val genres: List<String> get() = named(map.genres)

    private fun names(all: List<String>) =
        if (all.size <= 1) all.firstOrNull().orEmpty() else t(R.string.cinegraph_and, all.dropLast(1).joinToString(", "), all.last())

    private fun job(job: CineJob) = t(
        when (job) {
            CineJob.DIRECTOR -> R.string.cinegraph_chip_director
            CineJob.CREATOR -> R.string.cinegraph_chip_creator
            CineJob.WRITER -> R.string.cinegraph_chip_writer
        },
    )

    fun title(zone: CineZone): String = t(
        when (zone.kind) {
            CineZoneKind.TEAM -> R.string.cinegraph_zones_team_title
            CineZoneKind.SAGA -> R.string.cinegraph_zones_saga_title
            CineZoneKind.DIRECTOR -> if (zone.job == CineJob.CREATOR) R.string.cinegraph_zones_director_titleCreator else R.string.cinegraph_zones_director_title
            CineZoneKind.CAST -> R.string.cinegraph_zones_cast_title
            CineZoneKind.MOOD -> R.string.cinegraph_zones_mood_title
            CineZoneKind.ROLES -> R.string.cinegraph_zones_roles_title
            CineZoneKind.CREW -> R.string.cinegraph_zones_crew_title
            CineZoneKind.PARTNERS -> if (map.directs) R.string.cinegraph_zones_partners_titleCrew else R.string.cinegraph_zones_partners_title
            CineZoneKind.DIRECTORS -> R.string.cinegraph_zones_directors_title
        },
    )

    /** Ce que toute la zone a en commun. */
    fun about(zone: CineZone): String = when (zone.kind) {
        CineZoneKind.TEAM -> t(R.string.cinegraph_zones_team_desc, root)
        CineZoneKind.SAGA -> t(R.string.cinegraph_zones_saga_desc, zone.saga ?: root)
        CineZoneKind.DIRECTOR -> t(
            if (zone.job == CineJob.CREATOR) R.string.cinegraph_zones_director_descCreator else R.string.cinegraph_zones_director_desc,
            names(zone.people.map { it.title }),
        )
        CineZoneKind.CAST -> t(R.string.cinegraph_zones_cast_desc, root)
        CineZoneKind.MOOD -> t(R.string.cinegraph_zones_mood_desc, root)
        CineZoneKind.ROLES -> t(R.string.cinegraph_zones_roles_desc, root)
        CineZoneKind.CREW -> t(R.string.cinegraph_zones_crew_desc, root)
        CineZoneKind.PARTNERS -> t(if (map.directs) R.string.cinegraph_zones_partners_descCrew else R.string.cinegraph_zones_partners_desc, root)
        CineZoneKind.DIRECTORS -> t(R.string.cinegraph_zones_directors_desc, root)
    }

    /** Raison courte, sous une vignette. */
    fun chip(item: CineItem): String = when (val r = item.reasons.firstOrNull()) {
        null -> ""
        is CineReason.Crew -> job(r.job)
        is CineReason.CrewOn -> job(r.job)
        is CineReason.Plays -> r.character?.ifEmpty { null }?.let { t(R.string.cinegraph_chip_plays, it) } ?: t(R.string.cinegraph_chip_playsNoName)
        is CineReason.Saga -> if (r.part > 0 && r.parts > 0) t(R.string.cinegraph_chip_sagaPart, r.part, r.parts) else t(R.string.cinegraph_chip_saga)
        is CineReason.SameDirector -> t(R.string.cinegraph_chip_by, r.people.firstOrNull()?.title.orEmpty())
        is CineReason.SharedCast -> when (r.people.size) {
            0 -> ""
            1 -> t(R.string.cinegraph_chip_with, r.people[0].title)
            else -> t(R.string.cinegraph_chip_withMore, r.people[0].title, r.people.size - 1)
        }
        is CineReason.Themes -> r.keywords.ifEmpty { named(r.genres) }.take(2).joinToString(", ")
        is CineReason.Together -> t(R.string.cinegraph_chip_together_other, r.works.size)
    }

    /** Toutes les raisons d'un élément, en phrases. */
    fun why(item: CineItem): List<String> = item.reasons.flatMap { r ->
        when (r) {
            is CineReason.Crew -> listOf(
                t(
                    when (r.job) {
                        CineJob.DIRECTOR -> R.string.cinegraph_why_crew_director
                        CineJob.CREATOR -> R.string.cinegraph_why_crew_creator
                        CineJob.WRITER -> R.string.cinegraph_why_crew_writer
                    },
                    root,
                ),
            )
            is CineReason.CrewOn -> listOf(
                t(
                    when (r.job) {
                        CineJob.DIRECTOR -> R.string.cinegraph_why_crewOn_director
                        CineJob.CREATOR -> R.string.cinegraph_why_crewOn_creator
                        CineJob.WRITER -> R.string.cinegraph_why_crewOn_writer
                    },
                    root,
                ),
            )
            is CineReason.Plays -> {
                val person = map.root.kind == CineKind.PERSON
                val character = r.character?.ifEmpty { null }
                listOf(
                    if (character != null) t(if (person) R.string.cinegraph_why_playsRoot else R.string.cinegraph_why_plays, root, character)
                    else t(if (person) R.string.cinegraph_why_playsRootNoName else R.string.cinegraph_why_playsNoName, root),
                )
            }
            is CineReason.Saga -> listOf(
                if (r.part > 0 && r.parts > 0) t(R.string.cinegraph_why_sagaPart, r.name, r.part, r.parts) else t(R.string.cinegraph_why_saga, r.name),
            )
            is CineReason.SameDirector -> listOf(
                t(if (r.job == CineJob.CREATOR) R.string.cinegraph_why_sameCreator else R.string.cinegraph_why_sameDirector, root, names(r.people.map { it.title })),
            )
            is CineReason.SharedCast -> {
                val shown = r.people.take(4).map { it.title }
                val hidden = r.people.size - shown.size
                val all = if (hidden == 0) names(shown)
                else t(if (hidden == 1) R.string.cinegraph_andMore_one else R.string.cinegraph_andMore_other, shown.joinToString(", "), hidden)
                listOf(t(R.string.cinegraph_why_sharedCast, root, all))
            }
            is CineReason.Themes -> listOfNotNull(
                r.keywords.take(4).joinToString(", ").ifEmpty { null }?.let { t(R.string.cinegraph_why_themes, it) },
                named(r.genres.take(3)).joinToString(", ").ifEmpty { null }?.let { t(R.string.cinegraph_why_genres, it) },
            )
            is CineReason.Together -> {
                val id = when {
                    item.zone == CineZoneKind.DIRECTORS -> R.string.cinegraph_why_directedRoot_other
                    map.directs -> R.string.cinegraph_why_castBy_other
                    else -> R.string.cinegraph_why_playedWith_other
                }
                listOf(t(id, root, r.works.size, r.works.take(3).joinToString(", ") { it.title }))
            }
        }
    }

    /** Mot écrit entre le centre et l'élément ; vide quand des affiches le disent déjà. */
    fun link(item: CineItem): String = when (val r = item.reasons.first()) {
        is CineReason.SameDirector -> r.people.take(4).joinToString(", ") { it.title }
        is CineReason.SharedCast -> r.people.take(4).joinToString(", ") { it.title }
        is CineReason.Together -> ""
        is CineReason.Plays -> r.character?.ifEmpty { null } ?: chip(item)
        is CineReason.Themes -> r.keywords.firstOrNull() ?: named(r.genres).firstOrNull().orEmpty()
        else -> chip(item)
    }
}
