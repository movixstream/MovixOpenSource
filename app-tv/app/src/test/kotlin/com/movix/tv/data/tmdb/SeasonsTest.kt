package com.movix.tv.data.tmdb

import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.decodeFromJsonElement
import kotlinx.serialization.json.int
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import org.junit.Assert.assertEquals
import org.junit.Test
import java.io.File

/** Règle commune à toutes les plateformes : `tests/fixtures/saisons.json`, à la racine du dépôt. */
class SeasonsTest {
    @Test
    fun `saisons - cas communs`() {
        val file = generateSequence(File("").absoluteFile) { it.parentFile }.map { File(it, "tests/fixtures/saisons.json") }.first { it.exists() }
        Json.parseToJsonElement(file.readText()).jsonArray.map { it.jsonObject }.forEach { c ->
            val name = c.getValue("name").jsonPrimitive.content
            val today = c.getValue("today").jsonPrimitive.content
            fun numbers(key: String) = c.getValue(key).jsonArray.map { it.jsonPrimitive.int }
            val show = Json.decodeFromJsonElement<TmdbDetails>(
                JsonObject(c.getValue("show").jsonObject + mapOf("id" to JsonPrimitive(1), "seasons" to c.getValue("seasons"))),
            )
            val shown = Seasons.shown(show)
            assertEquals(name, numbers("tabs"), shown.map { it.seasonNumber })
            assertEquals(name, numbers("counted"), shown.filter { Seasons.started(it, show, today) }.map { it.seasonNumber })
        }
    }
}
