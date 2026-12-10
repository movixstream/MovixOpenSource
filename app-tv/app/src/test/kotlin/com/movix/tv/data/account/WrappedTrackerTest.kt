package com.movix.tv.data.account

import com.movix.tv.data.movix.PlayRequest
import com.movix.tv.data.tmdb.MediaType
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.test.TestScope
import kotlinx.coroutines.test.advanceUntilIdle
import kotlinx.coroutines.test.runTest
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.int
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import mockwebserver3.MockResponse
import mockwebserver3.MockWebServer
import okhttp3.OkHttpClient
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.util.Calendar

@OptIn(ExperimentalCoroutinesApi::class)
class WrappedTrackerTest {
    private var clock = 0L
    private val sent = mutableListOf<Pair<String, Int>>()
    private var deliver = true

    private fun TestScope.tracker() = WrappedTracker<String>(
        now = { clock },
        send = { t, s -> sent += t to s; deliver },
        ownerScope = this,
        detachedScope = this,
    )

    @Test
    fun countsOnlyWhileActiveAndVisible() = runTest {
        val t = tracker()
        t.setTarget("a")
        clock += 10_000
        assertEquals(0.0, t.pendingSeconds, 0.0)
        t.setActive(true)
        clock += 20_000
        t.setActive(false)
        clock += 20_000
        assertFalse(t.tick())
        assertEquals(listOf("a" to 20), sent)
    }

    @Test
    fun targetChangeSendsRestToPrevious() = runTest {
        val t = tracker()
        t.setTarget("ep1")
        t.setActive(true)
        clock += 12_000
        t.setTarget("ep1") // même cible : rien
        t.setTarget("ep2")
        clock += 7_000
        t.setTarget(null)
        advanceUntilIdle()
        assertEquals(listOf("ep1" to 12, "ep2" to 7), sent)
    }

    @Test
    fun failedSendKeepsTimeAndSleepGapIsIgnored() = runTest {
        val t = tracker()
        t.setTarget("a")
        t.setActive(true)
        clock += 30_000
        deliver = false
        assertTrue(t.tick())
        assertEquals(30.0, t.pendingSeconds, 0.001)
        clock += 5 * 60_000 // veille de la télé
        deliver = true
        assertFalse(t.tick())
        assertEquals(listOf("a" to 30, "a" to 30), sent)
    }

    @Test
    fun backgroundFlushes() = runTest {
        val t = tracker()
        t.setTarget("a")
        t.setActive(true)
        clock += 8_000
        t.setVisible(false)
        advanceUntilIdle()
        clock += 30_000
        assertEquals(listOf("a" to 8), sent)
        assertEquals(0.0, t.pendingSeconds, 0.0)
    }

    @Test
    fun viewOfRequest() {
        assertEquals(WrappedView("movie", "550"), WrappedView.of(PlayRequest(MediaType.MOVIE, 550)))
        assertNull(WrappedView.of(PlayRequest(MediaType.TV, 1399, 2, 3)))
        assertEquals(WrappedView("tv", "1399", 2, 3), WrappedView.of(PlayRequest(MediaType.TV, 1399, 2, 3, anime = false)))
        assertEquals(WrappedView("anime", "37854", 1, 4), WrappedView.of(PlayRequest(MediaType.TV, 37854, 1, 4, anime = true)))
    }

    @Test
    fun apiPostsPayloadAndClassifiesErrors() = runTest {
        val server = MockWebServer()
        server.start()
        try {
            val api = WrappedApi(OkHttpClient(), server.url("/"))
            val account = Account("tok", "oauth", "u1", "p1", "Moi")
            val now = Calendar.getInstance().apply { set(2026, Calendar.DECEMBER, 5, 21, 30) }
            server.enqueue(MockResponse.Builder().body("{}").build())
            assertTrue(api.track(account, WrappedView("tv", "1399", 2, 3), 30, now))
            val req = server.takeRequest()
            assertEquals("/api/wrapped/track", req.url.encodedPath)
            assertEquals("Bearer tok", req.headers["Authorization"])
            val body = Json.parseToJsonElement(req.body!!.utf8()).jsonObject
            assertEquals("u1", body["userId"]!!.jsonPrimitive.content)
            assertEquals("p1", body["profileId"]!!.jsonPrimitive.content)
            assertEquals("viewing", body["type"]!!.jsonPrimitive.content)
            assertEquals(12, body["month"]!!.jsonPrimitive.int)
            assertEquals(2026, body["year"]!!.jsonPrimitive.int)
            assertEquals(30, body["duration"]!!.jsonPrimitive.int)
            assertEquals("tv", body["contentType"]!!.jsonPrimitive.content)
            assertEquals("1399", body["contentId"]!!.jsonPrimitive.content)
            assertEquals(2, body["seasonNumber"]!!.jsonPrimitive.int)
            assertEquals(3, body["episodeNumber"]!!.jsonPrimitive.int)
            assertEquals(21, body["hourOfDay"]!!.jsonPrimitive.int)

            server.enqueue(MockResponse.Builder().code(429).build())
            assertFalse(api.track(account, WrappedView("movie", "550"), 30, now))
            server.enqueue(MockResponse.Builder().code(503).build())
            assertFalse(api.track(account, WrappedView("movie", "550"), 30, now))
            server.enqueue(MockResponse.Builder().code(403).build())
            assertTrue(api.track(account, WrappedView("movie", "550"), 30, now))
            assertTrue(api.track(null, WrappedView("movie", "550"), 30, now))
        } finally {
            server.close()
        }
    }
}
