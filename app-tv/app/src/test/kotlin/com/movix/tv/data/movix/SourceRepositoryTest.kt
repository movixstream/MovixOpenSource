package com.movix.tv.data.movix

import com.movix.tv.data.tmdb.MediaType
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.test.runTest
import kotlinx.coroutines.withContext
import kotlinx.serialization.json.Json
import mockwebserver3.Dispatcher
import mockwebserver3.MockResponse
import mockwebserver3.MockWebServer
import mockwebserver3.RecordedRequest
import okhttp3.OkHttpClient
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test
import java.util.concurrent.CopyOnWriteArrayList

class SourceRepositoryTest {
    private val server = MockWebServer()
    private val json = Json { ignoreUnknownKeys = true }
    private val requests = CopyOnWriteArrayList<RecordedRequest>()
    private lateinit var repo: SourceRepository

    @Before
    fun setUp() {
        server.dispatcher = object : Dispatcher() {
            override fun dispatch(request: RecordedRequest): MockResponse {
                requests += request
                val path = request.url.encodedPath
                return when {
                    path.startsWith("/api/fstream/movie/") -> MockResponse.Builder().body(
                        """{"success":true,"players":{"VFF":[{"url":"https://voe.sx/e/1","player":"Voe"}]}}""",
                    ).build()
                    // Bravo : adresse du relais avec une clé, adresse directe du CDN sans.
                    path == "/api/purstream/movie/42/stream" -> MockResponse.Builder().body(
                        if (request.headers["x-access-key"] != null) """{"sources":[{"url":"https://relay/cinep-proxy?url=e&sig=q","name":"pur | 1080p | VF","format":"m3u8"}]}"""
                        else """{"sources":[{"url":"https://cdn.example/film/master.m3u8","name":"pur | 1080p | VF","format":"m3u8"}]}""",
                    ).build()
                    path.startsWith("/api/purstream/") -> MockResponse.Builder().code(502).body("""{"error":"Erreur temporaire PurStream"}""").build()
                    path.startsWith("/api/wiflix/") -> MockResponse.Builder().code(500).body("{}").build()
                    path.startsWith("/api/j1f/") -> MockResponse.Builder().body("pas du json").build()
                    path == "/api/voltaflux/movie/42" || path == "/api/voltaflux/tv/7/season/2" -> MockResponse.Builder().body(
                        """{"success":true,"tmdb_id":42,"source":"voltaflux","hls":{"available":true,"entries":[{"index":0,"label":"HLS 1080p","quality":"1080p","language":null}]}}""",
                    ).build()
                    path.startsWith("/api/voltaflux/movie/") -> MockResponse.Builder().body("""{"success":false,"pending":true}""").build()
                    else -> MockResponse.Builder().code(404).body("""{"error":"Not found"}""").build()
                }
            }
        }
        server.start()
        repo = SourceRepository(MovixApi(OkHttpClient(), json, server.url("/")), json)
    }

    @After
    fun tearDown() = server.close()

    @Test
    fun movieCallsEveryRouteWithoutResolveAndSendsTheKeyOnlyWhereItIsUsed() = runTest {
        // Vrai temps : sous runTest, le délai par route expirerait aussitôt (temps virtuel).
        val sources = withContext(Dispatchers.Default) { repo.load(PlayRequest(MediaType.MOVIE, 42, imdbId = "tt0000042"), vipKey = "VIP-x") }
        assertEquals(3, sources.size)
        // Un lecteur « embed » n'est plus extrait par le serveur : la télé s'en charge.
        val embed = sources.single { it.provider == Provider.FSTREAM }
        assertTrue(!embed.playable && embed.embedUrl == "https://voe.sx/e/1")
        // Bravo avec une clé : adresse du relais, sans en-tête.
        val bravo = sources.single { it.provider == Provider.PURSTREAM }
        assertTrue(bravo.playable && bravo.headers.isEmpty())
        // VoltaFlux : annoncé sans URL, à demander au moment de lire.
        val volta = sources.single { it.provider == Provider.VOLTAFLUX }
        assertTrue(volta.onDemand)
        assertNull(volta.streamUrl)
        val paths = requests.map { it.url.encodedPath }.toSet()
        assertTrue("/api/imdb/movie/tt0000042" in paths)
        assertTrue("/api/purstream/movie/42/stream" in paths)
        assertTrue(paths.none { it.contains("swiftflux") })
        // Découverte seulement : la route de résolution n'est jamais appelée ici.
        assertTrue("/api/voltaflux/movie/42" in paths)
        assertTrue(paths.none { it.endsWith("/resolve") })
        for (r in requests) {
            assertNull(r.headers["Origin"]); assertNull(r.headers["Referer"])
            // Plus d'extraction par le serveur, sur aucune route.
            assertNull(r.url.queryParameter("resolve"))
            val path = r.url.encodedPath
            if (path.startsWith("/api/purstream") || path.startsWith("/api/kisskh")) assertEquals("VIP-x", r.headers["x-access-key"])
            else assertNull(path, r.headers["x-access-key"])
        }
    }

    @Test
    fun bravoPlaysWithoutAKey() = runTest {
        val sources = withContext(Dispatchers.Default) { repo.load(PlayRequest(MediaType.MOVIE, 42), vipKey = null) }
        val bravo = sources.single { it.provider == Provider.PURSTREAM }
        assertTrue(bravo.playable)
        assertEquals("https://cdn.example/film/master.m3u8", bravo.streamUrl)
        assertEquals(SourceParsers.BRAVO_HEADERS, bravo.headers)
    }

    @Test
    fun voltafluxPendingCatalogIsAbsentWithoutRetry() = runTest {
        val sources = withContext(Dispatchers.Default) { repo.load(PlayRequest(MediaType.MOVIE, 99), vipKey = null) }
        assertTrue(sources.none { it.provider == Provider.VOLTAFLUX })
        // `pending` : indisponible, demandé une seule fois (pas d'attente de 2,5 s).
        assertEquals(1, requests.count { it.url.encodedPath == "/api/voltaflux/movie/99" })
    }

    @Test
    fun episodeRoutesCarrySeasonAndEpisode() = runTest {
        withContext(Dispatchers.Default) { repo.load(PlayRequest(MediaType.TV, 7, season = 2, episode = 5), vipKey = null) }
        val byPath = requests.associateBy { it.url.encodedPath }
        assertEquals("5", byPath["/api/fstream/tv/7/season/2"]?.url?.queryParameter("episode"))
        assertEquals("5", byPath["/api/cpasmal/tv/7/2/5"]?.url?.queryParameter("episode"))
        assertEquals("2", byPath["/api/drama/tv/7"]?.url?.queryParameter("season"))
        assertEquals("5", byPath["/api/voltaflux/tv/7/season/2"]?.url?.queryParameter("episode"))
        // Sans clé : ni resolve ni en-tête.
        assertTrue(requests.all { it.url.queryParameter("resolve") == null && it.headers["x-access-key"] == null })
        // Pas d'Omega pour une série (le serveur ne la résout pas).
        assertTrue(byPath.keys.none { it.startsWith("/api/imdb") })
    }
}
