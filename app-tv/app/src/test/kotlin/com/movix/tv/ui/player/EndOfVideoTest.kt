package com.movix.tv.ui.player

import kotlinx.serialization.json.Json
import kotlinx.serialization.json.boolean
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import org.junit.Assert.assertEquals
import org.junit.Test
import java.io.File

/** Règle commune aux télés : `tests/fixtures/fin-video.json`, à la racine du dépôt. */
class EndOfVideoTest {
    @Test
    fun `fin de video - cas communs`() {
        val file = generateSequence(File("").absoluteFile) { it.parentFile }.map { File(it, "tests/fixtures/fin-video.json") }.first { it.exists() }
        Json.parseToJsonElement(file.readText()).jsonArray.map { it.jsonObject }.forEach { c ->
            val end = EndOfVideo.of(c.getValue("next").jsonPrimitive.boolean, c.getValue("autoplay").jsonPrimitive.boolean)
            assertEquals(c.getValue("name").jsonPrimitive.content, c.getValue("expected").jsonPrimitive.content, end.name.lowercase())
        }
    }
}
