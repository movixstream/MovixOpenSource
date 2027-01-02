package com.movix.tv.data.tmdb

import kotlinx.serialization.json.Json
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import org.junit.Assert.assertEquals
import org.junit.Test
import java.io.File
import java.time.LocalDate
import java.util.Locale

/** Règle commune à toutes les plateformes : `tests/fixtures/episodes-a-venir.json`, à la racine du dépôt. */
class EpisodeDatesTest {
    @Test
    fun `episodes a venir - cas communs`() {
        val file = generateSequence(File("").absoluteFile) { it.parentFile }.map { File(it, "tests/fixtures/episodes-a-venir.json") }.first { it.exists() }
        Json.parseToJsonElement(file.readText()).jsonArray.map { it.jsonObject }.forEach { c ->
            fun text(key: String) = c.getValue(key).jsonPrimitive.contentOrNull
            val day = EpisodeDates.upcoming(text("airDate"), LocalDate.parse(text("today")))
            assertEquals(text("name"), text("fr"), day?.let { EpisodeDates.format(it, Locale.FRANCE) })
            assertEquals(text("name"), text("en"), day?.let { EpisodeDates.format(it, Locale.US) })
        }
    }
}
