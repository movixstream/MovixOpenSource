package com.movix.tv.ui.player

import kotlinx.serialization.json.Json
import kotlinx.serialization.json.int
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import org.junit.Assert.assertEquals
import org.junit.Test
import java.io.File

class SeekRuleTest {
    @Test
    fun `sauts - cas communs`() {
        Json.parseToJsonElement(File("../../tests/fixtures/sauts.json").readText()).jsonArray.map { it.jsonObject }.forEach { c ->
            assertEquals(c.getValue("name").jsonPrimitive.content, c.getValue("seconds").jsonPrimitive.int * 1_000L, SeekRule.stepMs(c.getValue("press").jsonPrimitive.int))
        }
    }

    @Test
    fun `une pause entre deux appuis revient a 10 s`() {
        val rule = SeekRule()
        repeat(9) { rule.press(1_000L + it * 100) }
        assertEquals(30_000L, rule.press(2_000))
        assertEquals(10_000L, rule.press(2_450))
    }
}
