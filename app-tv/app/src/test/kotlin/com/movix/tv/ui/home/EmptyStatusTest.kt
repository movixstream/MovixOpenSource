package com.movix.tv.ui.home

import com.movix.tv.data.age.AgeLimitUnknownException
import java.io.IOException
import org.junit.Assert.assertEquals
import org.junit.Test

class EmptyStatusTest {
    private val empty = Result.success(emptyList<Any>())

    @Test
    fun `une limite impossible à lire est dite, pas une panne du catalogue`() {
        val unknown = Result.failure<List<Any>>(AgeLimitUnknownException())
        assertEquals(BrowseStatus.UnknownLimit, emptyStatus(listOf(unknown, unknown), null))
    }

    @Test
    fun `tout masqué par la limite n'est pas une panne`() {
        assertEquals(BrowseStatus.OnlyHidden, emptyStatus(listOf(empty), 12))
    }

    @Test
    fun `une rangée en panne ou aucune réponse reste une panne`() {
        assertEquals(BrowseStatus.Error, emptyStatus(listOf(empty, Result.failure<List<Any>>(IOException())), 12))
        assertEquals(BrowseStatus.Error, emptyStatus(emptyList(), 12))
        assertEquals(BrowseStatus.Error, emptyStatus(listOf(empty), 0))
    }
}
