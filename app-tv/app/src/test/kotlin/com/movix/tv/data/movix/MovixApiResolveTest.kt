package com.movix.tv.data.movix

import kotlinx.coroutines.runBlocking
import kotlinx.serialization.json.Json
import mockwebserver3.MockResponse
import mockwebserver3.MockWebServer
import okhttp3.OkHttpClient
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test
import java.util.concurrent.TimeUnit

/** Extraction du serveur trop lente (hébergeur en panne) : la liste simple prend le relais. */
class MovixApiResolveTest {
    private val server = MockWebServer()
    private lateinit var api: MovixApi

    @Before
    fun setUp() {
        server.start()
        api = MovixApi(OkHttpClient(), Json, server.url("/"), resolveWaitMs = 500)
    }

    @After
    fun tearDown() = server.close()

    @Test
    fun slowResolveFallsBackToPlainList() = runBlocking {
        server.enqueue(MockResponse.Builder().body("""{"resolved":true}""").headersDelay(3, TimeUnit.SECONDS).build())
        server.enqueue(MockResponse.Builder().body("""{"plain":true}""").build())
        val started = System.nanoTime()
        val body = api.getSource("api/wiflix/tv/1/1", emptyMap(), vipKey = "VIP-x", resolve = true)
        val tookMs = (System.nanoTime() - started) / 1_000_000
        assertEquals("""{"plain":true}""", body?.body)
        assertTrue("attendu < 2 s, $tookMs ms", tookMs < 2_000)
        assertEquals("1", server.takeRequest().url.queryParameter("resolve"))
        val plain = server.takeRequest()
        assertNull(plain.url.queryParameter("resolve"))
        assertEquals("VIP-x", plain.headers["x-access-key"])
    }

    @Test
    fun fastResolveIsKept() = runBlocking {
        server.enqueue(MockResponse.Builder().body("""{"resolved":true}""").build())
        val body = api.getSource("api/wiflix/tv/1/1", emptyMap(), vipKey = "VIP-x", resolve = true)
        assertEquals("""{"resolved":true}""", body?.body)
        assertEquals(1, server.requestCount)
    }
}
