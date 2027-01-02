package com.movix.tv.data.explore

import com.movix.tv.Fixtures
import com.movix.tv.data.local.Library
import com.movix.tv.data.local.TvKeys
import com.movix.tv.data.tmdb.RowKind
import com.movix.tv.list
import com.movix.tv.str
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import org.junit.Assert.assertEquals
import org.junit.Test

class TasteGroupTest {
    private val cases = Fixtures("recommandations")

    @Test
    fun `groupes recommandés`() = cases.each("groups") { c ->
        val found = TasteGroup.of(c.getValue("answer").jsonObject)
        fun ids(g: TasteGroup) = g.items.map { "${it.type.path}:${it.id}" }
        for ((name, kind) in listOf("because" to RowKind.BECAUSE, "genres" to RowKind.GENRES)) {
            val expected = c.list(name).map { it.jsonObject }.map { g -> Triple(g.str("key"), g.str("title"), g.list("items").map { it.jsonPrimitive.content }) }
            assertEquals(expected, found.getValue(kind).map { Triple(it.key, it.name, ids(it)) })
        }
        assertEquals(c.list("also").map { it.jsonPrimitive.content }, found.getValue(RowKind.ALSO).flatMap(::ids))
    }

    @Test
    fun `recommandations coupées`() = cases.each("enabled") { c ->
        // La télé garde le choix de collecte sous sa propre clé.
        val values = c.getValue("values").jsonObject.entries.associate { (k, v) -> (if (k == "privacy_data_collection") TvKeys.DATA_COLLECTION else k) to v.jsonPrimitive.content }
        assertEquals(c.str("enabled") == "true", Library.recommendationsEnabled(values))
    }
}
