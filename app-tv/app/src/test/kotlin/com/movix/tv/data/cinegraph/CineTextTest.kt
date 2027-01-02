package com.movix.tv.data.cinegraph

import com.movix.tv.R
import com.movix.tv.data.tmdb.TmdbNamed
import java.io.File
import java.util.Locale
import javax.xml.parsers.DocumentBuilderFactory
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class CineTextTest {
    /** Textes français de l'appli, par identifiant de ressource. */
    private val texts: Map<Int, String> = listOf("cinegraph", "catalog").flatMap { file ->
        val all = DocumentBuilderFactory.newInstance().newDocumentBuilder().parse(File("src/main/res/values/strings_$file.xml")).getElementsByTagName("string")
        (0 until all.length).map { n ->
            val e = all.item(n)
            R.string::class.java.getField(e.attributes.getNamedItem("name").nodeValue).getInt(null) to e.textContent.replace("\\'", "'")
        }
    }.toMap()

    private fun work(id: Int, title: String) = CineEntity(CineKind.MOVIE, id, title)
    private fun person(id: Int, name: String) = CineEntity(CineKind.PERSON, id, name)
    private fun text(root: CineEntity, directs: Boolean = false) =
        CineText(CineMap(root, emptyList(), directs, emptyList(), emptyMap())) { id, values -> String.format(Locale.FRANCE, texts.getValue(id), *values) }
    private fun item(zone: CineZoneKind, vararg reasons: CineReason) = CineItem(work(2, "Deux"), zone, reasons.toList())

    @Test
    fun `raison courte et phrases d'une œuvre`() {
        val t = text(work(1, "Un"))
        val cast = item(CineZoneKind.CAST, CineReason.SharedCast(listOf("A", "B", "C", "D", "E").mapIndexed { n, name -> person(n, name) }), CineReason.Themes(listOf("robot"), listOf(TmdbNamed(18, "Drame"))))
        assertEquals("avec A +4", t.chip(cast))
        assertEquals(listOf("Casting en commun avec « Un » : A, B, C, D et 1 autre", "Thèmes en commun : robot", "Genres en commun : Drame"), t.why(cast))
        assertEquals("A, B, C, D", t.link(cast))
        assertEquals("Joue Zoé dans « Un »", t.why(item(CineZoneKind.TEAM, CineReason.Plays("Zoé"))).single())
        assertEquals("à l'affiche", t.chip(item(CineZoneKind.TEAM, CineReason.Plays(null))))
        assertEquals("Volet 2 sur 3 de la saga Trio", t.why(item(CineZoneKind.SAGA, CineReason.Saga("Trio", 2, 3))).single())
        assertEquals("Même créateur que « Un » : A et B", t.why(item(CineZoneKind.DIRECTOR, CineReason.SameDirector(listOf(person(1, "A"), person(2, "B")), CineJob.CREATOR))).single())
    }

    @Test
    fun `les genres portent le nom de l'appli, pas celui de TMDB`() {
        val genres = listOf(TmdbNamed(80, "Crime"), TmdbNamed(878, "Science-Fiction"), TmdbNamed(1, "Inédit"))
        val t = CineText(CineMap(work(1, "Un"), genres, false, emptyList(), emptyMap())) { id, values -> String.format(Locale.FRANCE, texts.getValue(id), *values) }
        val mood = item(CineZoneKind.MOOD, CineReason.Themes(emptyList(), genres))
        assertEquals(listOf("Policier", "Science-fiction", "Inédit"), t.genres)
        assertEquals("Policier, Science-fiction", t.chip(mood))
        assertEquals("Policier", t.link(mood))
        assertEquals("Genres en commun : Policier, Science-fiction, Inédit", t.why(mood).single())
    }

    @Test
    fun `raison courte et phrases d'un artiste`() {
        val both = CineReason.Together(listOf(work(1, "Un"), work(2, "Deux")))
        val actor = text(person(9, "Zoé"))
        assertEquals("2 titres ensemble", actor.chip(item(CineZoneKind.PARTNERS, both)))
        assertEquals("A joué avec Zoé dans 2 titres : Un, Deux", actor.why(item(CineZoneKind.PARTNERS, both)).single())
        assertEquals("A dirigé Zoé dans 2 titres : Un, Deux", actor.why(item(CineZoneKind.DIRECTORS, both)).single())
        assertEquals("Joue dans 2 titres de Zoé : Un, Deux", text(person(9, "Zoé"), directs = true).why(item(CineZoneKind.PARTNERS, both)).single())
        assertEquals("Zoé y joue Max", actor.why(item(CineZoneKind.ROLES, CineReason.Plays("Max"))).single())
    }

    @Test
    fun `chaque zone a un titre et une description`() = CineZoneKind.entries.forEach { kind ->
        val t = text(work(1, "Un"))
        val zone = CineZone(kind, emptyList(), listOf(person(1, "A")))
        listOf(t.title(zone), t.about(zone)).forEach { assertTrue(it.isNotBlank()); assertFalse(it, '%' in it) }
    }
}
