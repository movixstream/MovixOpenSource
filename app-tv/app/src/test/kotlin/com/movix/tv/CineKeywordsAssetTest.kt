package com.movix.tv

import com.movix.tv.data.cinegraph.CineKeywords
import java.io.File
import kotlinx.serialization.json.Json
import org.junit.Assert.assertEquals
import org.junit.Test

/** Lus comme le fait `AppContainer`, depuis un autre paquet que le leur. */
class CineKeywordsAssetTest {
    @Test
    fun `les mots-clés embarqués se lisent`() {
        val words = Json.decodeFromString<CineKeywords>(File("src/main/assets/cinegraph/keywords.json").readText())
        assertEquals("années 1980", words.label("1980s", "fr-FR"))
    }
}
