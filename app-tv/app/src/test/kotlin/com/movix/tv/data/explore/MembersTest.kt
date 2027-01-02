package com.movix.tv.data.explore

import com.movix.tv.Fixtures
import com.movix.tv.list
import com.movix.tv.str
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.int
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import org.junit.Assert.assertEquals
import org.junit.Test
import java.text.SimpleDateFormat
import java.util.Calendar
import java.util.Locale

/** Règles communes à toutes les plateformes : `tests/fixtures/annee-demandes.json`. */
class MembersTest {
    private val cases = Fixtures("annee-demandes")
    private fun JsonObject.int(name: String) = str(name)?.toInt()
    private fun JsonObject.ints(name: String) = list(name).map { it.jsonPrimitive.int }

    @Test
    fun `année proposée d'office`() = cases.each("defaultYear") { c ->
        val now = Calendar.getInstance().apply { time = SimpleDateFormat("yyyy-MM-dd'T'HH:mm:ss", Locale.ROOT).parse(c.str("now")!!)!! }
        assertEquals(c.int("year"), YearReview.defaultYear(now))
    }

    @Test
    fun `durées et graduations`() {
        cases.each("amount") { c -> assertEquals(c.list("parts").map { it.jsonPrimitive.content }, YearReview.amount(c.int("minutes")!!).map { (n, unit) -> "$n $unit" }) }
        cases.each("axis") { c -> assertEquals(c.ints("ticks"), YearReview.axis(c.ints("minutes"))) }
    }

    @Test
    fun `note Movix, cinquante votes d'un même côté`() {
        assertEquals(null, votesRating(49, 49))
        assertEquals(8.3, votesRating(50, 10)!!, 0.0)
    }

    @Test
    fun `vote d'un titre`() = Fixtures("votes").each("tap") { c ->
        val vote = Vote.of(c.str("vote"))!!
        assertEquals(Votes.of(c.getValue("to").jsonObject), Votes.of(c.getValue("from").jsonObject).tap(vote))
    }

    @Test
    fun `rang en top`() = cases.each("topPercent") { c -> assertEquals(c.str("top")?.toInt(), YearReview.topPercent(c.str("percentile")?.toInt())) }

    @Test
    fun bilan() = cases.each("review") { c ->
        val got = YearAnswer.of(c.getValue("answer").jsonObject)
        assertEquals(c.int("percent"), got.percent)
        assertEquals(c.list("needs").map { it.jsonObject }.map { Need(it.int("have")!!, it.int("want")!!) }, got.needs)
        val want = c["review"].takeIf { it !is JsonNull }?.jsonObject
        assertEquals(want == null, got.review == null)
        val r = got.review ?: return@each
        assertEquals(listOf("minutes", "titles", "days", "streak", "rank").map { want!!.int(it) }, listOf(r.minutes, r.titles, r.days, r.streak, r.rank))
        assertEquals(want!!["persona"].takeIf { it !is JsonNull }?.jsonObject?.let { YearReview.Persona(it.str("id")!!, it.str("title")!!, it.str("emoji")!!, it.str("subtitle")!!) }, r.persona)
        assertEquals(want.list("top").map { it.jsonObject }.map { listOf(it.str("id"), it.str("type"), it.str("title"), it.str("poster"), it.str("minutes")) }, r.top.map { listOf("${it.item.id}", it.item.type.path, it.item.title, it.item.posterPath, "${it.minutes}") })
        assertEquals(want.list("genres").map { it.jsonObject }.map { YearReview.Genre(it.int("id")!!, it.str("name")!!, it.int("percent")!!) }, r.genres)
        assertEquals(want.ints("months"), r.months)
    }

    @Test
    fun `raison du refus`() = cases.each("refusal") { c ->
        val got = RequestPage.of(JsonObject(mapOf("requests" to JsonArray(listOf(c.getValue("request")))))).items.single()
        assertEquals(c.str("reason"), got.refusal)
    }

    @Test
    fun demandes() = cases.each("requests") { c ->
        val got = RequestPage.of(c.getValue("answer").jsonObject)
        assertEquals(c.str("more"), "${got.more}")
        val want = c.list("items").map { it.jsonObject }
        assertEquals(want.map { listOf(it.str("id"), it.str("tmdbId"), it.str("type"), it.str("season"), it.str("status"), it.str("votes"), it.str("voted")) }, got.items.map { listOf("${it.id}", "${it.tmdbId}", it.type.path, it.season?.toString(), it.status.key, "${it.votes}", "${it.voted}") })
        assertEquals(want.map { r -> r.list("notes").map { it.jsonPrimitive.content } }, got.items.map { it.notes })
        assertEquals(want.map { r -> r.list("history").map { it.jsonObject }.map { listOf(it.str("status"), it.str("reason"), it.str("date")) } }, got.items.map { r -> r.history.map { listOf(it.status.key, it.reason, it.date) } })
    }
}
