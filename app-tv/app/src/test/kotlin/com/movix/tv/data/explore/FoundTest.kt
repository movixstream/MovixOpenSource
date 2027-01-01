package com.movix.tv.data.explore

import com.movix.tv.Fixtures
import com.movix.tv.data.tmdb.TmdbItem
import com.movix.tv.data.tmdb.TmdbPersonHit
import com.movix.tv.list
import com.movix.tv.str
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.decodeFromJsonElement
import kotlinx.serialization.json.int
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import org.junit.Assert.assertEquals
import org.junit.Test

class FoundTest {
    private val cases = Fixtures("recherche")
    private val json = Json { ignoreUnknownKeys = true }

    @Test
    fun `personnes dont le nom contient les mots tapés`() = cases.each("people") { c ->
        val hits = json.decodeFromJsonElement<List<TmdbPersonHit>>(c.getValue("found"))
        assertEquals(c.list("ids").map { it.jsonPrimitive.int }, Found.people(c.str("query")!!, hits).map { it.id })
    }

    @Test
    fun `métier affiché`() = cases.each("job") { c ->
        val p = json.decodeFromJsonElement<TmdbPersonHit>(c.getValue("person"))
        assertEquals(c.str("job"), Found.job(p.department, p.gender)?.name?.lowercase())
    }

    @Test
    fun `sagas à lire`() = cases.each("sagaIds") { c ->
        assertEquals(c.list("ids").map { it.jsonPrimitive.int }, Found.sagaIds(json.decodeFromJsonElement<List<TmdbItem>>(c.getValue("found"))))
    }

    @Test
    fun `saga pour adultes jamais montrée`() = cases.each("sagaAdult") { c ->
        assertEquals(c.str("adult") == "true", Found.sagaAdult(c.list("films").map { TmdbItem(id = 1, adult = it.jsonObject.str("adult") == "true") }))
    }

    @Test
    fun `saga montrée à partir de deux films avec affiche`() = cases.each("sagaShown") { c ->
        assertEquals(c.str("shown") == "true", Found.sagaShown(c.list("posters").map { it.jsonPrimitive.contentOrNull }))
    }
}
