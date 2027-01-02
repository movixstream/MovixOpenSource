package com.movix.tv.ui.player

import com.movix.tv.data.movix.Lang
import com.movix.tv.data.movix.PlaybackSource
import com.movix.tv.data.movix.Provider
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlinx.coroutines.test.TestScope
import kotlinx.coroutines.test.currentTime
import kotlinx.coroutines.test.runTest
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

@OptIn(ExperimentalCoroutinesApi::class)
class LaunchWaitTest {
    private fun source(provider: Provider, language: Lang, url: String? = "https://exemple.test/a.m3u8") =
        PlaybackSource(provider, "Flux", language, streamUrl = url)

    /** Attente avant le lancement, quand les recherches durent [searchMs] et qu'une bonne source arrive à [goodMs]. */
    private suspend fun TestScope.waited(searchMs: Long, goodMs: Long, byQuality: Boolean = false): Long {
        val from = currentTime
        val loading = launch { delay(searchMs) }
        LaunchWait.await(loading, byQuality) { currentTime - from >= goodMs }
        return (currentTime - from).also { loading.cancel() }
    }

    @Test
    fun `part sans attendre une route lente`() = runTest {
        assertEquals(3_500, waited(searchMs = 35_000, goodMs = 1_000))
        assertEquals(6_000, waited(searchMs = 35_000, goodMs = 6_000))
        assertEquals(10_000, waited(searchMs = 35_000, goodMs = 1_000, byQuality = true))
    }

    @Test
    fun `part des que les recherches sont finies`() = runTest {
        assertEquals(2_000, waited(searchMs = 2_000, goodMs = 1_000))
        assertEquals(20_000, waited(searchMs = 20_000, goodMs = 99_000))
    }

    @Test
    fun `une bonne source est lisible et dans la langue voulue`() {
        assertTrue(LaunchWait.ready(listOf(source(Provider.PURSTREAM, Lang.VF)), Lang.VF))
        assertFalse(LaunchWait.ready(listOf(source(Provider.PURSTREAM, Lang.VOSTFR)), Lang.VF))
        assertFalse(LaunchWait.ready(listOf(source(Provider.PURSTREAM, Lang.VF, url = null)), Lang.VF))
        assertFalse(LaunchWait.ready(listOf(source(Provider.COFLIX, Lang.VF), source(Provider.KISSKH, Lang.VF)), Lang.VF))
    }
}
