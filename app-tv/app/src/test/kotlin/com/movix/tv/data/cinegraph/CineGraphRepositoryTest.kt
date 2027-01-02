package com.movix.tv.data.cinegraph

import com.movix.tv.data.tmdb.TmdbApi
import com.movix.tv.data.tmdb.TmdbException
import java.util.concurrent.CopyOnWriteArrayList
import kotlinx.coroutines.test.runTest
import kotlinx.serialization.json.Json
import mockwebserver3.Dispatcher
import mockwebserver3.MockResponse
import mockwebserver3.MockWebServer
import mockwebserver3.RecordedRequest
import okhttp3.OkHttpClient
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test

class CineGraphRepositoryTest {
    private val server = MockWebServer()
    private val answers = mutableMapOf<String, String>()
    private val asked = CopyOnWriteArrayList<String>()
    private lateinit var cinema: CineGraphRepository

    @Before
    fun setUp() {
        server.dispatcher = object : Dispatcher() {
            override fun dispatch(request: RecordedRequest): MockResponse {
                val path = request.url.encodedPath.removePrefix("/3")
                asked += path
                return answers[path]?.let { MockResponse.Builder().body(it).build() } ?: MockResponse.Builder().code(500).build()
            }
        }
        server.start()
        val json = Json { ignoreUnknownKeys = true; explicitNulls = false; coerceInputValues = true }
        cinema = CineGraphRepository(TmdbApi(OkHttpClient(), json, { "k" }, server.url("/3/"))) { CineKeywords() }
    }

    @After
    fun tearDown() = server.close()

    @Test
    fun `une info secondaire absente ne ferme pas la carte`() = runTest {
        answers["/movie/1"] = """{"id":1,"title":"Un","belongs_to_collection":{"id":5,"name":"Trio"},
            "credits":{"cast":[{"id":7,"name":"Zoé","character":"Max","order":0}],"crew":[{"id":8,"name":"Noé","job":"Director"}]}}"""
        answers["/collection/5"] = """{"id":5,"name":"Trio","parts":[
            {"id":1,"title":"Un","release_date":"2001-01-01","vote_count":900},{"id":2,"title":"Deux","release_date":"2002-01-01","vote_count":900}]}"""
        val map = cinema.map(CineKind.MOVIE, 1)
        assertTrue(asked.containsAll(listOf("/person/7/combined_credits", "/person/8/combined_credits")))
        assertEquals(listOf(CineZoneKind.TEAM, CineZoneKind.SAGA), map.zones.map { it.kind })
        assertEquals(listOf("movie-2"), map.zones.last().items)
    }

    @Test
    fun `les tendances n'ont pas d'artiste`() = runTest {
        answers["/trending/all/week"] = """{"results":[{"id":1,"media_type":"movie","title":"Un"},{"id":2,"media_type":"person","name":"Zoé"}]}"""
        assertEquals(listOf("movie-1"), cinema.trending().map { it.key })
    }

    @Test(expected = TmdbException::class)
    fun `une fiche illisible est une panne`() = runTest { cinema.map(CineKind.MOVIE, 1) }
}
