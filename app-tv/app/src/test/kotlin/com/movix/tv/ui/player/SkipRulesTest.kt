package com.movix.tv.ui.player

import java.io.File
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.boolean
import kotlinx.serialization.json.double
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import org.junit.Assert.assertEquals
import org.junit.Test

/** Cas communs à toutes les plateformes : `tests/fixtures/passer.json`, à la racine du dépôt. */
class SkipRulesTest {
    private val root = Json.parseToJsonElement(
        generateSequence(File("").absoluteFile) { it.parentFile }.map { File(it, "tests/fixtures/passer.json") }.first { it.exists() }.readText(),
    ).jsonObject
    private fun cases(name: String) = root.getValue(name).jsonArray.map { it.jsonObject }
    private fun JsonObject.text(key: String) = getValue(key).jsonPrimitive.content
    private fun JsonObject.number(key: String) = getValue(key).jsonPrimitive.double
    private fun JsonObject.settings() = SkipSettings.of(get("settings")?.takeIf { it !is JsonNull }?.toString())

    @Test
    fun mode() {
        for (c in cases("mode")) assertEquals(c.text("name"), SkipMode.of(c.text("mode")), c.settings().mode(SegmentKind.of(c.text("kind"))!!))
    }

    @Test
    fun segments() {
        for (c in cases("segments")) {
            val expected = c.getValue("expected").jsonArray.map { e -> e.jsonArray.let { Triple(it[0].jsonPrimitive.content, it[1].jsonPrimitive.double, it[2].jsonPrimitive.double) } }
            val found = SkipRules.segments(c, c.number("duration"), c.settings())
            assertEquals(c.text("name"), expected, found.map { Triple(it.kind.name.lowercase(), it.range.first / 1000.0, (it.range.last + 1) / 1000.0) })
        }
    }

    @Test
    fun button() {
        for (c in cases("button")) {
            val s = Segment(SegmentKind.INTRO, (c.number("start") * 1000).toLong() until (c.number("end") * 1000).toLong())
            assertEquals(c.text("name"), c.getValue("shown").jsonPrimitive.boolean, c.settings().offers(s, (c.number("at") * 1000).toLong()))
        }
    }

    @Test
    fun `couleurs et marques choisies sur le site`() {
        val set = SkipSettings.of("""{"showMarkers":false,"colors":{"intro":"#0aF","outro":"rouge"}}""")
        assertEquals(0xFF00AAFF, set.color(SegmentKind.INTRO))
        assertEquals(SegmentKind.OUTRO.color, set.color(SegmentKind.OUTRO))
        assertEquals(false, set.showMarkers)
        assertEquals(true, SkipSettings.of(null).showMarkers)
    }
}
