package com.movix.tv.data.local

import com.movix.tv.Fixtures
import com.movix.tv.list
import com.movix.tv.raw
import com.movix.tv.str
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.jsonObject
import org.junit.Assert.assertEquals
import org.junit.Test
import java.time.Instant

class ShelvesTest {
    private val cases = Fixtures("listes")
    private fun entry(e: JsonElement) = e.jsonObject.let { ShelfEntry(it.str("id")!!.toInt(), it.str("type")!!, it.str("title")!!, it.str("poster")) }
    private val JsonObject.item get() = (this["item"] as? JsonObject)?.let(::entry)
    private val JsonObject.now get() = Instant.parse(str("now"))
    private fun edits(rule: String, change: (JsonObject) -> String) =
        cases.each(rule) { assertEquals(it["expected"], Json.parseToJsonElement(change(it))) }

    @Test
    fun `titres d'une étagère`() = cases.each("entries") { c ->
        val values = c.getValue("values").jsonObject.mapValues { it.value.toString() }
        assertEquals(c.list("expected").map(::entry), Shelves.entries(values, Shelf.valueOf(c.str("shelf")!!.uppercase())))
    }

    @Test
    fun `ajout et retrait d'un titre`() = edits("toggle") { c ->
        assertEquals(c.str("key"), Shelf.valueOf(c.str("shelf")!!.uppercase()).key(c.item!!.type))
        Shelves.toggle(c.raw("before"), c.item!!, c.now)
    }

    @Test
    fun `listes lues`() = cases.each("lists") { c ->
        val expected = c.list("expected").map { it.jsonObject }.map { CustomList(it.str("id")!!, it.str("name")!!, it.list("items").map(::entry)) }
        assertEquals(expected, Shelves.lists(c.raw("before")))
    }

    @Test
    fun `titre ajouté ou retiré d'une liste`() = edits("toggleInList") { Shelves.toggleInList(it.raw("before"), it.str("list")!!, it.item!!, it.now) }

    @Test
    fun `nouvelle liste`() = edits("createList") { Shelves.createList(it.raw("before"), it.str("input")!!, listOfNotNull(it.item) + (it["items"] as? JsonArray).orEmpty().map(::entry), it.now) }

    @Test
    fun `liste renommée`() = edits("renameList") { Shelves.renameList(it.raw("before"), it.str("list")!!, it.str("input")!!) }

    @Test
    fun `liste supprimée`() = edits("deleteList") { Shelves.deleteList(it.raw("before"), it.str("list")!!) }
}
