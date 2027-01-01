package com.movix.tv.data.tmdb

import java.time.LocalDate

/** Saisons montrées et comptées. Même règle que `src/utils/tvSeasons.ts` ; cas communs : `tests/fixtures/saisons.json`. */
object Seasons {
    /** Sans la saison 0 (« épisodes spéciaux ») ni les saisons annoncées encore vides. */
    fun shown(show: TmdbDetails): List<TmdbSeasonSummary> =
        show.seasons.filter { it.seasonNumber > 0 && it.episodeCount > 0 }.distinctBy { it.seasonNumber }.sortedBy { it.seasonNumber }

    /**
     * Premier épisode sorti ? La date de la saison peut précéder celle de cet épisode, et manque sur de vieilles séries :
     * le prochain épisode, le dernier diffusé, puis une série terminée, le disent aussi.
     */
    fun started(season: TmdbSeasonSummary, show: TmdbDetails, today: String = LocalDate.now().toString()): Boolean {
        val next = show.nextEpisode
        if (next?.seasonNumber == season.seasonNumber && next.episodeNumber == 1 && next.airDate.orEmpty() > today) return false
        val date = season.airDate?.takeIf { it.isNotBlank() }
        if (date != null && date <= today) return true
        if (show.lastEpisode != null && season.seasonNumber <= show.lastEpisode.seasonNumber) return true
        return date == null && (show.status == "Ended" || show.status == "Canceled")
    }

    /**
     * Épisodes sortis, hors épisodes spéciaux : une saison finie compte en entier ; celle en cours s'arrête au dernier
     * diffusé, ou au prochain dès le jour de sa sortie. Cas communs : `tests/fixtures/episodes-sortis.json`.
     */
    fun airedEpisodes(show: TmdbDetails, today: String = LocalDate.now().toString()): Int {
        val shown = shown(show)
        return shown.filter { started(it, show, today) }.sumOf { season ->
            val size = season.episodeCount
            // Certaines séries numérotent sans repartir à 1 : One Piece, saison 23, épisode 1180.
            val before = shown.filter { it.seasonNumber < season.seasonNumber }.sumOf { it.episodeCount }
            fun rank(episode: Int) = if (episode > size) episode - before else episode
            val last = show.lastEpisode?.takeIf { it.seasonNumber == season.seasonNumber }?.let { rank(it.episodeNumber) }
            val next = show.nextEpisode?.takeIf { it.seasonNumber == season.seasonNumber }
                ?.let { rank(it.episodeNumber) - if (!it.airDate.isNullOrBlank() && it.airDate <= today) 0 else 1 }
            val aired = maxOf(last ?: 0, next ?: 0)
            // Rien de connu sur cette saison, ou un numéro qui ne va pas avec elle : la saison entière.
            if (aired in 1 until size) aired else size
        }
    }
}
