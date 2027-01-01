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

/** Règles communes à toutes les plateformes : `saisons.json` et `episodes-sortis.json`, dans `tests/fixtures/`, à la racine du dépôt. */
class SeasonsTest {
    private fun cases(file: String, check: (name: String, case: JsonObject, show: TmdbDetails, today: String) -> Unit) {
        val found = generateSequence(File("").absoluteFile) { it.parentFile }.map { File(it, "tests/fixtures/$file") }.first { it.exists() }
        Json.parseToJsonElement(found.readText()).jsonArray.map { it.jsonObject }.forEach { c ->
            val show = Json.decodeFromJsonElement<TmdbDetails>(
                JsonObject(c.getValue("show").jsonObject + mapOf("id" to JsonPrimitive(1), "seasons" to c.getValue("seasons"))),
            )
            check(c.getValue("name").jsonPrimitive.content, c, show, c.getValue("today").jsonPrimitive.content)
        }
    }

    @Test
    fun `saisons - cas communs`() = cases("saisons.json") { name, c, show, today ->
        fun numbers(key: String) = c.getValue(key).jsonArray.map { it.jsonPrimitive.int }
        val shown = Seasons.shown(show)
        assertEquals(name, numbers("tabs"), shown.map { it.seasonNumber })
        assertEquals(name, numbers("counted"), shown.filter { Seasons.started(it, show, today) }.map { it.seasonNumber })
    }

    @Test
    fun `épisodes sortis - cas communs`() = cases("episodes-sortis.json") { name, c, show, today ->
        assertEquals(name, c.getValue("aired").jsonPrimitive.int, Seasons.airedEpisodes(show, today))
    }
}
