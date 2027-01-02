package com.movix.tv.ui.components

import com.movix.tv.data.tmdb.MediaType
import org.junit.Assert.assertEquals
import org.junit.Test

class TitleFactsTest {
    @Test
    fun `trois genres d'un film, deux d'une série`() {
        val names = listOf("Science-Fiction", "Aventure", "Drame", "Crime")
        assertEquals("Science-Fiction, Aventure, Drame", genresText(MediaType.MOVIE, names))
        assertEquals("Science-Fiction, Aventure", genresText(MediaType.TV, names))
        assertEquals("", genresText(MediaType.TV, emptyList()))
    }
}
