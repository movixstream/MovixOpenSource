package com.movix.tv.data.local

import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import org.junit.Assert.assertEquals
import org.junit.Test
import java.io.File

/** Cas communs à toutes les plateformes : `tests/fixtures/reglages.json`, à la racine du dépôt. */
class FollowedSettingsTest {
    private val cases = Json.parseToJsonElement(
        generateSequence(File("").absoluteFile) { it.parentFile }.map { File(it, "tests/fixtures/reglages.json") }.first { it.exists() }.readText(),
    ).jsonObject

    private fun each(kind: String, check: (String, JsonObject) -> Unit) =
        cases.getValue(kind).jsonArray.forEach { check(it.jsonObject.getValue("name").jsonPrimitive.content, it.jsonObject) }

    /** Textes simples tels quels, objets en JSON : comme le site les range. */
    private fun raw(c: JsonObject) = c.getValue("account").jsonObject.mapValues { (_, v) -> (v as? JsonPrimitive)?.content ?: v.toString() }
    private fun settings(e: JsonElement) = Json.decodeFromJsonElement(FollowedSettings.serializer(), e)

    /** Nombres comparés par valeur : « 0.7 » et « 0.70 » sont le même réglage. */
    private fun plain(e: JsonElement): Any? = when (e) {
        is JsonObject -> e.mapValues { plain(it.value) }
        is JsonPrimitive -> if (e.isString) e.content else e.content.toDoubleOrNull() ?: e.content
        else -> e.jsonArray.map(::plain)
    }
    private fun check(name: String, expected: JsonObject, got: Map<String, String>) =
        assertEquals(name, plain(expected.getValue("after")), got.mapValues { (_, v) -> if (v.startsWith("{")) plain(Json.parseToJsonElement(v)) else v })

    @Test
    fun `réglages lus du compte`() = each("read") { name, c -> assertEquals(name, settings(c.getValue("tv")), FollowedSettings.read(raw(c))) }

    @Test
    fun `réglages écrits sur le compte`() = each("write") { name, c -> check(name, c, FollowedSettings.write(raw(c), settings(c.getValue("change")))) }

    @Test
    fun `première synchronisation`() = each("first") { name, c ->
        check(name, c, FollowedSettings.first(raw(c), settings(c.getValue("tv")), c.getValue("pending").jsonArray.map { it.jsonPrimitive.content }.toSet()))
    }

    @Test
    fun `couleur du site absente de la télé`() {
        assertEquals(0xFFFCD34D, SubtitleStyle.argb("#fcd34d"))
        assertEquals("#ffe066", SubtitleStyle.hex("yellow"))
        assertEquals(0xFFFFFFFF, SubtitleStyle.argb("rose"))
    }
}
