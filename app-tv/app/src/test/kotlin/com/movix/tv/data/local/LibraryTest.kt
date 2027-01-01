package com.movix.tv.data.local

import com.movix.tv.data.tmdb.MediaType
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.boolean
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.doubleOrNull
import kotlinx.serialization.json.int
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.File
import java.time.Instant

class LibraryTest {
    private fun p(pos: Int, dur: Int, ts: String) = """{"position":$pos,"duration":$dur,"timestamp":"$ts"}"""

    @Test
    fun continueWatchingKeepsOneEpisodePerShowAndSortsByRecency() {
        val values = mapOf(
            "progress_tv_94997_s2_e2" to p(3000, 4000, "2026-10-10T10:00:00Z"),
            "progress_tv_94997_s2_e3" to p(1400, 3960, "2026-10-14T10:00:00Z"),
            "progress_27205" to p(600, 8880, "2026-10-12T10:00:00Z"),
            "progress_1" to p(10, 8000, "2026-10-15T10:00:00Z"),   // < 2 % : présent (pas de durée minimum)
            "progress_2" to p(7900, 8000, "2026-10-15T11:00:00Z"), // ≥ 95 % : film fini, absent
            "watchlist_movie" to "[]",
        )
        val list = Library.continueWatching(values)
        assertEquals(listOf("progress_1", "progress_tv_94997_s2_e3", "progress_27205"), list.map { it.key })
        assertEquals(2, list[1].season); assertEquals(3, list[1].episode)
    }

    @Test
    fun continueWatchingHasNoLimit() {
        val values = (1..20).associate { "progress_$it" to p(600, 6000, "2026-10-%02dT10:00:00Z".format(it)) }
        assertEquals(20, Library.continueWatching(values).size)
    }

    @Test
    fun finishedEpisodeMovesToNextEpisode() {
        val values = mapOf("progress_tv_5_s1_e4" to p(3900, 4000, "2026-10-15T10:00:00Z"))
        val e = Library.continueWatching(values).single()
        assertEquals("progress_tv_5_s1_e5", e.key)
        assertEquals(5, e.id); assertEquals(1, e.season); assertEquals(5, e.episode)
        assertEquals(0.0, e.progress.position, 0.0) // épisode suivant pas encore commencé
    }

    @Test
    fun accountEpisodeWinsWhenNewer() {
        val counts = mapOf(1 to 8, 2 to 6)
        fun server(s: Int, e: Int, at: String, watched: Boolean = false) = TitleHistory(
            estimated = true, position = 60.0, duration = 1000.0, season = s, episode = e, lastWatchedAt = at,
            episodes = listOf(TitleHistory.Episode(s, e, 60.0, 1000.0, watched)),
        )
        fun resume(values: Map<String, String>, h: TitleHistory) = Library.resumeEpisode(values, 72, counts, 2 to 6, h)
        assertEquals(1 to 4, resume(emptyMap(), server(1, 4, "2026-01-01T00:00:00.000Z")))
        assertEquals(2 to 1, resume(emptyMap(), server(1, 8, "2026-01-01T00:00:00.000Z", watched = true)))
        val local = mapOf("progress_tv_72_s1_e2" to p(300, 1000, "2026-06-01T00:00:00Z"))
        assertEquals(1 to 2, resume(local, server(1, 4, "2020-01-01T00:00:00.000Z")))
        assertEquals(1 to 4, resume(local, server(1, 4, "2999-01-01T00:00:00.000Z")))
        // Numéros d'anime-sama : ils ne valent pas pour les saisons de TMDB.
        assertEquals(1 to 2, resume(local, server(1, 4, "2999-01-01T00:00:00.000Z").copy(animeMode = true)))
    }

    @Test
    fun emptyZeroOrFalseMarkIsNotWatched() {
        val marks = mapOf("watched_episodes_tv_73" to """{"S1E1":true,"s1e2":1,"S1E3":0,"S1E4":null,"S1E5":"","S1E6":false}""")
        assertEquals(setOf("S1E1", "S1E2"), Library.watchedEpisodes(marks, 73))
    }

