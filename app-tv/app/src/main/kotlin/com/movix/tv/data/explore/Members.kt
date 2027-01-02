package com.movix.tv.data.explore

import com.movix.tv.data.account.Account
import com.movix.tv.data.account.SessionRevokedException
import com.movix.tv.data.tmdb.MediaItem
import com.movix.tv.data.tmdb.MediaType
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.booleanOrNull
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.doubleOrNull
import kotlinx.serialization.json.jsonObject
import okhttp3.HttpUrl
import okhttp3.OkHttpClient
import okhttp3.Request
import java.io.IOException
import java.util.Calendar
import kotlin.math.ceil
import kotlin.math.roundToInt

private fun JsonObject.obj(name: String) = this[name] as? JsonObject
private fun JsonObject.objects(name: String) = (this[name] as? JsonArray).orEmpty().filterIsInstance<JsonObject>()
private fun JsonObject.text(name: String) = (this[name] as? JsonPrimitive)?.contentOrNull?.takeIf { it.isNotEmpty() }
private fun JsonObject.int(name: String) = (this[name] as? JsonPrimitive)?.takeIf { !it.isString }?.doubleOrNull?.toInt()

/** « Mon année » : le « Wrapped » du site (`wrappedRoutes.js`), sans son récit animé. */
data class YearReview(
    val minutes: Int,
    val titles: Int,
    val days: Int?,
    val streak: Int?,
    /** Part des membres qui ont moins regardé. */
    val rank: Int?,
    /** Écrit en français seulement par le serveur. */
    val persona: Persona?,
    val top: List<Top>,
    val genres: List<Genre>,
    /** Minutes de janvier à décembre. */
    val months: List<Int>,
) {
    data class Persona(val title: String, val emoji: String, val subtitle: String)
    data class Top(val item: MediaItem, val minutes: Int)
    data class Genre(val name: String, val percent: Int)

    companion object {
        private const val FIRST_YEAR = 2024
        private val STEPS = listOf(1, 2, 5, 10, 20, 50, 100, 200)

        /** En janvier, l'année qui vient de finir. */
        fun defaultYear(now: Calendar = Calendar.getInstance()): Int =
            maxOf(FIRST_YEAR, now.get(Calendar.YEAR) - if (now.get(Calendar.MONTH) == Calendar.JANUARY) 1 else 0)

        /** La plus récente d'abord. */
        fun years(now: Calendar = Calendar.getInstance()): List<Int> = (maxOf(FIRST_YEAR, now.get(Calendar.YEAR)) downTo FIRST_YEAR).toList()

        /** Heures dès une heure, minutes avant. */
        fun amount(minutes: Int): Pair<Int, String> = if (minutes < 60) minutes to "min" else (minutes / 60.0).roundToInt() to "h"

        /** Heures marquées à gauche du graphique : zéro, puis trois traits au plus. */
        fun axis(months: List<Int>): List<Int> {
            val hours = (months.maxOrNull() ?: 0) / 60.0
            val step = STEPS.firstOrNull { hours / it <= 3 } ?: 250
            return (0..maxOf(1, ceil(hours / step).toInt())).map { it * step }
        }
    }
}

/** Le bilan, ou l'avancement vers lui quand l'année n'est pas assez remplie. */
data class YearAnswer(val review: YearReview?, val percent: Int) {
    companion object {
        fun of(answer: JsonObject): YearAnswer {
            val w = answer.obj("wrapped") ?: return YearAnswer(null, answer.obj("progress")?.int("completionPercent") ?: 0)
            val s = w.getValue("stats").jsonObject
            val months = w.objects("monthlyGraph").associate { it.int("month") to it.int("minutes") }
            return YearAnswer(
                YearReview(
                    minutes = s.int("totalMinutes") ?: 0,
                    titles = s.int("uniqueTitles") ?: 0,
                    days = s.int("totalActiveDays"),
                    streak = s.int("longestStreak"),
                    rank = s.int("percentile"),
                    persona = w.obj("persona")?.let { p -> p.text("title")?.let { YearReview.Persona(it, p.text("emoji").orEmpty(), p.text("subtitle").orEmpty()) } },
                    top = w.objects("topContent").mapNotNull(::top).take(5),
                    genres = w.objects("topGenres").mapNotNull { g -> g.text("name")?.let { name -> g.int("percent")?.let { YearReview.Genre(name, it) } } }.take(5),
                    months = (1..12).map { months[it] ?: 0 },
                ),
                0,
            )
        }

        /** La TV en direct n'a pas de fiche ; un animé est une série. */
        private fun top(x: JsonObject): YearReview.Top? {
            val type = when (x.text("type")) { "movie" -> MediaType.MOVIE; "tv", "anime" -> MediaType.TV; else -> return null }
            return YearReview.Top(card(x.int("tmdbId") ?: return null, type, x.text("title") ?: return null, x.text("poster_path")), x.int("minutes") ?: return null)
        }
    }
}

