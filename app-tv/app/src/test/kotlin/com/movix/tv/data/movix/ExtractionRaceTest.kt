package com.movix.tv.data.movix

import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.withContext
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/** Course des extractions : le lancement n'attend pas les lecteurs lents, mais les compte s'ils finissent. */
class ExtractionRaceTest {
    private val ok: (String) -> Boolean = { it == "ok" }

    private suspend fun <T> timed(block: suspend () -> T): Pair<T, Long> {
        val started = System.nanoTime()
        val value = withContext(Dispatchers.Default) { block() }
        return value to (System.nanoTime() - started) / 1_000_000
    }

    @Test
    fun allFailedGivesNothingAtOnce() = runBlocking {
        val jobs = listOf(CompletableDeferred("échec"), CompletableDeferred("échec"))
        val (index, tookMs) = timed { ExtractionRace.firstGood(jobs, ok) }
        assertNull(index)
        assertTrue("attente inutile : $tookMs ms", tookMs < 500)
    }

    @Test
    fun betterRankedPlayerStillRunningGetsAShortGrace() = runBlocking {
        val better = CompletableDeferred<String>()
        val jobs = listOf(better, CompletableDeferred("ok"))
        launch(Dispatchers.Default) { delay(150); better.complete("ok") }
        assertEquals(0, withContext(Dispatchers.Default) { ExtractionRace.firstGood(jobs, ok, graceMs = 2_000) })
    }

    @Test
    fun graceEndsAndTheReadyPlayerWins() = runBlocking {
        val jobs = listOf(CompletableDeferred(), CompletableDeferred("ok"))
        val (index, tookMs) = timed { ExtractionRace.firstGood(jobs, ok, graceMs = 200) }
        assertEquals(1, index)
        assertTrue("sursis non respecté : $tookMs ms", tookMs in 150..1_500)
    }

    @Test
    fun playersOfEarlierBatchesGetNoGraceButStillCount() = runBlocking {
        val slow = CompletableDeferred<String>()
        val jobs = listOf(slow, CompletableDeferred("ok"))
        // Le lent est d'une série précédente : pas de sursis pour lui.
        val (index, tookMs) = timed { ExtractionRace.firstGood(jobs, ok, graceMs = 5_000, graceFrom = 1) }
        assertEquals(1, index)
        assertTrue("sursis donné à une ancienne série : $tookMs ms", tookMs < 1_000)
        // Fini entre-temps, il passe devant : il est mieux classé.
        slow.complete("ok")
        assertEquals(0, ExtractionRace.firstGood(jobs, ok, graceFrom = 1))
    }

    @Test
    fun waitEndsWhileSlowPlayersKeepRunning() = runBlocking {
        val slow = CompletableDeferred<String>()
        val jobs = listOf(slow, CompletableDeferred("échec"))
        val (index, tookMs) = timed { ExtractionRace.firstGood(jobs, ok, waitMs = 200) }
        assertNull(index)
        assertTrue("attente : $tookMs ms", tookMs in 150..1_500)
        // Le lecteur lent finit après coup : l'appel suivant le prend.
        slow.complete("ok")
        assertEquals(0, ExtractionRace.firstGood(jobs, ok, waitMs = 200))
    }

    @Test
    fun cancelledPlayerCountsAsFailed() = runBlocking {
        val cancelled = CompletableDeferred<String>().also { it.cancel() }
        assertNull(ExtractionRace.done(cancelled))
        assertEquals(1, ExtractionRace.firstGood(listOf(cancelled, CompletableDeferred("ok")), ok))
        assertNull(ExtractionRace.firstGood(listOf(cancelled), ok))
    }
}