    @Test
    fun overlayLocalUsesNewerLocalProgressAndDropsFinishedMovies() {
        fun entry(key: String, id: Int, type: MediaType, s: Int?, e: Int?, pos: Double, ts: String) =
            ContinueEntry(key, id, type, s, e, Progress(pos, 3000.0, ts), WatchMeta("T$id"))
        val server = listOf(
            entry("progress_tv_9_s1_e2", 9, MediaType.TV, 1, 2, 100.0, "2026-10-16T10:00:00.000Z"),
            entry("progress_550", 550, MediaType.MOVIE, null, null, 600.0, "2026-10-16T09:00:00.000Z"),
            entry("progress_13", 13, MediaType.MOVIE, null, null, 900.0, "2026-10-16T08:00:00.000Z"),
            entry("progress_77", 77, MediaType.MOVIE, null, null, 500.0, "2026-10-16T07:00:00.000Z"),
        )
        val values = mapOf(
            "progress_tv_9_s1_e2" to p(1500, 3000, "2026-10-16T10:00:05Z"), // plus récente : prise
            "progress_550" to p(7900, 8000, "2026-10-16T09:30:00Z"),        // film fini : retiré
            "progress_13" to p(100, 3000, "2026-10-16T07:00:00Z"),          // plus vieille : ignorée
            "progress_77" to "{pas du json",                                // illisible : ignorée
        )
        val out = Library.overlayLocal(server, values, Instant.parse("2026-10-16T11:00:00Z"))
        assertEquals(listOf("progress_tv_9_s1_e2", "progress_13", "progress_77"), out.map { it.key })
        assertEquals(1500.0, out[0].progress.position, 0.0)
        assertEquals("T9", out[0].meta?.title)
        assertEquals(900.0, out[1].progress.position, 0.0)
        assertEquals(500.0, out[2].progress.position, 0.0)
        // Retirés à la main : cachés tout de suite, sauf ce qui a été relu depuis.
        val hidden = mapOf("tv:9" to "2026-10-16T10:00:02Z", "movie:77" to "2026-10-16T10:00:02Z")
        assertEquals(listOf("progress_tv_9_s1_e2", "progress_13"), Library.overlayLocal(server, values, Instant.parse("2026-10-16T11:00:00Z"), hidden).map { it.key })
    }

    @Test
    fun continueWatchingReadsTheSiteList() {
        val values = mapOf(
            // Format du site : anciens films en nombre, séries avec l'épisode en cours.
            Library.CONTINUE_KEY to """{"movies":[{"id":550,"lastAccessed":"2026-10-16T09:00:00.000Z"},27205],
                "tv":[{"id":125988,"currentEpisode":{"season":1,"episode":4},"lastAccessed":"2026-10-16T12:00:00.000Z"}]}""",
            "progress_tv_125988_s1_e4" to p(900, 3000, "2026-10-16T11:00:00Z"),
            "progress_tv_125988_s1_e2" to p(900, 3000, "2026-10-01T11:00:00Z"),
            "progress_550" to p(5900, 6000, "2026-10-16T09:30:00Z"), // fini : retiré
        )
        val list = Library.continueWatching(values)
        assertEquals(listOf("progress_tv_125988_s1_e4", "progress_27205"), list.map { it.key })
        assertEquals(900.0, list[0].progress.position, 0.0)
        assertEquals(0.0, list[1].progress.duration, 0.0) // sans position connue
    }

    @Test
    fun touchContinueMovesTheTitleFirstInTheSiteFormat() {
        val values = mapOf(Library.CONTINUE_KEY to """{"movies":[{"id":1}],"tv":[{"id":7,"currentEpisode":{"season":1,"episode":1}},{"id":9}],"extra":true}""")
        val out = Library.touchContinue(values, MediaType.TV, 9, 2, 5, Instant.parse("2026-10-16T12:00:00Z"))
        val list = Library.continueWatching(mapOf(Library.CONTINUE_KEY to out))
        assertEquals(9, list.first().id)
        assertEquals(2, list.first().season); assertEquals(5, list.first().episode)
        assertTrue(out.contains("\"extra\":true"))
        assertTrue(out.contains("\"movies\":[{\"id\":1}]"))
    }

