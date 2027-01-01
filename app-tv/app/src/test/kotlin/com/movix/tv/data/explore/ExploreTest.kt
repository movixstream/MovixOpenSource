package com.movix.tv.data.explore

import com.movix.tv.Fixtures
import com.movix.tv.data.tmdb.MediaType
import com.movix.tv.list
import com.movix.tv.raw
import com.movix.tv.str
import com.movix.tv.ui.explore.exploreShows
import com.movix.tv.ui.nav.ExplorePage
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.int
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import org.junit.Assert.assertEquals
import org.junit.Test
import java.time.Instant
import java.time.ZoneOffset

class ExploreTest {
    private val cases = Fixtures("explorer")
    private val JsonObject.now get() = Instant.parse(str("now"))
    private fun type(name: String?) = MediaType.valueOf(name!!.uppercase())
    private fun ints(e: JsonElement?) = (e as? JsonArray).orEmpty().map { it.jsonPrimitive.int }
    private fun filter(o: JsonObject) = DiscoverFilter(
        type(o.str("type")), ints(o["genres"]).toSet(), DiscoverSort.valueOf((o.str("sort") ?: "popular").uppercase()),
        ints(o["years"]).takeIf { it.isNotEmpty() }?.let { it[0] to it[1] }, o.str("minRating")?.toInt() ?: 0,
        o.str("origin")?.let { DiscoverOrigin.valueOf(it.uppercase()) }, o.str("provider")?.toInt(),
    )

    @Test
    fun `filtres en requête TMDB`() = cases.each("discover") { c ->
        val f = filter(c.getValue("filter").jsonObject)
        assertEquals(c.str("path"), f.spec().path)
        assertEquals(c.getValue("params").jsonObject.mapValues { it.value.jsonPrimitive.content }, f.params(c.now, ZoneOffset.UTC))
    }

    @Test
    fun `genres de l'autre type`() = cases.each("withType") { c ->
        assertEquals(ints(c["genres"]).toSet(), filter(c.getValue("filter").jsonObject).with(type(c.str("type"))).genres)
    }

    @Test
    fun `films d'une saga dans l'ordre`() = cases.each("sagaOrder") { c ->
        assertEquals(ints(c["ids"]), Explore.sagaOrder(c.list("parts").map { it.jsonObject }) { it.str("release_date") }.map { it.str("id")!!.toInt() })
    }

    @Test
    fun `nom d'une saga sans le suffixe de TMDB`() = cases.each("sagaName") { c -> assertEquals(c.str("shown"), Explore.sagaName(c.str("full")!!)) }

    @Test
    fun `années et note moyenne d'une saga`() = cases.each("sagaFacts") { c ->
        val films = c.list("films").map { it.jsonObject }
        assertEquals(c.str("years"), Explore.sagaYears(films.map { it.str("date") }))
        assertEquals(c.str("rating")?.toDouble(), Explore.sagaRating(films.map { it.str("rating")?.toDouble() }))
    }

    @Test
    fun `avancement d'une saga`() = cases.each("sagaProgress") { c ->
        val films = c.list("films").map { it.jsonObject }.map { it.str("id")!!.toInt() to it.str("date") }
        val values = c.getValue("values").jsonObject.mapValues { it.value.jsonPrimitive.content }
        assertEquals(SagaProgress(ints(c["watched"]), c.str("next")?.toInt()), Explore.sagaProgress(films, values, Explore.day(c.now, ZoneOffset.UTC)))
    }

    @Test
    fun `pages ouvertes au profil`() = cases.each("pages") { c ->
        val shown = ExplorePage.entries.filter { exploreShows(it, c.str("age")!!.toInt(), c.str("linked") == "true") }
        assertEquals(c.list("pages").map { it.jsonPrimitive.content }, shown.map { it.name.lowercase() })
    }

    @Test
    fun `calendrier par jour`() = cases.each("calendar") { c ->
        val lists = c.list("lists").map { l ->
            (l as JsonArray).map { it.jsonObject }.map {
                CalendarEvent(it.str("day")!!, type(it.str("type")), it.str("id")!!.toInt(), CalendarEvent.Kind.valueOf(it.str("kind")!!.uppercase()),
                    it.str("mine") == "true", it.str("season")?.toInt(), it.str("episode")?.toInt())
            }
        }
        val expected = c.list("days").map { it.jsonObject }.map { it.str("day") to ints(it["ids"]) }
        assertEquals(expected, Explore.calendar(lists, c.str("from")!!, c.str("to")!!).map { (day, events) -> day to events.map { it.id } })
    }

    @Test
    fun `séries suivies`() = cases.each("followedShows") { c ->
        assertEquals(ints(c["ids"]), Explore.followedShows(c.getValue("values").jsonObject.mapValues { it.value.jsonPrimitive.content }))
    }

    @Test
    fun `alerte posée ou retirée`() = cases.each("toggleAlert") { c ->
        val show = c.getValue("show").jsonObject
        val episode = c.getValue("episode").jsonObject
        val after = Explore.toggleAlert(c.raw("before"), show.str("id")!!.toInt(), show.str("title")!!, c.str("season")!!.toInt(),
            episode.str("number")!!.toInt(), episode.str("title")!!, c.str("airDate")!!, c.now)
        assertEquals(c["after"], Json.parseToJsonElement(after))
    }

    @Test
    fun `alertes du jour`() = cases.each("dueAlerts") { c ->
        val (due, kept) = Explore.dueAlerts(c.raw("alerts"), c.now, ZoneOffset.UTC)
        assertEquals(c.list("due").map { it.jsonPrimitive.content }, due.map { it.airDate })
        assertEquals(c.list("kept").map { it.jsonPrimitive.content }, Json.parseToJsonElement(kept).jsonObject.keys.toList())
    }
}
