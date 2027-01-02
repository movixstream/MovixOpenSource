package com.movix.tv.data.explore

import com.movix.tv.Fixtures
import com.movix.tv.data.tmdb.Genres
import com.movix.tv.data.tmdb.MediaType
import com.movix.tv.data.tmdb.TmdbItem
import com.movix.tv.list
import com.movix.tv.raw
import com.movix.tv.str
import com.movix.tv.ui.explore.exploreShows
import com.movix.tv.ui.nav.ExplorePage
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.decodeFromJsonElement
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
        o.str("origin")?.let { DiscoverOrigin.valueOf(it.uppercase()) }, o.str("provider")?.toInt(), o.str("keyword")?.toInt(),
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

    private fun lucky(o: JsonObject) = card(o.str("id")!!.toInt(), MediaType.MOVIE).copy(
        overview = o.str("overview")!!, backdropPath = o.str("backdrop"), posterPath = if (o.str("backdrop") != null || o.str("bare") != null) null else "/p.jpg",
    )

    @Test
    fun `genres du filtre`() = cases.each("filterGenres") { c -> assertEquals(ints(c["ids"]), Genres.filters(type(c.str("type"))).sorted()) }

    @Test
    fun `pays des dates de sortie`() = cases.each("region") { c -> assertEquals(c.str("region"), Explore.region(c.str("language")!!)) }

    @Test
    fun `tirage au hasard`() = cases.each("lucky") { c ->
        val pages = c.list("pages").map { p -> (p as? JsonArray)?.map { lucky(it.jsonObject) } }
        val (pool, error) = Explore.lucky(pages)
        assertEquals(ints(c["ids"]), pool.map { it.id })
        assertEquals(c.str("error"), error?.name?.lowercase())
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
    fun `séries du moment`() = cases.each("airingShows") { c ->
        fun shows(name: String) = c.list(name).map { it.jsonObject }.map { TmdbItem(it.str("id")!!.toInt(), popularity = it.str("popularity")!!.toDouble(), genreIds = it["genre_ids"]?.let(::ints).orEmpty()) }
        assertEquals(ints(c["ids"]), Explore.airingShows(shows("today"), shows("week"), shows("airing"), shows("known")))
    }

    @Test
    fun `titre lisible`() = cases.each("readableTitle") { c -> assertEquals(c.str("readable") == "true", Explore.readable(c.str("title")!!)) }

    @Test
    fun `sorties d'animés`() = cases.each("animeReleases") { c ->
        val got = Json { ignoreUnknownKeys = true }.decodeFromJsonElement<AnimePlanning>(c).events(c.str("from")!!, c.str("to")!!, ZoneOffset.UTC).map { it.first }
        assertEquals(c.list("events").map { it.jsonObject }.map { e ->
            CalendarEvent(e.str("day")!!, type(e.str("type")), e.str("id")!!.toInt(), CalendarEvent.Kind.ANIME, false,
                anime = AnimeRelease(e.str("time"), e.str("label")!!, e.str("lang")!!, e.str("delayed") == "true", e.str("estimated") == "true"))
        }, got)
    }

    @Test
    fun `pages ouvertes au profil`() = cases.each("pages") { c ->
        val shown = ExplorePage.entries.filter { exploreShows(it, c.str("age")!!.toInt()) }
        assertEquals(c.list("pages").map { it.jsonPrimitive.content }, shown.map { it.name.lowercase() })
    }

    @Test
    fun `calendrier par jour`() = cases.each("calendar") { c ->
        val lists = c.list("lists").map { l ->
            (l as JsonArray).map { it.jsonObject }.map {
                CalendarEvent(it.str("day")!!, type(it.str("type")), it.str("id")!!.toInt(), CalendarEvent.Kind.valueOf(it.str("kind")!!.uppercase()),
                    it.str("mine") == "true", it.str("season")?.toInt(), it.str("episode")?.toInt(),
                    anime = it.str("lang")?.let { lang -> AnimeRelease(null, it.str("label")!!, lang, delayed = false, estimated = false) })
            }
        }
        val expected = c.list("days").map { it.jsonObject }.map { it.str("day") to ints(it["ids"]) }
        val days = Explore.calendar(lists, c.str("from")!!, c.str("to")!!)
        assertEquals(expected, days.map { (day, events) -> day to events.map { it.id } })
        c.list("days").map { it.jsonObject }.zip(days).filter { "episodes" in it.first }.forEach { (want, got) ->
            assertEquals(want.list("episodes").map(::ints), got.second.map { listOfNotNull(it.episode, it.last) })
        }
    }

    @Test
    fun `séries suivies`() = cases.each("followedShows") { c ->
        assertEquals(ints(c["ids"]), Explore.followedShows(c.getValue("values").jsonObject.mapValues { it.value.jsonPrimitive.content }))
    }

    @Test
    fun `une alerte vaut pour son épisode`() = cases.each("alertEvents") { c ->
        val found = Explore.alertEvents(c.getValue("values").jsonObject.mapValues { it.value.jsonPrimitive.content })
        assertEquals(
            c.list("events").map { it.jsonObject }.map { e -> listOf(e.str("day"), e.str("id"), e.str("season"), e.str("episode")) },
            found.map { listOf(it.day, "${it.id}", "${it.season}", "${it.episode}") },
        )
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
