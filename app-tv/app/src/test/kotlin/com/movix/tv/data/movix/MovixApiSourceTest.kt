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

/** Une route de sources : jamais d'extraction demandée au serveur, la clé seulement si on la donne. */
class MovixApiSourceTest {
    private val server = MockWebServer()
    private lateinit var api: MovixApi

    @Before
    fun setUp() {
        server.start()
        api = MovixApi(OkHttpClient(), Json, server.url("/"))
    }

    @After
    fun tearDown() = server.close()

    @Test
    fun plainListIsAskedOnceWithoutResolveNorKey() = runBlocking {
        server.enqueue(MockResponse.Builder().body("""{"plain":true}""").build())
        val body = api.getSource("api/wiflix/tv/1/1", mapOf("episode" to "3"))
        assertEquals("""{"plain":true}""", body?.body)
        assertEquals(1, server.requestCount)
        val request = server.takeRequest()
        assertEquals("3", request.url.queryParameter("episode"))
        assertNull(request.url.queryParameter("resolve"))
        assertNull(request.headers["x-access-key"])
    }

    @Test
    fun keyIsSentWhenGiven() = runBlocking {
        server.enqueue(MockResponse.Builder().body("{}").build())
        api.getSource("api/purstream/movie/1/stream", emptyMap(), vipKey = "VIP-x")
        val request = server.takeRequest()
        assertEquals("VIP-x", request.headers["x-access-key"])
        assertNull(request.url.queryParameter("resolve"))
    }

    @Test
    fun absentAndPendingAnswersAreToldApart() = runBlocking {
        server.enqueue(MockResponse.Builder().code(404).body("{}").build())
        server.enqueue(MockResponse.Builder().code(202).body("{}").build())
        assertNull(api.getSource("api/fstream/movie/1", emptyMap()))
        assertTrue(api.getSource("api/kisskh/movie/1", emptyMap())!!.pending)
    }
}
