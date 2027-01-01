package com.movix.tv.ui.player

import com.movix.tv.AppContainer
import com.movix.tv.data.local.Library
import com.movix.tv.data.tmdb.MediaType
import kotlinx.coroutines.withTimeoutOrNull

/** Au-delà, la lecture part sans la question. */
private const val WAIT_MS = 1_500L

/** Jour de sortie de ce qui va être lu ; `null` s'il est inconnu, ou si la lecture est déjà commencée. */
internal suspend fun AppContainer.releaseDay(target: PlayTarget): String? {
    target.day?.let { return it }
    val r = target.request
    val key = if (r.type == MediaType.MOVIE) Library.movieProgressKey(r.tmdbId) else Library.episodeProgressKey(r.tmdbId, r.season ?: 1, r.episode ?: 1)
    val started = (Library.progress(store.values.value, key)?.position ?: 0.0) > 0
    if (started || r.anime == true) return null
    return withTimeoutOrNull(WAIT_MS) {
        runCatching {
            if (r.type == MediaType.MOVIE) catalog.info(r.type, r.tmdbId).item.date
            else catalog.episodes(r.tmdbId, r.season ?: 1).firstOrNull { it.number == r.episode }?.airDate
        }.getOrNull()
    }
}
