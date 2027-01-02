package com.movix.tv.data.local

import com.movix.tv.data.tmdb.MediaType
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.boolean
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.int
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import org.junit.Assert.assertEquals
import org.junit.Test
import java.io.File
import java.time.Instant

/** Règles communes à toutes les plateformes : `tests/fixtures/vu-manuel.json`, à la racine du dépôt. */
class WatchMarksTest {
    private val rules = generateSequence(File("").absoluteFile) { it.parentFile }.map { File(it, "tests/fixtures/vu-manuel.json") }.first { it.exists() }
        .let { Json.parseToJsonElement(it.readText()).jsonObject }

    private fun JsonObject.str(k: String) = getValue(k).jsonPrimitive.contentOrNull
    private fun each(rule: String, check: (JsonObject, String) -> Unit) = rules.getValue(rule).jsonArray.forEach { check(it.jsonObject, it.jsonObject.str("name")!!) }

    @Test
    fun marks() {
        // Écrit sans millisecondes par Java : comparé comme date plus bas.
        val now = Instant.parse(rules.str("now"))
        val item = rules.getValue("item").jsonObject.let { WatchMarks.Title(it.getValue("id").jsonPrimitive.int, it.str("title")!!, it.str("poster")) }
        val aired = rules.getValue("seasons").jsonArray.map { it.jsonObject }.flatMap { s ->
            val dates = s.getValue("episodes").jsonArray.map { it.jsonObject }.map { it.getValue("episode_number").jsonPrimitive.int to it.str("air_date") }
            WatchMarks.aired(s.getValue("season_number").jsonPrimitive.int, dates, ended = false, today = rules.str("now")!!.take(10))
        }
        each("marks") { c, name ->
            val values = c.getValue("before").jsonObject.mapValues { it.value.toString() }
            val type = MediaType.entries.first { it.path == c.str("type") }
            val episodes = c.getValue("episodes").takeIf { it != JsonNull }?.jsonArray?.map { e -> e.jsonArray.map { it.jsonPrimitive.int }.let { it[0] to it[1] } }
            val mark = c.str("action") == "mark"
            val writes = when {
                episodes != null && mark -> WatchMarks.markEpisodes(values, item, episodes, aired, now)
                episodes != null -> WatchMarks.unmarkEpisodes(values, item.id, episodes)
                mark -> WatchMarks.mark(values, type, item, aired, now)
                else -> WatchMarks.unmark(values, type, item.id)
            }
            val after = (values + writes).filterValues { it != null }.mapValues { Json.parseToJsonElement(it.value!!.replace(now.toString(), rules.str("now")!!)) }
            assertEquals(name, c.getValue("after").jsonObject.toMap(), after)
        }
    }

    @Test
    fun episodesWithoutTmdbDoNotMarkTheSeries() =
        assertEquals(mapOf("watched_episodes_tv_7" to """{"S1E1":true,"S1E2":true}"""), WatchMarks.addEpisodes(mapOf("watched_episodes_tv_7" to """{"S1E1":true}"""), 7, 1, listOf(1, 2)))

    /** `tests/fixtures/quitte-a-voir.json`. */
    @Test
    fun startedOrSeenLeavesTheWatchlist() =
        Json.parseToJsonElement(File("../../tests/fixtures/quitte-a-voir.json").readText()).jsonArray.map { it.jsonObject }.forEach { c ->
            val writes = WatchMarks.settleWatchlist(c.getValue("before").jsonObject.mapValues { it.value.toString() })
            assertEquals(c.str("nom"), c.getValue("after").jsonObject.toMap(), writes.mapValues { (_, v) -> v?.let(Json::parseToJsonElement) ?: JsonNull })
        }

    @Test
    fun oneStateAtATime() {
        val film = ShelfEntry(1, "movie", "", null)
        val started = mapOf("progress_1" to """{"position":300,"duration":6000,"timestamp":"2027-01-02T10:00:00.000Z"}""")
        assertEquals(true, WatchMarks.canWatchlist(emptyMap(), film))
        assertEquals(false, WatchMarks.canWatchlist(started, film))
        assertEquals("déjà dans la liste : il peut en sortir", true, WatchMarks.canWatchlist(started + ("watchlist_movie" to """[{"id":1}]"""), film))
        assertEquals("retiré d'« En cours »", true, WatchMarks.canWatchlist(started, film, TitleHistory(status = "in_progress", retired = true)))
        assertEquals("commencé ailleurs", false, WatchMarks.canWatchlist(emptyMap(), film, TitleHistory(status = "in_progress")))
        assertEquals("une saga n'a pas d'état", true, WatchMarks.canWatchlist(started, film.copy(type = "collection")))
        assertEquals(listOf(1), Library.started(started).map { it.id })
        assertEquals("vu et relancé : il reste vu", emptyList<Int>(), Library.started(started + ("watched_movie" to """[{"id":1}]""")).map { it.id })
    }

    @Test
    fun hiddenFromContinue() = each("hidden") { c, name ->
        val values = c.str("hiddenAt")?.let { mapOf(ContinueHidden.key("p") to ContinueHidden.hide(emptyMap(), "p", MediaType.MOVIE, 7, Instant.parse(it))) }.orEmpty()
        assertEquals(name, c.getValue("hidden").jsonPrimitive.boolean, ContinueHidden.isHidden(ContinueHidden.read(values, "p"), MediaType.MOVIE, 7, c.str("watchedAt")!!))
    }

    @Test
    fun antiSpoiler() = each("spoiler") { c, name ->
        val saved = c.getValue("saved").takeIf { it != JsonNull }?.let { mapOf(AntiSpoiler.KEY to it.toString()) }.orEmpty()
        assertEquals(name, c.getValue("enabled").jsonPrimitive.boolean, AntiSpoiler.read(saved).enabled)
        assertEquals(name, c.getValue("toggled"), Json.parseToJsonElement(AntiSpoiler.read(saved).toggled().encoded()))
    }

    @Test
    fun hidesOnlyUnwatched() = each("hides") { c, name ->
        val spoiler = AntiSpoiler.read(mapOf(AntiSpoiler.KEY to c.getValue("saved").toString()))
        val watched = c.getValue("watched").jsonArray.map { it.jsonPrimitive.content }.toSet()
        val (season, episode) = c.getValue("episode").jsonArray.map { it.jsonPrimitive.int }
        assertEquals(name, c.getValue("hidden").jsonPrimitive.boolean, spoiler.hides(spoiler.episodeNames, watched, season, episode))
    }
}
