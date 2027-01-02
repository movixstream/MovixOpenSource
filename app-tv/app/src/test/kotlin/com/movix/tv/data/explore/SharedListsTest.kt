package com.movix.tv.data.explore

import com.movix.tv.Fixtures
import com.movix.tv.list
import com.movix.tv.str
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import org.junit.Assert.assertEquals
import org.junit.Test

class SharedListsTest {
    private val cases = Fixtures("listes-partagees")

    @Test
    fun `code dans ce qui est tapé`() = cases.each("code") { assertEquals(it.str("code"), SharedList.codeIn(it.str("text")!!)) }

    @Test
    fun `liste lue`() = cases.each("read") { c ->
        val list = SharedList.of(c.getValue("list").jsonObject)!!
        assertEquals(c.str("items")!!.toInt(), list.items.size)
        assertEquals(c.list("titles").map { it.jsonPrimitive.content }, list.titles.map { "${it.type.path}:${it.id}" })
        assertEquals(c.str("likes")!!.toInt(), list.likes)
    }

    @Test
    fun `images écrites par un membre`() = cases.each("images") { c ->
        val item = buildJsonObject {
            put("id", JsonPrimitive(1)); put("type", JsonPrimitive("movie")); put("poster_path", c["poster"] ?: JsonNull)
        }
        val list = SharedList.of(JsonObject(mapOf("shareCode" to JsonPrimitive("abcd"), "avatar" to (c["avatar"] ?: JsonNull), "items" to JsonArray(listOf(item)))))!!
        assertEquals(c.str("keptPoster"), list.items.single().poster)
        assertEquals(c.str("keptAvatar"), list.avatar)
    }

    @Test
    fun `recherche par nom ou par membre`() {
        val all = listOf("a" to ("Soirée film" to "Camille"), "b" to ("Classiques" to "Noé"))
            .map { (code, by) -> SharedList(code, by.first, by.second, null, 0, emptyList()) }
        cases.each("search") { c -> assertEquals(c.list("codes").map { it.jsonPrimitive.content }, SharedList.matching(all, c.str("query")!!).map { it.code }) }
    }
}
