package com.movix.tv.data.movix

import kotlinx.coroutines.Deferred
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.delay

/**
 * Course entre des extractions lancées en parallèle, rangées de la préférée
 * à la moins bonne (fonctions pures, testées sans Android).
 */
object ExtractionRace {
    private const val POLL_MS = 40L

    /** Résultat d'une tâche finie ; `null` si elle court encore ou a été annulée. */
    @OptIn(ExperimentalCoroutinesApi::class)
    fun <T : Any> done(job: Deferred<T>): T? =
        if (job.isCompleted) runCatching { job.getCompleted() }.getOrNull() else null

    /**
     * Rang de la meilleure tâche réussie ([ok]), sans attendre les lentes :
     * dès qu'une tâche réussit, celles mieux classées encore en cours ont
     * [graceMs] pour finir. Seules les tâches à partir de [graceFrom]
     * donnent droit à ce sursis : les plus anciennes ont déjà eu leur temps,
     * mais comptent toujours si elles finissent.
     *
     * `null` si toutes ont échoué, ou si rien n'a réussi au bout de [waitMs]
     * (les tâches continuent alors : un nouvel appel les reprend).
     */
    suspend fun <T : Any> firstGood(
        jobs: List<Deferred<T>>,
        ok: (T) -> Boolean,
        waitMs: Long = Long.MAX_VALUE,
        graceMs: Long = 800,
        graceFrom: Int = 0,
    ): Int? {
        val started = System.nanoTime()
        var firstSuccessAt = -1L
        while (true) {
            val now = (System.nanoTime() - started) / 1_000_000
            val best = jobs.indices.firstOrNull { i -> done(jobs[i])?.let(ok) == true }
            if (best != null) {
                if (firstSuccessAt < 0) firstSuccessAt = now
                val betterPending = (graceFrom until best).any { !jobs[it].isCompleted }
                if (!betterPending || now - firstSuccessAt >= graceMs) return best
            } else if (jobs.all { it.isCompleted } || now >= waitMs) {
                return null
            }
            delay(POLL_MS)
        }
    }
}