    @Test
    fun corruptValuesAreIgnored() {
        assertTrue(Library.continueWatching(mapOf("progress_3" to "{pas du json")).isEmpty())
    }

    @Test
    fun incompleteEntryKeepsTheRestOfTheLibrary() {
        val values = mapOf(
            "watched_episodes_tv_9" to """{"S1E1":true,"S1E2":{"at":1}}""",
        )
        val watched = mapOf("watched_episodes_tv_9" to Library.markWatched(values, 9, 1, 3))
        assertEquals(setOf("S1E1", "S1E2", "S1E3"), Library.watchedEpisodes(watched, 9))
    }

    @Test
    fun resumeEpisodeMovesToNextWhenFinished() {
        val finished = mapOf("progress_tv_5_s1_e4" to p(3900, 4000, "2026-10-15T10:00:00Z"))
        assertEquals(1 to 5, Library.resumeEpisode(finished, 5))
        val ongoing = mapOf("progress_tv_5_s1_e4" to p(900, 4000, "2026-10-15T10:00:00Z"))
        assertEquals(1 to 4, Library.resumeEpisode(ongoing, 5))
        assertNull(Library.resumeEpisode(emptyMap(), 5))
    }

    @Test
    fun resumeEpisodeFollowsTheLastOneOpenedAcrossSeasons() {
        val counts = mapOf(0 to 3, 1 to 4, 2 to 6)
        val finished = mapOf("progress_tv_5_s1_e4" to p(4000, 4000, "2026-10-15T10:00:00Z"))
        assertEquals(2 to 1, Library.resumeEpisode(finished, 5, counts))
        // Suite pas encore diffusée : on reste sur le dernier.
        assertEquals(1 to 4, Library.resumeEpisode(finished, 5, counts, 1 to 4))
        // Ouvert ensuite sur le site, sans position ; puis vu là-bas dans un lecteur web.
        val opened = finished + (Library.CONTINUE_KEY to """{"movies":[],"tv":[{"id":5,"currentEpisode":{"season":2,"episode":2},"lastAccessed":"2026-10-16T10:00:00Z"}]}""")
        assertEquals(2 to 2, Library.resumeEpisode(opened, 5, counts))
        assertEquals(2 to 3, Library.resumeEpisode(opened + ("watched_episodes_tv_5" to """{"S2E2":true}"""), 5, counts))
    }

