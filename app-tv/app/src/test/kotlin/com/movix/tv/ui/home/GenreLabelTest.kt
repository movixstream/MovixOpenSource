package com.movix.tv.ui.home

import com.movix.tv.Fixtures
import com.movix.tv.R
import com.movix.tv.str
import org.junit.Assert.assertEquals
import org.junit.Test
import java.io.File

class GenreLabelTest {
    private fun texts(folder: String) = Regex("""<string name="(genre_\d+)">(.*?)</string>""")
        .findAll(File("src/main/res/$folder/strings_catalog.xml").readText())
        .associate { it.groupValues[1] to it.groupValues[2].replace("&amp;", "&") }

    /** LG lit les mêmes fichiers de textes. */
    @Test
    fun `chaque genre a le nom commun à toutes les plateformes`() {
        val fr = texts("values")
        val en = texts("values-en")
        Fixtures("genres").each("genres") { c ->
            val key = "genre_${c.str("id")}"
            assertEquals(R.string::class.java.getField(key).getInt(null), genreLabel(c.str("id")!!.toInt()))
            assertEquals(c.str("fr"), fr[key])
            assertEquals(c.str("en"), en[key])
        }
    }
}