/** Titre connu par son identifiant ; sa fiche donne le reste. */
internal fun card(id: Int, type: MediaType, title: String = "", poster: String? = null) =
    MediaItem(id = id, type = type, title = title, posterPath = poster, backdropPath = null, overview = "", rating = null, year = null)

/** Demande d'ajout d'un titre au catalogue (« Greenlight » du site, `wishboardRoutes.js`). */
data class TitleRequest(
    val id: Int,
    val tmdbId: Int,
    val type: MediaType,
    /** `null` : le film, ou toute la série. */
    val season: Int?,
    val status: Status,
    val votes: Int,
    val voted: Boolean,
    /** Notes publiques de l'équipe. */
    val notes: List<String>,
    val history: List<Step>,
) {
    enum class Status(val key: String) {
        PENDING("pending"), SEARCHING("searching"), ADDED("added"), REJECTED("rejected"), NOT_FOUND("not_found"), TOO_RECENT("not_found_recent");

        companion object { fun of(key: String?) = entries.firstOrNull { it.key == key } }
    }

    data class Step(val status: Status, val reason: String?, val date: String?)
    enum class Sort(val key: String) { VOTES("votes_desc"), RECENT("date_desc") }

    companion object {
        fun of(x: JsonObject): TitleRequest? = TitleRequest(
            id = x.int("id") ?: return null,
            tmdbId = x.int("tmdb_id") ?: return null,
            type = when (x.text("media_type")) { "movie" -> MediaType.MOVIE; "tv" -> MediaType.TV; else -> return null },
            // 0 : « toutes les saisons » côté site.
            season = x.int("season_number")?.takeIf { it > 0 },
            status = Status.of(x.text("status")) ?: Status.PENDING,
            votes = x.int("vote_count") ?: 0,
            voted = (x["has_voted"] as? JsonPrimitive)?.booleanOrNull == true,
            notes = x.objects("notes").mapNotNull { it.text("note") },
            history = x.objects("statusHistory").mapNotNull { h -> Status.of(h.text("status"))?.let { Step(it, h.text("reason"), h.text("changed_at")) } },
        )
    }
}

data class RequestPage(val items: List<TitleRequest>, val more: Boolean) {
    companion object {
        fun of(answer: JsonObject) = RequestPage(answer.objects("requests").mapNotNull(TitleRequest::of), (answer["has_more"] as? JsonPrimitive)?.booleanOrNull == true)
    }
}

class MembersApi(private val client: OkHttpClient, private val json: Json, private val baseUrl: HttpUrl) {
    suspend fun year(account: Account, year: Int): YearAnswer =
        YearAnswer.of(get("api/wrapped/generate/$year", mapOf("profileId" to account.profileId), account.token))

    /** Voter demande la vérification anti-robot du site, absente ici. */
    suspend fun requests(sort: TitleRequest.Sort, status: TitleRequest.Status?, profileId: String?, page: Int): RequestPage =
        RequestPage.of(get("api/wishboard", mapOf("page" to "$page", "limit" to "30", "sort" to sort.key, "status" to status?.key, "profileId" to profileId), null))

    /** Demandes du profil, ou celles pour lesquelles il a voté. */
    suspend fun ownRequests(account: Account, voted: Boolean): RequestPage =
        RequestPage.of(get("api/wishboard/user/${if (voted) "votes" else "requests"}", mapOf("profileId" to account.profileId), account.token)).copy(more = false)

    private suspend fun get(path: String, query: Map<String, String?>, token: String?): JsonObject = withContext(Dispatchers.IO) {
        val url = baseUrl.newBuilder().addPathSegments(path).apply { query.forEach { (k, v) -> if (v != null) addQueryParameter(k, v) } }.build()
        val req = Request.Builder().url(url).apply { if (token != null) header("Authorization", "Bearer $token") }.build()
        client.newCall(req).execute().use { res ->
            if (res.code == 401 && token != null) throw SessionRevokedException()
            if (!res.isSuccessful) throw IOException("$path ${res.code}")
            json.parseToJsonElement(res.body.string()).jsonObject
        }
    }
}