    /** Règles communes à toutes les plateformes : `tests/fixtures/vu.json`, à la racine du dépôt. */
    @Test
    fun sharedWatchedAndResumeCases() {
        val file = generateSequence(File("").absoluteFile) { it.parentFile }.map { File(it, "tests/fixtures/vu.json") }.first { it.exists() }
        val rules = Json.parseToJsonElement(file.readText()).jsonObject
        fun each(rule: String, check: (JsonObject, String) -> Unit) = rules.getValue(rule).jsonArray.forEach { check(it.jsonObject, it.jsonObject.getValue("name").jsonPrimitive.content) }
        fun JsonObject.num(k: String) = getValue(k).jsonPrimitive.doubleOrNull
        fun JsonObject.int(k: String) = getValue(k).jsonPrimitive.int
        fun JsonObject.yes(k: String) = getValue(k).jsonPrimitive.boolean
        fun JsonObject.pair(k: String) = (getValue(k) as? JsonObject)?.let { it.int("season") to it.int("episode") }
        fun JsonObject.progress(k: String) = num(k)?.let { Progress(it, num("duration")!!, "2026-10-15T10:00:00Z") }

        each("save") { c, name -> assertEquals(name, c.num("saved"), Library.positionToSave(c.num("position")!!, c.num("duration")!!, c.yes("ended"), c.num("creditsStart"))) }
        each("mark") { c, name ->
            val values = listOfNotNull(
                c.progress("before")?.let { "progress_tv_9_s1_e1" to Library.encodeProgress(it.position, it.duration) },
                Library.HISTORY_DISABLED_KEY to c.yes("historyDisabled").toString(),
            ).toMap()
            assertEquals(name, c.yes("marks"), Library.markOnFinish(values, 9, 1, 1, c.num("after")!!, c.num("duration")!!) != null)
            val film = values.mapKeys { (k, _) -> if (k == "progress_tv_9_s1_e1") "progress_9" else k }
            assertEquals("film : $name", c.yes("marks"), Library.crossesFinish(film, "progress_9", c.num("after")!!, c.num("duration")!!))
        }
        each("badge") { c, name ->
            val values = listOfNotNull(
                c.progress("position")?.let { "progress_tv_9_s1_e1" to Library.encodeProgress(it.position, it.duration) },
                "watched_episodes_tv_9" to """{"S1E1":${c.yes("marked")}}""",
            ).toMap()
            assertEquals(name, c.yes("shown"), "S1E1" in Library.watchedEpisodes(values, 9))
        }
        each("marks") { c, name ->
            assertEquals(name, c.yes("shown"), "S1E1" in Library.watchedEpisodes(mapOf("watched_episodes_tv_9" to c.getValue("marks").toString()), 9))
        }
        each("over") { c, name -> assertEquals(name, c.yes("over"), Library.isOver(c.progress("position"), c.yes("marked"))) }
        each("nextUnread") { c, name ->
            val dates = if ("airDate" in c) mapOf(3 to null, 4 to c.getValue("airDate").jsonPrimitive.contentOrNull) else mapOf(3 to null)
            assertEquals(name, if (c.getValue("offered").jsonPrimitive.boolean) 1 to 4 else null, Library.nextUnread(dates, 1, 3, c.getValue("today").jsonPrimitive.content))
        }
        each("next") { c, name ->
            val counts = c.getValue("seasons").jsonArray.associate { it.jsonObject.int("season") to it.jsonObject.int("episodes") }
            assertEquals(name, c.pair("next"), Library.nextEpisode(counts, c.pair("lastAired"), c.int("season"), c.int("episode")))
        }
    }

    /** Rangée « Reprendre », mêmes cas que les autres plateformes : `tests/fixtures/reprendre.json`. */
    @Test
    fun sharedContinueRowCases() {
        val file = generateSequence(File("").absoluteFile) { it.parentFile }.map { File(it, "tests/fixtures/reprendre.json") }.first { it.exists() }
        for (c in Json.parseToJsonElement(file.readText()).jsonObject.getValue("row").jsonArray.map { it.jsonObject }) {
            val values = c.getValue("values").jsonObject.mapValues { it.value.toString() }
            val server = (c["server"] as? JsonArray)?.map { key ->
                val n = Regex("\\d+").findAll(key.jsonPrimitive.content).map { it.value.toInt() }.toList()
                // Carte du serveur, d'avant toutes les lectures des cas.
                ContinueEntry(key.jsonPrimitive.content, n[0], if (n.size > 1) MediaType.TV else MediaType.MOVIE, n.getOrNull(1), n.getOrNull(2), Progress(100.0, 1000.0, "2026-12-01T00:00:00Z"), null)
            }
            val row = if (server == null) Library.continueWatching(values) else Library.overlayLocal(server, values, Instant.parse(c.getValue("readAt").jsonPrimitive.content))
            assertEquals(c.getValue("name").jsonPrimitive.content, c.getValue("row").jsonArray.map { it.jsonPrimitive.content }, row.map { it.key })
        }
    }

