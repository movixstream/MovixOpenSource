package com.movix.tv.data.tmdb

import com.movix.tv.R
import kotlinx.coroutines.test.runTest
import kotlinx.serialization.json.Json
import mockwebserver3.MockResponse
import mockwebserver3.MockWebServer
import okhttp3.OkHttpClient
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Before
import org.junit.Test

class TmdbApiTest {
    private val server = MockWebServer()
    private val json = Json { ignoreUnknownKeys = true }
    private var key: String? = "k123"
    private lateinit var api: TmdbApi

    @Before
    fun setUp() {
        server.start()
        api = TmdbApi(OkHttpClient(), json, { key }, server.url("/3/"))
    }

    @After
    fun tearDown() = server.close()

    @Test
    fun listSendsKeyLanguageAndParamsWithoutOrigin() = runTest {
        server.enqueue(MockResponse.Builder().body("""{"page":1,"results":[{"id":1,"title":"A","poster_path":"/a.jpg"}]}""").build())
        val page = api.list("/discover/movie", mapOf("with_genres" to "28"))
        val req = server.takeRequest()
        val url = req.url
        assertEquals("/3/discover/movie", url.encodedPath)
        assertEquals("k123", url.queryParameter("api_key"))
        assertEquals("fr-FR", url.queryParameter("language"))
        assertEquals("28", url.queryParameter("with_genres"))
        assertEquals("false", url.queryParameter("include_adult"))
        assertNull(req.headers["Origin"]); assertNull(req.headers["Referer"])
        assertEquals("A", page.results.single().title)
    }

    @Test
    fun languageChangeAsksTmdbAgain() = runTest {
        var language = "fr-FR"
        val catalog = CatalogRepository(TmdbApi(OkHttpClient(), json, { key }, server.url("/3/"), language = { language }))
        listOf("Le Titre", "The Title").forEach { server.enqueue(MockResponse.Builder().body("""{"id":1,"title":"$it"}""").build()) }
        assertEquals("Le Titre", catalog.info(MediaType.MOVIE, 1).item.title)
        language = "en-US"
        // Fiche gardée en mémoire dans l'ancienne langue : pas réutilisée.
        assertEquals("The Title", catalog.info(MediaType.MOVIE, 1).item.title)
        assertEquals(listOf("fr-FR", "en-US"), List(2) { server.takeRequest().url.queryParameter("language") })
        // De retour en français : la fiche en mémoire suffit.
        language = "fr-FR"
        assertEquals("Le Titre", catalog.info(MediaType.MOVIE, 1).item.title)
        assertEquals(2, server.requestCount)
    }

    @Test
    fun rowCanOverrideIncludeAdult() = runTest {
        server.enqueue(MockResponse.Builder().body("""{"results":[]}""").build())
        api.list("/discover/tv", mapOf("include_adult" to "true"))
        assertEquals("true", server.takeRequest().url.queryParameter("include_adult"))
    }

    @Test(expected = MissingTmdbKeyException::class)
    fun missingKeyFailsBeforeAnyRequest() = runTest {
        key = null
        api.list("/trending/all/week", emptyMap())
    }

    @Test(expected = TmdbException::class)
    fun httpErrorBecomesTmdbException() = runTest {
        server.enqueue(MockResponse.Builder().code(401).body("{}").build())
        api.details(MediaType.MOVIE, 1)
    }

    @Test
    fun findImdbAsksTmdbForTheImdbIdInFrench() = runTest {
        server.enqueue(
            MockResponse.Builder().body(
                """{"movie_results":[],"tv_results":[{"id":1396,"name":"Breaking Bad","media_type":"tv","poster_path":"/b.jpg","vote_count":16000}],"person_results":[]}""",
            ).build(),
        )
        val found = api.findImdb("tt0903747")
        val url = server.takeRequest().url
        assertEquals("/3/find/tt0903747", url.encodedPath)
        assertEquals("imdb_id", url.queryParameter("external_source"))
        assertEquals("fr-FR", url.queryParameter("language"))
        assertEquals(1396, found.tv.single().id)
        assertEquals(16000, found.tv.single().voteCount)
    }

    @Test
    fun seasonZeroIsHiddenInDetails() = runTest {
        server.enqueue(
            MockResponse.Builder().body(
                """{"id":7,"name":"S","number_of_seasons":2,"seasons":[{"season_number":0,"episode_count":3},{"season_number":1,"episode_count":9},{"season_number":2,"episode_count":10}]}""",
            ).build(),
        )
        val d = api.details(MediaType.TV, 7).toDetails(MediaType.TV)
        assertEquals(listOf(1, 2), d.seasonNumbers)
    }

    @Test
    fun castStartsWithTheDirectorAndNamesEachPersonOnce() {
        val credits = TmdbCredits(
            cast = listOf(TmdbCast(2, "Bee", "Thao", order = 0), TmdbCast(1, "Clint", "Walt", order = 1), TmdbCast(2, "Bee", "Autre", order = 2)),
            crew = listOf(TmdbCast(1, "Clint", job = "Director"), TmdbCast(9, "Nick", job = "Writer")),
        )
        val d = TmdbDetails(id = 7, title = "F", credits = credits).toDetails(MediaType.MOVIE)
        assertEquals(listOf("Clint"), d.makers)
        assertEquals(listOf(Triple(1, R.string.search_job_directing, "Walt"), Triple(2, null, "Thao")), d.cast.map { Triple(it.id, it.job, it.character) })
    }

    @Test
    fun trailerInTheAppLanguageComesFirst() = runTest {
        val body = """{"id":7,"title":"F","videos":{"results":[""" +
            """{"key":"clip","name":"Extrait","site":"YouTube","type":"Clip","iso_639_1":"fr"},""" +
            """{"key":"fr","name":"BA","site":"YouTube","type":"Trailer","iso_639_1":"fr"},""" +
            """{"key":"en","name":"Trailer","site":"YouTube","type":"Trailer","iso_639_1":"en"}]}}"""
        server.enqueue(MockResponse.Builder().body(body).build())
        val d = api.details(MediaType.MOVIE, 7)
        assertEquals(listOf("fr", "en", "clip"), d.toDetails(MediaType.MOVIE).videos.map { it.key })
        assertEquals("fr", d.toDetails(MediaType.MOVIE).trailerKey)
        assertEquals("en", d.toDetails(MediaType.MOVIE, "en").trailerKey)
    }
}
