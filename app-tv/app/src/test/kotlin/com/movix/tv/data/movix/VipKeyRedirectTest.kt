package com.movix.tv.data.movix

import kotlinx.coroutines.runBlocking
import kotlinx.serialization.json.Json
import mockwebserver3.MockResponse
import mockwebserver3.MockWebServer
import okhttp3.Cache
import okhttp3.OkHttpClient
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertThrows
import org.junit.Before
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder
import java.net.ConnectException

/** La clé VIP ne suit pas une redirection vers un autre domaine. */
class VipKeyRedirectTest {
    @get:Rule val tmp = TemporaryFolder()
    private val server = MockWebServer()
    private val other = MockWebServer()
    private lateinit var api: MovixApi

    @Before
    fun setUp() {
        server.start()
        other.start()
        api = MovixApi(OkHttpClient(), Json, server.url("/").newBuilder().host("localhost").build())
    }

    @After
    fun tearDown() {
        server.close()
        other.close()
    }

    private fun redirectTo(location: String) =
        server.enqueue(MockResponse.Builder().code(302).setHeader("Location", location).build())

    private fun away() = other.url("/").newBuilder().host("127.0.0.1").build().toString()

    @Test
    fun keyStaysOnItsDomain() {
        repeat(2) {
            redirectTo(away())
            other.enqueue(MockResponse.Builder().body("""{"vip":true}""").build())
        }
        assertThrows(ConnectException::class.java) { runBlocking { api.checkVip("VIP-essai") } }
        assertThrows(ConnectException::class.java) { runBlocking { api.getSource("api/kisskh/movie/1", emptyMap(), "VIP-essai") } }
        assertEquals(0, other.requestCount)
    }

    /** Une redirection reçue sans clé, puis relue dans le cache, ne passe pas par le réseau. */
    @Test
    fun cachedRedirectDoesNotCarryTheKey() {
        val cached = MovixApi(OkHttpClient.Builder().cache(Cache(tmp.root, 1L shl 20)).build(), Json, api.baseUrl)
        repeat(2) {
            server.enqueue(MockResponse.Builder().code(301).setHeader("Location", away()).setHeader("Cache-Control", "max-age=600").build())
            other.enqueue(MockResponse.Builder().body("{}").build())
        }
        runBlocking { cached.getSource("api/kisskh/movie/1", emptyMap()) }
        assertThrows(ConnectException::class.java) { runBlocking { cached.getSource("api/kisskh/movie/1", emptyMap(), "VIP-essai") } }
        assertEquals(1, other.requestCount)
    }

    @Test
    fun sameDomainAndKeylessRedirectsAreFollowed() = runBlocking {
        redirectTo("/ailleurs")
        server.enqueue(MockResponse.Builder().body("""{"vip":true}""").build())
        assertEquals(true, api.checkVip("VIP-essai").vip)
        server.takeRequest()
        assertEquals("VIP-essai", server.takeRequest().headers["x-access-key"])

        redirectTo(away())
        other.enqueue(MockResponse.Builder().body("{}").build())
        assertEquals("{}", api.getSource("api/fstream/movie/1", emptyMap())?.body)
    }
}
