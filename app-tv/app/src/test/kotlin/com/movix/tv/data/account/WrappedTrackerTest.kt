package com.movix.tv.data.account

import com.movix.tv.data.live.LiveChannel
import com.movix.tv.data.movix.PlayRequest
import com.movix.tv.data.tmdb.MediaType
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.test.TestScope
import kotlinx.coroutines.test.advanceUntilIdle
import kotlinx.coroutines.test.runTest
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.boolean
import kotlinx.serialization.json.booleanOrNull
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.int
import kotlinx.serialization.json.intOrNull
import kotlinx.serialization.json.jsonArray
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
import java.io.File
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

    /** Règles communes à toutes les plateformes : `tests/fixtures/temps-regarde.json`, à la racine du dépôt. */
    private val shared by lazy {
        val file = generateSequence(File("").absoluteFile) { it.parentFile }.map { File(it, "tests/fixtures/temps-regarde.json") }.first { it.exists() }
        Json.parseToJsonElement(file.readText()).jsonObject
    }

    @Test
    fun sharedTrackerCases() {
        for (case in shared.getValue("tracker").jsonArray.map { it.jsonObject }) runTest {
            sent.clear()
            var network = true
            var collection = true
            // Collecte refusée : même garde que dans PlayerController.
            val t = WrappedTracker<String>(
                now = { clock },
                send = { target, s -> if (collection && network) sent += target to s; !collection || network },
                ownerScope = this,
                detachedScope = this,
            )
            for ((step, value) in case.getValue("steps").jsonArray.map { it.jsonObject.entries.single() }) {
                when (step) {
                    "target" -> t.setTarget(value.jsonPrimitive.contentOrNull)
                    "active" -> t.setActive(value.jsonPrimitive.boolean)
                    "visible" -> t.setVisible(value.jsonPrimitive.boolean)
                    "network" -> network = value.jsonPrimitive.boolean
                    "collection" -> collection = value.jsonPrimitive.boolean
                    "wait" -> clock += value.jsonPrimitive.int * 1000L
                    "tick" -> t.tick()
                    else -> error(step)
                }
                advanceUntilIdle()
            }
            val expected = case.getValue("sent").jsonArray.map { it.jsonArray[0].jsonPrimitive.content to it.jsonArray[1].jsonPrimitive.int }
            assertEquals(case["name"].toString(), expected, sent)
        }
    }

    @Test
    fun sharedViewCases() {
        for (case in shared.getValue("view").jsonArray.map { it.jsonObject }) {
            val type = if (case.getValue("type").jsonPrimitive.content == "tv") MediaType.TV else MediaType.MOVIE
            fun JsonObject.number(name: String) = getValue(name).jsonPrimitive.intOrNull
            val request = PlayRequest(type, case.number("id")!!, case.number("season"), case.number("episode"), anime = case.getValue("anime").jsonPrimitive.booleanOrNull)
            val expected = (case["view"] as? JsonObject)?.let {
                WrappedView(it.getValue("contentType").jsonPrimitive.content, it.getValue("contentId").jsonPrimitive.content, it.number("seasonNumber"), it.number("episodeNumber"))
            }
            assertEquals(case["name"].toString(), expected, WrappedView.of(request))
        }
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

            val channel = LiveChannel("vavoo-1", "Chaîne 1", null, null, emptyList(), null)
            server.enqueue(MockResponse.Builder().body("{}").build())
            assertTrue(api.track(account, WrappedView.of(channel), 30, now))
            val live = Json.parseToJsonElement(server.takeRequest().body!!.utf8()).jsonObject
            assertEquals(listOf("live-tv", "vavoo-1", "Chaîne 1"), listOf("contentType", "contentId", "contentTitle").map { live[it]!!.jsonPrimitive.content })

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
