package com.movix.tv.data.cinegraph

import com.movix.tv.Fixtures
import com.movix.tv.data.tmdb.TmdbNamed
import com.movix.tv.list
import com.movix.tv.str
import java.io.File
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.decodeFromJsonElement
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import org.junit.Assert.assertEquals
import org.junit.Test

class CineGraphTest {
    private val cases = Fixtures("cinegraph")
    private val json = Json { ignoreUnknownKeys = true; explicitNulls = false; coerceInputValues = true }
    private val words = json.decodeFromString<CineKeywords>(File("src/main/assets/cinegraph/keywords.json").readText())
    private val graph = CineGraph(words, "fr-FR")

    private inline fun <reified T> read(e: JsonElement): T = json.decodeFromJsonElement(e)
    private inline fun <reified T> byKey(e: JsonElement?): Map<String, T> = (e as? JsonObject).orEmpty().mapValues { read<T>(it.value) }

    private fun any(v: Any?): JsonElement = when (v) {
        null -> JsonNull
        is Number -> JsonPrimitive(v)
        is Enum<*> -> JsonPrimitive(v.name.lowercase())
        is List<*> -> JsonArray(v.map(::any))
        else -> JsonPrimitive(v.toString())
    }
    private fun obj(vararg fields: Pair<String, Any?>) = buildJsonObject { fields.forEach { (k, v) -> if (v != null) put(k, any(v)) } }
    private fun reason(r: CineReason) = when (r) {
        is CineReason.Crew -> obj("type" to "crew", "job" to r.job)
        is CineReason.Plays -> obj("type" to "plays", "character" to r.character)
        is CineReason.CrewOn -> obj("type" to "crewOn", "job" to r.job)
        is CineReason.Saga -> obj("type" to "saga", "name" to r.name, "part" to r.part, "parts" to r.parts)
        is CineReason.SameDirector -> obj("type" to "sameDirector", "people" to r.people.map { it.id }, "job" to r.job)
        is CineReason.SharedCast -> obj("type" to "sharedCast", "people" to r.people.map { it.id })
        is CineReason.Themes -> obj("type" to "themes", "keywords" to r.keywords, "genres" to r.genres.map { it.name })
        is CineReason.Together -> obj("type" to "together", "works" to r.works.map { it.key })
    }
    /** Même résumé que les cas partagés. */
    private fun check(want: JsonObject, map: CineMap) {
        assertEquals(want.str("title"), map.root.title)
        assertEquals(want.list("zones").toList(), map.zones.map { z ->
            obj("kind" to z.kind, "items" to z.items, "people" to z.people.map { it.id }.ifEmpty { null }, "job" to z.job, "saga" to z.saga)
        })
        val items = want.getValue("items").jsonObject
        assertEquals(items.keys, map.items.keys)
        items.forEach { (key, item) ->
            assertEquals(key, item.jsonObject.list("reasons").toList(), map.items.getValue(key).reasons.map(::reason))
            assertEquals(key, item.jsonObject.list("related").map { it.jsonPrimitive.content }, map.items.getValue(key).related)
        }
    }

    @Test
    fun `carte d'une œuvre`() = cases.each("works") { c ->
        val input = c.getValue("input").jsonObject
        val kind = CineKind.valueOf(input.str("type")!!.uppercase())
        val details = input.getValue("details")
        val links = read<RawLinks>(details)
        assertEquals(c.list("actors").map { it.jsonPrimitive.content.toInt() }, graph.team(kind, links).actors.map { it.id })
        assertEquals(c.list("candidates").map { it.jsonPrimitive.content }, graph.candidates(kind, read<RawWork>(details).id, links).map { it.key })
        check(c.getValue("map").jsonObject, graph.map(
            kind, read(details), links, input["collection"]?.let { read<RawCollection>(it) },
            byKey<RawCareer>(input["personCredits"]).mapKeys { it.key.toInt() }, byKey<List<TmdbNamed>>(input["candidateKeywords"]),
        ))
    }

    @Test
    fun `carte d'un artiste`() = cases.each("people") { c ->
        val input = c.getValue("input").jsonObject
        val person = read<RawPerson>(input.getValue("person"))
        assertEquals(c.list("sources").map { it.jsonPrimitive.content }, graph.sources(person).map { it.key })
        check(c.getValue("map").jsonObject, graph.map(person, byKey(input["workCredits"])))
    }

    @Test
    fun `mots-clés`() = cases.each("keywords") { c ->
        assertEquals(c.str("label"), words.label(c.str("word")!!, c.str("lang")!!))
        assertEquals(c.str("meta"), words.isMeta(c.str("word")!!).toString())
    }
}
