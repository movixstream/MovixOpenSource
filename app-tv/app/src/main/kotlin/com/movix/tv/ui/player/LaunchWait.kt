package com.movix.tv.ui.player

import com.movix.tv.data.movix.Lang
import com.movix.tv.data.movix.PlaybackSource
import com.movix.tv.data.movix.Provider
import kotlinx.coroutines.Job
import kotlinx.coroutines.withTimeoutOrNull

/**
 * Quand lancer sans attendre toutes les recherches, comme sur LG
 * (`app-webos/src/app/player/controller.ts`) : une route lente retardait tout.
 */
object LaunchWait {
    private const val MIN_MS = 3_500L

    /** Choisir par qualité demande de voir les sources des routes lentes. */
    private const val MIN_QUALITY_MS = 10_000L
    private const val STEP_MS = 250L

    /** Une source lisible tout de suite, dans la langue voulue. Coflix et KissKH ne passent qu'en dernier. */
    fun ready(found: List<PlaybackSource>, prefer: Lang): Boolean =
        found.any { it.playable && it.language == prefer && it.provider != Provider.COFLIX && it.provider != Provider.KISSKH }

    /** Rend la main à la fin des recherches, ou dès [ready] une fois le délai passé. */
    suspend fun await(loading: Job, byQuality: Boolean, ready: () -> Boolean) {
        withTimeoutOrNull(if (byQuality) MIN_QUALITY_MS else MIN_MS) { loading.join() }
        while (!loading.isCompleted && !ready()) withTimeoutOrNull(STEP_MS) { loading.join() }
    }
}