    @Test
    fun episodeIsMarkedOnlyWhenPlaybackCrosses95Percent() {
        val halfway = mapOf("progress_tv_9_s1_e2" to p(1800, 3600, "2026-10-15T10:00:00Z"))
        assertNull(Library.markOnFinish(halfway, 9, 1, 2, 3400.0, 3600.0))
        assertEquals(setOf("S1E2"), Library.watchedEpisodes(mapOf("watched_episodes_tv_9" to Library.markOnFinish(halfway, 9, 1, 2, 3420.0, 3600.0)!!), 9))
        // Déjà fini, puis « Vu » retiré ailleurs : les sauvegardes suivantes ne le remettent pas.
        val finished = mapOf("progress_tv_9_s1_e2" to p(3600, 3600, "2026-10-15T10:00:00Z"))
        assertNull(Library.markOnFinish(finished, 9, 1, 2, 3500.0, 3600.0))
        // Vidéo d'erreur de quelques secondes.
        assertNull(Library.markOnFinish(emptyMap(), 9, 1, 2, 20.0, 20.0))
    }

    @Test
    fun titleIsWatchedOnlyWhenMarkedForItsType() {
        val values = mapOf("watched_movie" to """[{"id":550,"type":"movie"},{"id":"13"},680]""", "watched_tv" to "illisible")
        assertTrue(listOf(550, 13, 680).all { Library.isWatched(values, MediaType.MOVIE, it) })
        assertFalse(Library.isWatched(values, MediaType.MOVIE, 1))
        assertFalse(Library.isWatched(values, MediaType.TV, 550))
    }

    @Test
    fun markWatchedKeepsExistingEpisodes() {
        val first = Library.markWatched(emptyMap(), 9, 1, 1)
        val second = Library.markWatched(mapOf("watched_episodes_tv_9" to first), 9, 1, 2)
        assertEquals(setOf("S1E1", "S1E2"), Library.watchedEpisodes(mapOf("watched_episodes_tv_9" to second), 9))
    }

    @Test
    fun watchMetaIsCappedAt400AndMostRecentLast() {
        assertEquals(400, Library.WATCH_META_MAX)
        var raw = ""
        for (i in 1..405) raw = Library.putWatchMeta(mapOf(TvKeys.WATCH_META to raw).filterValues { it.isNotEmpty() }, "progress_$i", WatchMeta("T$i"))
        val meta = Library.watchMeta(mapOf(TvKeys.WATCH_META to raw))
        assertEquals(Library.WATCH_META_MAX, meta.size)
        assertNull(meta["progress_1"])
        assertNull(meta["progress_5"])
        assertEquals("T6", meta["progress_6"]?.title)
        assertEquals("T405", meta["progress_405"]?.title)
    }

    @Test
    fun watchMetaEvictionSkipsKeptKeys() {
        var raw = ""
        // Les 3 plus vieilles fiches sont dans la rangée « Reprendre » actuelle : gardées.
        val keep = setOf("progress_1", "progress_2", "progress_3")
        for (i in 1..402) raw = Library.putWatchMeta(mapOf(TvKeys.WATCH_META to raw).filterValues { it.isNotEmpty() }, "progress_$i", WatchMeta("T$i"), keep)
        val meta = Library.watchMeta(mapOf(TvKeys.WATCH_META to raw))
        assertEquals(Library.WATCH_META_MAX, meta.size)
        assertEquals("T1", meta["progress_1"]?.title)
        assertEquals("T3", meta["progress_3"]?.title)
        assertNull(meta["progress_4"]) // plus vieilles hors de la rangée : évincées d'abord
        assertNull(meta["progress_5"])
        assertEquals("T6", meta["progress_6"]?.title)
    }

    @Test
    fun watchMetaEvictsOldestWhenEverythingIsKept() {
        var raw = ""
        val keep = (1..401).map { "progress_$it" }.toSet()
        for (i in 1..401) raw = Library.putWatchMeta(mapOf(TvKeys.WATCH_META to raw).filterValues { it.isNotEmpty() }, "progress_$i", WatchMeta("T$i"), keep)
        val meta = Library.watchMeta(mapOf(TvKeys.WATCH_META to raw))
        assertEquals(Library.WATCH_META_MAX, meta.size)
        assertNull(meta["progress_1"])
        assertEquals("T401", meta["progress_401"]?.title)
    }
}
