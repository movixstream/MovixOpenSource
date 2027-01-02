package com.movix.tv.data.explore

import com.movix.tv.data.tmdb.MediaType
import com.movix.tv.data.tmdb.TmdbReleaseCountry
import com.movix.tv.data.tmdb.TmdbReleaseDate
import com.movix.tv.list
import com.movix.tv.raw
import com.movix.tv.str
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import org.junit.Assert.assertEquals
import org.junit.Assert.assertSame
import org.junit.Test
import java.io.File
import java.time.Instant
import java.time.ZoneOffset

/** Règles communes à toutes les plateformes : `tests/fixtures/alertes-films.json`. */
class ReleaseAlertsTest {
    private val root = Json.parseToJsonElement(File("../../tests/fixtures/alertes-films.json").readText()).jsonObject
    private val series = Json.parseToJsonElement(File("../../tests/fixtures/alertes-series.json").readText()).jsonObject
    private fun cases(rule: String) = listOfNotNull(root[rule], series[rule]).flatMap { it.jsonArray }.map { it.jsonObject }
    private val now = Instant.parse("2027-01-10T12:00:00Z")

    @Test
    fun `sorties proposées`() = cases("choix").forEach { c ->
        val days = mapOf(MovieRelease.HOME to c.str("home"), MovieRelease.CINEMA to c.str("cinema"))
        assertEquals(c.str("nom"), c.list("releases").map { it.jsonPrimitive.content }, ReleaseAlerts.awaited(days, c.str("today")!!).map { it.path })
    }

    @Test
    fun `l'alerte suit la date du serveur`() = cases("dates").forEach { c ->
        val got = ReleaseAlerts.withDate(c.getValue("alert").jsonObject, c.getValue("server").jsonObject)
        val want = c.getValue("after").jsonObject
        (want.keys + "lastNotified").forEach { assertEquals("${c.str("nom")} : $it", want.str(it), got.str(it)) }
    }

    @Test
    fun `aucune date changée, rien à écrire`() {
        val raw = """{"movie_1":{"movieId":1,"release":"home","airDate":"2027-05-01"}}"""
        assertSame(raw, ReleaseAlerts.withDates(raw, Json.parseToJsonElement("""{"movie:1":{"home":"2027-05-01"}}""").jsonObject))
    }

    @Test
    fun rappels() = cases("rappels").forEach { c ->
        val (due, kept) = Explore.dueAlerts(c.raw("alerts"), Instant.parse(c.str("now")), ZoneOffset.UTC, fresh = c.str("fresh") == "true", episodes = c.getValue("alerts").jsonObject.keys)
        assertEquals(c.str("nom"), c.list("due").map { it.jsonPrimitive.content }, due.map { it.id })
        assertEquals(c.str("nom"), c.list("kept").map { it.jsonPrimitive.content }, Json.parseToJsonElement(kept).jsonObject.keys.toList())
    }

    @Test
    fun `alerte d'un film au format du site, posée puis retirée`() {
        val raw = ReleaseAlerts.add(null, 1, "Film", MovieRelease.HOME, null, 7, now)
        assertEquals(
            Json.parseToJsonElement("""{"movie_1":{"id":"movie_1","movieId":1,"title":"Film","release":"home","airDate":null,"notifyBeforeDays":7,"createdAt":"2027-01-10T12:00:00.000Z","dismissed":false}}"""),
            Json.parseToJsonElement(raw),
        )
        assertEquals(true, ReleaseAlerts.has(raw, 1))
        assertEquals("{}", ReleaseAlerts.remove(raw, 1))
    }

    @Test
    fun `alerte d'une série au format du site, dans le calendrier avec son prochain épisode`() {
        val waiting = ReleaseAlerts.addShow(null, 7, "Série", null, 1, now)
        assertEquals(
            Json.parseToJsonElement("""{"show_7":{"id":"show_7","showId":"7","showName":"Série","season":null,"episode":null,"airDate":null,"notifyBeforeDays":1,"createdAt":"2027-01-10T12:00:00.000Z","dismissed":false}}"""),
            Json.parseToJsonElement(waiting),
        )
        assertEquals(emptyList<CalendarEvent>(), Explore.alertEvents(mapOf(ReleaseAlerts.SHOWS to waiting)))
        val dated = ReleaseAlerts.addShow(waiting, 7, "Série", NextEpisode(2, 1, "2027-02-01"), 1, now)
        assertEquals(listOf(CalendarEvent("2027-02-01", MediaType.TV, 7, CalendarEvent.Kind.EPISODE, true, 2, 1)), Explore.alertEvents(mapOf(ReleaseAlerts.SHOWS to dated)))
        assertEquals(true, ReleaseAlerts.hasShow(dated, 7))
        assertEquals("{}", ReleaseAlerts.removeShow(dated, 7))
    }

    @Test
    fun `jours de sortie, tous pays`() {
        fun country(vararg r: Pair<Int, String>) = TmdbReleaseCountry("FR", r.map { (type, day) -> TmdbReleaseDate("", type, "${day}T00:00:00.000Z") })
        fun days(vararg c: TmdbReleaseCountry, primary: String? = null) = ReleaseAlerts.days(c.toList(), primary).let { it[MovieRelease.CINEMA] to it[MovieRelease.HOME] }
        assertEquals("2027-03-01" to "2027-06-01", days(country(3 to "2027-03-05", 5 to "2027-08-01"), country(3 to "2027-03-01", 4 to "2027-06-01")))
        assertEquals("film de plateforme", null to "2027-03-05", days(country(4 to "2027-03-05"), primary = "2027-03-05"))
        assertEquals("date principale seule", "2027-02-01" to null, days(primary = "2027-02-01"))
        assertEquals(null to null, days(primary = ""))
    }

    @Test
    fun `l'alerte d'un film est dans le calendrier, sans date elle attend`() {
        val values = mapOf(ReleaseAlerts.MOVIES to ReleaseAlerts.add(ReleaseAlerts.add(null, 1, "A", MovieRelease.CINEMA, "2027-02-01", 1, now), 2, "B", MovieRelease.HOME, null, 1, now))
        assertEquals(listOf(CalendarEvent("2027-02-01", MediaType.MOVIE, 1, CalendarEvent.Kind.CINEMA, true)), Explore.alertEvents(values))
    }
}
