package com.movix.tv.data.account

import com.movix.tv.data.movix.Lang
import com.movix.tv.data.movix.Provider
import com.movix.tv.data.movix.SourceParsers
import com.movix.tv.data.movix.StreamKind
import kotlinx.coroutines.test.runTest
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.contentOrNull
import mockwebserver3.MockResponse
import mockwebserver3.MockWebServer
import okhttp3.OkHttpClient
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test

class VoltaFluxClientTest {
    private val server = MockWebServer()
    private val json = Json { ignoreUnknownKeys = true }
    private lateinit var client: VoltaFluxClient

    @Before
    fun setUp() {
        server.start()
        client = VoltaFluxClient(OkHttpClient(), json, server.url("/"))
    }

    @After
    fun tearDown() = server.close()

    private fun sentBody(): Pair<String, JsonObject> {
        val r = server.takeRequest()
        assertEquals("POST", r.method)
        return r.url.encodedPath to json.parseToJsonElement(r.body!!.utf8()) as JsonObject
    }

    private fun JsonObject.str(k: String) = (this[k] as? JsonPrimitive)?.contentOrNull

    @Test
    fun `bloc hls lu sans URL, à demander au moment de lire`() {
        val root = Json.parseToJsonElement(
            """{"success":true,"tmdb_id":123,"source":"voltaflux","hls":{"available":true,"entries":[
              {"index":0,"label":"HLS 1080p","quality":"1080p","language":null}]}}""",
        )
        val s = SourceParsers.voltaflux(root).single()
        assertEquals(Provider.VOLTAFLUX, s.provider)
        assertEquals("VoltaFlux VF - 1080p", s.label)
        assertEquals(Lang.VF, s.language)
        assertEquals(StreamKind.HLS, s.kind)
        assertTrue(s.onDemand)
        assertTrue(s.playable)
        assertNull(s.streamUrl)
        assertEquals("VOLTAFLUX|on-demand", s.id)
    }

    @Test
    fun `bloc hls absent, vide ou catalogue pas chargé`() {
        assertTrue(SourceParsers.voltaflux(Json.parseToJsonElement("""{"success":false,"error":"introuvable"}""")).isEmpty())
        assertTrue(SourceParsers.voltaflux(Json.parseToJsonElement("""{"success":false,"pending":true}""")).isEmpty())
        assertTrue(SourceParsers.voltaflux(Json.parseToJsonElement("""{"success":true,"hls":{"available":false,"entries":[]}}""")).isEmpty())
        assertTrue(SourceParsers.voltaflux(Json.parseToJsonElement("""{"success":true,"hls":{"available":true,"entries":[]}}""")).isEmpty())
    }

    @Test
    fun `film résolu, sans saison ni épisode dans la demande`() = runTest {
        server.enqueue(MockResponse.Builder().body(
            """{"success":true,"url":"https://cdn.example/x/master?t=abc","expire_le":1793491200000,"label":"HLS 1080p","quality":"1080p"}""",
        ).build())
        val stream = client.resolve(123, null, null, "tv-1")
        assertEquals(VoltaFluxStream("https://cdn.example/x/master?t=abc", "1080p", "HLS 1080p", 1793491200000), stream)
        val (path, body) = sentBody()
        assertEquals("/api/voltaflux/tv/resolve", path)
        assertEquals("movie", body.str("kind"))
        assertEquals("123", body.str("tmdbId"))
        assertEquals("tv-1", body.str("deviceId"))
        assertFalse("season" in body)
        assertFalse("episode" in body)
    }

    @Test
    fun `épisode résolu avec saison et épisode`() = runTest {
        server.enqueue(MockResponse.Builder().body("""{"success":true,"url":"https://cdn.example/e"}""").build())
        assertEquals("https://cdn.example/e", client.resolve(7, 1, 2, "tv-1")?.url)
        val (_, body) = sentBody()
        assertEquals("tv", body.str("kind"))
        assertEquals("1", body.str("season"))
        assertEquals("2", body.str("episode"))
    }

    @Test
    fun `refus du serveur ou réponse sans URL`() = runTest {
        server.enqueue(MockResponse.Builder().code(429).body("""{"error":"Trop de demandes","reessayer":30}""").build())
        server.enqueue(MockResponse.Builder().code(404).body("""{"success":false,"error":"Pas au catalogue"}""").build())
        server.enqueue(MockResponse.Builder().code(503).body("indisponible").build())
        server.enqueue(MockResponse.Builder().body("""{"success":false,"error":"x"}""").build())
        repeat(4) { assertNull(client.resolve(123, null, null, "tv-1")) }
    }

    @Test
    fun `identifiant de télé nettoyé`() {
        val uuid = "3f2b8c1e-9a4d-4e6f-8b7a-0c1d2e3f4a5b"
        assertEquals(uuid, VoltaFluxClient.cleanDeviceId(uuid))
        assertEquals("Fire_TV.1:a-b", VoltaFluxClient.cleanDeviceId("Fire_TV.1:a-b é/ \"\n"))
        assertEquals(64, VoltaFluxClient.cleanDeviceId("a".repeat(100)).length)
    }
}
