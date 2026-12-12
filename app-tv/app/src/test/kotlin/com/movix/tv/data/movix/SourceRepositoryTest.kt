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
                        """{"success":true,"players":{"VFF":[{"url":"https://voe.sx/e/1","player":"Voe","m3u8Url":"https://relay/voe-proxy?url=a.m3u8"}]}}""",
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
    fun movieCallsEveryRouteWithResolveAndKeyButNoOrigin() = runTest {
        // Vrai temps : sous runTest, le délai par route expirerait aussitôt (temps virtuel).
        val sources = withContext(Dispatchers.Default) { repo.load(PlayRequest(MediaType.MOVIE, 42, imdbId = "tt0000042"), vipKey = "VIP-x") }
        assertEquals(2, sources.size)
        assertTrue(sources.all { it.playable })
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
            assertEquals("VIP-x", r.headers["x-access-key"])
            assertNull(r.headers["Origin"]); assertNull(r.headers["Referer"])
            val resolve = r.url.queryParameter("resolve")
            if (r.url.encodedPath.startsWith("/api/purstream") || r.url.encodedPath.startsWith("/api/kisskh") || r.url.encodedPath.startsWith("/api/voltaflux")) assertNull(resolve)
            else assertEquals("1", resolve)
        }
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
