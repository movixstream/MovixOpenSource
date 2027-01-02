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
}
