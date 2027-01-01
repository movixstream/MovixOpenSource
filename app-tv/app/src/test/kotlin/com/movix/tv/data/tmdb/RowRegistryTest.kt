package com.movix.tv.data.tmdb

import java.time.LocalDate
import java.time.ZoneOffset
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class RowRegistryTest {

    private val pages: Map<String, List<RowSpec>> = mapOf(
        "home" to RowRegistry.home,
        "movies" to RowRegistry.movies,
        "series" to RowRegistry.series,
        "anime" to RowRegistry.anime,
    )

    private val isoDate = Regex("""\d{4}-\d{2}-\d{2}""")

    @Test
    fun pagesNonVidesEtSansDoublon() {
        pages.forEach { (page, rows) ->
            assertTrue("Page $page vide", rows.isNotEmpty())
            val ids = rows.map { it.id }
            assertEquals("Doublon dans la page $page : $ids", ids.size, ids.toSet().size)
            ids.forEach { assertNotNull("Rangée $it absente du registre", RowRegistry.find(it)) }
        }
        assertEquals(17, RowRegistry.home.size)
        assertEquals(20, RowRegistry.movies.size)
        assertEquals(20, RowRegistry.series.size)
        assertEquals(20, RowRegistry.anime.size)
    }

    @Test
    fun titresTraduits() {
        RowRegistry.all.values.forEach { assertTrue("Pas de titre anglais pour ${it.id}", it.titleEn.isNotBlank()) }
        val spec = RowRegistry.find("films-recents")!!
        assertEquals("New movies", spec.titleIn("en"))
        assertEquals("Films récents", spec.titleIn("fr"))
        // Même repli que les textes de l'appli : français pour toute autre langue.
        assertEquals("Films récents", spec.titleIn("de"))
    }

    @Test
    fun cheminsCommencentParUneBarre() {
        RowRegistry.all.values.filter { it.kind == null }.forEach { spec ->
            assertTrue("Chemin invalide pour ${spec.id} : ${spec.path}", spec.path.startsWith("/"))
        }
    }

    @Test
    fun datesRecentesIsoEtRelativesAuJour() {
        // Identifiant -> clé de date minimale -> nombre de jours avant aujourd'hui.
        val recentes = mapOf(
            "films-recents" to ("primary_release_date.gte" to 120L),
            "series-recentes" to ("first_air_date.gte" to 180L),
            "animes-en-cours" to ("air_date.gte" to 30L),
            "animes-nouveaux" to ("first_air_date.gte" to 365L),
            "animes-films-recents" to ("primary_release_date.gte" to 730L),
        )
        recentes.forEach { (id, attendu) ->
            val spec = RowRegistry.find(id)
            assertNotNull(id, spec)
            val avant = LocalDate.now(ZoneOffset.UTC)
            val params = spec!!.params()
            val apres = LocalDate.now(ZoneOffset.UTC)

            val dates = params.filterKeys { it.endsWith("date.gte") || it.endsWith("date.lte") }
            assertFalse("Aucune date pour $id", dates.isEmpty())
            dates.forEach { (cle, valeur) ->
                assertTrue("$id.$cle : « $valeur » n'est pas au format yyyy-MM-dd", isoDate.matches(valeur))
            }

            // Tolère un passage de minuit entre les deux lectures de l'horloge.
            val (cle, jours) = attendu
            val possibles = setOf(avant.minusDays(jours).toString(), apres.minusDays(jours).toString())
            assertTrue("$id.$cle = ${params[cle]}, attendu $possibles", params[cle] in possibles)
            params.keys.filter { it.endsWith("date.lte") }.forEach { lte ->
                assertTrue(params[lte] in setOf(avant.toString(), apres.toString()))
            }
        }
    }

    @Test
    fun parametresRecalculesAChaqueAppel() {
        val spec = RowRegistry.find("films-recents")!!
        val premier = spec.params()
        val second = spec.params()
        // Deux maps distinctes : la fonction est rejouée, pas une valeur figée à l'init.
        assertFalse(premier === second)
    }

    @Test
    fun classementsNonDedoublonnesEtTronquesADix() {
        listOf("films-top10", "series-top10", "animes-top10").forEach { id ->
            val spec = RowRegistry.find(id)!!
            assertEquals(RowLayout.RANK, spec.layout)
            assertEquals(10, spec.limit)
            assertFalse(spec.dedupe)
        }
    }

    @Test
    fun chargementParEtapes() {
        pages.values.forEach { rows ->
            val waves = RowRegistry.waves(rows)
            assertEquals("Toutes les rangées, dans l'ordre d'affichage", rows, waves.flatten())
            assertEquals(RowRegistry.FIRST_WAVE, waves.first().size)
        }
        assertEquals(emptyList<List<RowSpec>>(), RowRegistry.waves(emptyList()))
    }

    @Test
    fun rangeesDeSaison() {
        fun seasonal(month: Int) = RowRegistry.inSeason(RowRegistry.home, month).filter { it.month != null }.map { it.id }
        assertEquals(listOf("noel"), seasonal(12))
        assertEquals(listOf("halloween"), seasonal(10))
        assertEquals(emptyList<String>(), seasonal(6))
        assertEquals("17 avec « Reprendre »", 16, RowRegistry.inSeason(RowRegistry.home, 12).size)
    }

    @Test
    fun accueilRegle() {
        assertEquals("Rien de réglé : tout s'affiche", RowRegistry.home, RowRegistry.homeRows(emptyList(), emptySet()))
        val chosen = RowRegistry.homeRows(listOf("films", "ghibli", "inconnu", "films"), setOf("tendances")).map { it.id }
        assertEquals("L'ordre choisi passe devant", listOf("films", "ghibli"), chosen.take(2))
        assertFalse("tendances" in chosen)
        assertEquals("Une rangée qu'on n'a pas réglée vient ensuite", "plateformes", chosen[2])
        assertEquals("Tout caché : disposition d'office", RowRegistry.home, RowRegistry.homeRows(emptyList(), RowRegistry.home.map { it.id }.toSet()))
    }

    @Test
    fun titreDUnGroupe() {
        val group = RowRegistry.find("parce-que")!!.group("movie-1", "Dune")
        assertEquals("Parce que tu as regardé Dune", group.titleIn("fr"))
        assertEquals("Because you watched Dune", group.titleIn("en"))
        assertEquals("parce-que:movie-1", group.id)
    }

    @Test
    fun rangeeInconnueRenvoieNull() {
        assertNull(RowRegistry.find("inconnu"))
    }
}
