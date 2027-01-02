package com.movix.tv.data.account

import java.io.File
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class SyncMergeTest {
    private fun p(pos: Int, ts: String) = """{"position":$pos,"duration":3600,"timestamp":"$ts"}"""

    @Test
    fun onlySiteKeysAreSynced() {
        assertTrue(SyncMerge.isSynced("progress_550"))
        assertTrue(SyncMerge.isSynced("progress_tv_1396_s1_e2"))
        assertTrue(SyncMerge.isSynced("watchlist_tv"))
        assertTrue(SyncMerge.isSynced("watched_episodes_tv_1396"))
        assertTrue(SyncMerge.isSynced("anti_spoiler"))
        assertFalse(SyncMerge.isSynced("movix_tv_vip_key"))
        assertFalse(SyncMerge.isSynced("access_code"))
        assertFalse(SyncMerge.isSynced("progress_abc"))
    }

    @Test
    fun newestProgressWinsBothWays() {
        val local = mapOf("progress_1" to p(100, "2026-10-15T10:00:00Z"), "progress_2" to p(900, "2026-10-15T12:00:00Z"))
        val remote = mapOf("progress_1" to p(500, "2026-10-15T11:00:00Z"), "progress_2" to p(300, "2026-10-15T09:00:00Z"))
        val r = SyncMerge.merge(local, remote, emptyMap())
        assertEquals(remote["progress_1"], r.applyLocal["progress_1"])
        assertEquals(setOf("progress_2"), r.push)
    }

    @Test
    fun progressMissingOnOneSideIsCopiedOrRemoved() {
        val local = mapOf("progress_1" to p(1, "a"), "progress_3" to p(3, "c"))
        val r = SyncMerge.merge(local, mapOf("progress_2" to p(2, "b")), mapOf("progress_1" to null))
        assertEquals(setOf("progress_1"), r.push)
        assertEquals(mapOf("progress_2" to p(2, "b"), "progress_3" to null), r.applyLocal)
        assertEquals(local.keys, SyncMerge.merge(local, emptyMap(), emptyMap()).push)
    }

    @Test
    fun serverWinsWhenNothingPending() {
        val r = SyncMerge.merge(
            mapOf("watchlist_movie" to """[{"id":1,"type":"movie"}]""", "watched_tv" to "[]"),
            mapOf("watchlist_movie" to """[{"id":2,"type":"movie"}]"""),
            emptyMap(),
        )
        assertEquals("""[{"id":2,"type":"movie"}]""", r.applyLocal["watchlist_movie"])
        assertTrue(r.applyLocal.containsKey("watched_tv") && r.applyLocal["watched_tv"] == null)
        assertTrue(r.push.isEmpty())
    }

    @Test
    fun pendingListIsUnitedThenPushed() {
        val r = SyncMerge.merge(
            mapOf("watchlist_movie" to """[{"id":1,"type":"movie","title":"local"}]"""),
            mapOf("watchlist_movie" to """[{"id":2,"type":"movie"},{"id":1,"type":"movie","title":"serveur"}]"""),
            mapOf("watchlist_movie" to null),
        )
        val merged = r.applyLocal["watchlist_movie"]!!
        assertTrue(merged.contains("\"id\":2") && merged.contains("local") && !merged.contains("serveur"))
        assertEquals(setOf("watchlist_movie"), r.push)
    }

    @Test
    fun pendingObjectsAreUnited() {
        assertEquals(
            """{"S1E1":true,"S1E2":true}""",
            SyncMerge.union("""{"S1E2":true}""", """{"S1E1":true}"""),
        )
    }

    @Test
    fun continueListsAreUnitedTitleByTitle() {
        val tv = """{"movies":[{"id":1,"lastAccessed":"2026-10-15"}],"tv":[]}"""
        val site = """{"movies":[{"id":1,"lastAccessed":"2026-10-20"},{"id":2,"lastAccessed":"2026-10-10"}],"tv":[{"id":9}]}"""
        assertEquals(site, SyncMerge.union(tv, site))
    }

    @Test
    fun onlyChangesArePushed() {
        fun ops(key: String, value: String, base: String?) = SyncMerge.ops(key, value, base).map { it.op to it.value }
        assertEquals(
            listOf("arrayRemove" to """{"id":1}""", "arrayAdd" to """{"id":3}"""),
            ops("watchlist_tv", """[{"id":3},{"id":2}]""", """[{"id":1},{"id":2}]"""),
        )
        assertEquals(
            listOf(
                "objPatch" to """{"set":{"movies":{"__arrayPatch":{"add":[{"id":1,"lastAccessed":"b"}]}}}}""",
                "objPatch" to """{"set":{"movies":{"__arrayPatch":{"remove":[{"id":2}]}}}}""",
            ),
            ops("continueWatching", """{"movies":[{"id":1,"lastAccessed":"b"}],"tv":[]}""", """{"movies":[{"id":1,"lastAccessed":"a"},{"id":2}],"tv":[]}"""),
        )
        assertEquals(
            listOf("objPatch" to """{"set":{"movies":[{"id":1},550]}}"""),
            ops("continueWatching", """{"movies":[{"id":1},550]}""", """{"movies":[550]}"""),
        )
        assertEquals(
            listOf("objPatch" to """{"set":{"S1E2":true}}""", "objPatch" to """{"remove":["S1E1"]}"""),
            ops("watched_episodes_tv_9", """{"S1E2":true}""", """{"S1E1":true}"""),
        )
        assertEquals(12, ops("watched_episodes_tv_9", (1..1150).joinToString(",", "{", "}") { """"S1E$it":true""" }, null).size)
        assertTrue(ops("watchlist_tv", "[]", "[]").isEmpty())
    }

    /** Cas communs à toutes les plateformes : `tests/fixtures/synchro.json`, à la racine du dépôt. */
    private val cases = Json.parseToJsonElement(
        generateSequence(File("").absoluteFile) { it.parentFile }.map { File(it, "tests/fixtures/synchro.json") }.first { it.exists() }.readText(),
    ).jsonObject
    private fun JsonElement?.raw() = this?.takeIf { it !is JsonNull }?.toString()
    private fun parsed(raw: String?) = raw?.let(Json::parseToJsonElement) ?: JsonNull

    @Test
    fun sharedMergeCases() {
        for (c in cases.getValue("merge").jsonArray.map { it.jsonObject }) {
            fun values(name: String) = c.getValue(name).jsonObject.mapValues { it.value.raw() }
            fun stored(name: String) = values(name).mapValues { it.value!! }
            val name = c.getValue("name").jsonPrimitive.content
            val r = SyncMerge.merge(stored("local"), stored("remote"), values("pending"))
            assertEquals(name, c.getValue("apply").jsonObject.toMap(), r.applyLocal.mapValues { parsed(it.value) })
            assertEquals(name, c.getValue("send").jsonArray.map { it.jsonPrimitive.content }.toSet(), r.push)
        }
    }

    @Test
    fun sharedOpsCases() {
        for (c in cases.getValue("ops").jsonArray.map { it.jsonObject }) {
            val ops = SyncMerge.ops(c.getValue("key").jsonPrimitive.content, c["value"].raw(), c["base"].raw())
            assertEquals(c.getValue("name").jsonPrimitive.content, c["after"], ops.fold(c.getValue("server"), ::applyAsServer))
        }
    }

    /** Ce que le serveur fait d'une opération (`applySyncOpsToValue`, dans `src/utils/syncOps.ts`). */
    private fun applyAsServer(data: JsonElement, op: SyncOp): JsonElement {
        fun id(e: JsonElement) = (e as? JsonObject)?.get("id") ?: e
        fun without(list: List<JsonElement>, items: List<JsonElement>) = list.filter { e -> items.none { id(it) == id(e) } }
        val value = parsed(op.value)
        return when (op.op) {
            "arrayAdd" -> JsonArray(data.jsonArray + listOf(value).filter { v -> data.jsonArray.none { id(it) == id(v) } })
            "arrayRemove" -> JsonArray(without(data.jsonArray, listOf(value)))
            "objPatch" -> {
                val set = value.jsonObject["set"]?.jsonObject.orEmpty().mapValues { (name, new) ->
                    val patch = (new as? JsonObject)?.get("__arrayPatch")?.jsonObject ?: return@mapValues new
                    val list = data.jsonObject[name]?.jsonArray.orEmpty()
                    val add = patch["add"]?.jsonArray.orEmpty()
                    val kept = without(list, patch["remove"]?.jsonArray.orEmpty())
                    JsonArray(kept.map { e -> add.firstOrNull { id(it) == id(e) } ?: e } + without(add, kept))
                }
                JsonObject(data.jsonObject + set - value.jsonObject["remove"]?.jsonArray.orEmpty().map { it.jsonPrimitive.content }.toSet())
            }
            else -> error(op.op)
        }
    }

    @Test
    fun historySettingIsReceivedNeverSent() {
        val key = "settings_disable_history"
        val r = SyncMerge.merge(mapOf(key to "false"), mapOf(key to "true"), mapOf(key to null))
        assertEquals(mapOf(key to "true"), r.applyLocal)
        assertTrue(r.push.isEmpty())
        assertTrue(SyncMerge.merge(mapOf(key to "true"), emptyMap(), emptyMap()).applyLocal.isEmpty())
        assertTrue(SyncMerge.ops(key, "false", null).isEmpty())
        assertTrue(SyncMerge.ops(key, null, "true").isEmpty())
    }

    @Test
    fun customListChangedOnBothSidesKeepsAllItsTitles() {
        fun list(name: String, vararg ids: Int) = ids.joinToString(",", """[{"id":"100","name":"$name","items":[""", "]}]") { """{"id":$it,"type":"movie"}""" }
        val key = "custom_lists"
        val pending = mapOf(key to list("Soirée", 1))
        val r = SyncMerge.merge(mapOf(key to list("Soirée", 3, 1)), mapOf(key to list("Week-end", 2, 1)), pending)
        assertEquals(list("Week-end", 3, 1, 2), r.applyLocal[key])
        assertEquals(setOf(key), r.push)
        // Supprimée ici : elle ne revient pas.
        val deleted = SyncMerge.merge(mapOf(key to "[]"), mapOf(key to list("Soirée", 2, 1)), pending)
        assertTrue(deleted.applyLocal.isEmpty())
        assertEquals(setOf(key), deleted.push)
    }

    @Test
    fun nonSyncedKeysAreIgnored() {
        val r = SyncMerge.merge(mapOf("movix_tv_tmdb_key" to "x"), mapOf("access_code" to "VIP"), emptyMap())
        assertTrue(r.applyLocal.isEmpty() && r.push.isEmpty())
    }
}
