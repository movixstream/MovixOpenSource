package com.movix.tv.ui.player

import android.content.Context
import com.movix.tv.AppContainer
import com.movix.tv.data.local.Library
import com.movix.tv.data.tmdb.AirTimes
import com.movix.tv.data.tmdb.EpisodeDates
import com.movix.tv.data.tmdb.MediaType
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.withTimeoutOrNull

/** Au-delà, la lecture part sans la question, ou avec le jour seul. */
private const val WAIT_MS = 1_500L

/** Phrase qui dit quand sort ce qui va être lu ; `null` si c'est sorti, ou si rien ne le dit. */
internal suspend fun AppContainer.releaseLabel(context: Context, target: PlayTarget): String? {
    val r = target.request
    val movie = r.type == MediaType.MOVIE
    val season = r.season ?: 1
    val episode = r.episode ?: 1
    val key = if (movie) Library.movieProgressKey(r.tmdbId) else Library.episodeProgressKey(r.tmdbId, season, episode)
    // Lecture déjà commencée, ou numéros d'anime-sama, que ni TMDB ni TVmaze ne connaissent.
    val asksNothing = (Library.progress(store.values.value, key)?.position ?: 0.0) > 0 || r.anime == true
    if (target.day == null && asksNothing) return null
    var day = target.day
    val instant = withTimeoutOrNull(WAIT_MS) {
        attempt {
            if (day == null) day = if (movie) catalog.info(r.type, r.tmdbId).item.date else catalog.episodes(r.tmdbId, season).firstOrNull { it.number == episode }?.airDate
            day?.takeIf { !movie && !asksNothing && AirTimes.needed(it) }?.let { airTimes.of(r.tmdbId, season, episode, it) }
        }
    }
    return when {
        movie -> EpisodeDates.releasing(context, day)
        instant != null -> AirTimes.label(context, instant)
        else -> EpisodeDates.label(context, day)
    }
}

internal suspend fun <T> attempt(block: suspend () -> T): T? = try {
    block()
} catch (e: CancellationException) {
    throw e
} catch (e: Exception) {
    null
}
