package com.movix.tv.data.live

import com.movix.tv.Fixtures
import com.movix.tv.list
import com.movix.tv.raw
import com.movix.tv.str
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import org.junit.Assert.assertEquals
import org.junit.Test
import java.time.Instant

class LiveRulesTest {
    private val cases = Fixtures("tv-direct")
    private fun JsonObject.texts(name: String) = list(name).map { it.jsonPrimitive.content }
    private fun named(name: String, genre: String? = null) = LiveChannel(name, name, null, genre, emptyList(), null)
    private fun servers(c: JsonObject) = if ("servers" in c) c.texts("servers").map { LiveServer(it, "", name = it) } else emptyList()
    /** Chaîne simplifiée des cas de favoris : serveurs sans nom. */
    private fun channel(e: JsonElement) = e.jsonObject.let { c ->
        LiveChannel(c.str("id")!!, c.str("name")!!, c.str("logo"), null, c.texts("servers").map { LiveServer(it, "") }, c.str("catalog"))
    }
    private fun full(e: JsonElement) = e.jsonObject.let { c ->
        LiveChannel(
            c.str("id")!!, c.str("name")!!, c.str("logo"), c.str("genre"),
            c.list("servers").map { it.jsonObject }.map { LiveServer(it.str("id")!!, it.str("label")!!, name = it.str("name")!!) }, c.str("catalog"),
            (c["event"] as? JsonObject)?.let { LiveEvent(it.str("start")?.toLong(), it.str("competition")!!, it.str("live") == "true", it.str("score"), it.str("emoji")!!) },
            c.str("playable") == "true",
        )
    }

    @Test
    fun `listes proposées`() = cases.each("catalogs") { c -> assertEquals(c.texts("expected"), LiveRules.catalogs(c["answer"], c.str("vip") == "true").map { it.id }) }

    @Test
    fun `chaînes d'une liste`() = cases.each("channels") { c -> assertEquals(c.list("expected").map(::full), LiveRules.channels(c["answer"], c.str("catalog")!!)) }

    @Test
    fun `flux d'une chaîne`() = cases.each("streams") { c ->
        val expected = c.list("expected").map { it.jsonObject }.map { s -> LiveStream(s.str("title")!!, s.str("url")!!, s.getValue("headers").jsonObject.mapValues { it.value.jsonPrimitive.content }) }
        assertEquals(expected, LiveRules.streams(c["answer"]))
    }

    @Test
    fun recherche() = cases.each("search") { c -> assertEquals(c.texts("expected"), LiveRules.search(c.texts("names").map { named(it).copy(servers = servers(c)) }, c.str("query")!!).map { it.name }) }

    @Test
    fun genres() = cases.each("genres") { c ->
        val all = c.list("genres").map { named("x", (it as? kotlinx.serialization.json.JsonPrimitive)?.takeIf { p -> p.isString }?.content) }
        assertEquals(c.texts("expected"), LiveRules.genres(all))
    }

    @Test
    fun `chaîne favorite ajoutée ou retirée`() = cases.each("toggleFavorite") { c ->
        assertEquals(c["expected"], Json.parseToJsonElement(LiveRules.toggleFavorite(c.raw("before"), channel(c.getValue("channel")), Instant.parse(c.str("now")))))
    }

    @Test
    fun `chaînes favorites`() = cases.each("favorites") { c ->
        val found = LiveRules.favorites(c.raw("saved"), c.list("channels").map(::channel))
        assertEquals(c.list("expected").map { it.jsonObject }.map { it.str("id") to it.texts("servers") }, found.map { it.id to it.servers.map { s -> s.id } })
    }
}
