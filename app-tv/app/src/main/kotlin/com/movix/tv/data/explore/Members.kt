package com.movix.tv.data.explore

import com.movix.tv.data.account.Account
import com.movix.tv.data.account.SessionRevokedException
import com.movix.tv.data.tmdb.MediaItem
import com.movix.tv.data.tmdb.MediaType
import com.movix.tv.data.tmdb.RowKind
import com.movix.tv.data.tmdb.TmdbItem
import com.movix.tv.data.tmdb.toMediaItem
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.booleanOrNull
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.doubleOrNull
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.put
import okhttp3.HttpUrl
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import java.io.IOException
import java.text.Normalizer
import java.util.Calendar
import java.util.Locale
import kotlin.math.ceil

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
    /** Le serveur l'écrit en français ; `id` donne son nom traduit. */
    val persona: Persona?,
    val top: List<Top>,
    val genres: List<Genre>,
    /** Minutes de janvier à décembre. */
    val months: List<Int>,
) {
    data class Persona(val id: String, val title: String, val emoji: String, val subtitle: String)
    data class Top(val item: MediaItem, val minutes: Int)
    /** [id] : genre TMDB, 0 si le nom reçu n'est pas connu. */
    data class Genre(val id: Int, val name: String, val percent: Int)

    companion object {
        /** « Top 18 % » quand 82 % des membres ont moins regardé ; rien hors de la meilleure moitié. */
        fun topPercent(rank: Int?): Int? = rank?.let { maxOf(1, 100 - it) }?.takeIf { it <= 50 }

        private const val FIRST_YEAR = 2024
        private val STEPS = listOf(1, 2, 5, 10, 20, 50, 100, 200)

        /** En janvier, l'année qui vient de finir. */
        fun defaultYear(now: Calendar = Calendar.getInstance()): Int =
            maxOf(FIRST_YEAR, now.get(Calendar.YEAR) - if (now.get(Calendar.MONTH) == Calendar.JANUARY) 1 else 0)

        /** La plus récente d'abord. */
        fun years(now: Calendar = Calendar.getInstance()): List<Int> = (maxOf(FIRST_YEAR, now.get(Calendar.YEAR)) downTo FIRST_YEAR).toList()

        /** « 12 h 30 min », comme le site : nombres à écrire dans la langue de l'appli. */
        fun amount(minutes: Int): List<Pair<Int, String>> =
            if (minutes < 60) listOf(minutes to "min") else listOf(minutes / 60 to "h", minutes % 60 to "min").filter { it.first > 0 }

        /** Heures marquées à gauche du graphique : zéro, puis trois traits au plus. */
        fun axis(months: List<Int>): List<Int> {
            val hours = (months.maxOrNull() ?: 0) / 60.0
            val step = STEPS.firstOrNull { hours / it <= 3 } ?: 250
            return (0..maxOf(1, ceil(hours / step).toInt())).map { it * step }
        }
    }
}

/** Mêmes noms que le site (`wrappedStory.ts`) : le serveur ne donne que le nom, en français ou en anglais. */
private val GENRE_NAMES: Map<String, Int> = listOf(
    12 to "aventure adventure",
    14 to "fantastique fantasy",
    16 to "animation",
    18 to "drame drama",
    27 to "horreur horror",
    28 to "action",
    35 to "comedie comedy",
    36 to "histoire history",
    37 to "western",
    53 to "thriller",
    80 to "crime policier",
    99 to "documentaire documentary",
    878 to "sciencefiction",
    9648 to "mystere mystery",
    10402 to "musique music",
    10749 to "romance",
    10751 to "familial famille family",
    10752 to "guerre war",
    10759 to "actionadventure actionaventure actionetaventure",
    10762 to "kids jeunesse enfants",
    10763 to "news actualites",
    10764 to "reality telerealite",
    10765 to "scififantasy sciencefictionfantastique sfetfantastique",
    10766 to "soap feuilleton",
    10767 to "talk talkshow",
    10768 to "guerreetpolitique warpolitics guerrepolitique",
    10770 to "telefilm tvmovie",
).flatMap { (id, names) -> names.split(" ").map { it to id } }.toMap()

internal fun genreId(name: String): Int =
    GENRE_NAMES[Normalizer.normalize(name, Normalizer.Form.NFD).lowercase(Locale.ROOT).filter { it in 'a'..'z' }] ?: 0

/** Ce qui est fait, et le minimum pour avoir un bilan. */
data class Need(val have: Int, val want: Int)

/** Le bilan, ou l'avancement vers lui quand l'année n'est pas assez remplie ; [needs] : temps, titres, séances, jours. */
data class YearAnswer(val review: YearReview?, val percent: Int, val needs: List<Need> = emptyList()) {
    companion object {
        private val NEEDS = listOf("minutes", "uniqueTitles", "sessions", "activeDays")

        private fun needs(progress: JsonObject?): List<Need> {
            val have = progress?.obj("current") ?: return emptyList()
            val want = progress.obj("requirements") ?: return emptyList()
            return NEEDS.map { Need(have.int(it) ?: 0, want.int(it) ?: 0) }
        }

        fun of(answer: JsonObject): YearAnswer {
            val progress = answer.obj("progress")
            val w = answer.obj("wrapped") ?: return YearAnswer(null, progress?.int("completionPercent") ?: 0, needs(progress))
            val s = w.getValue("stats").jsonObject
            val months = w.objects("monthlyGraph").associate { it.int("month") to it.int("minutes") }
            return YearAnswer(
                YearReview(
                    minutes = s.int("totalMinutes") ?: 0,
                    titles = s.int("uniqueTitles") ?: 0,
                    days = s.int("totalActiveDays"),
                    streak = s.int("longestStreak"),
                    rank = s.int("percentile"),
                    persona = w.obj("persona")?.let { p -> p.text("title")?.let { YearReview.Persona(p.text("id").orEmpty(), it, p.text("emoji").orEmpty(), p.text("subtitle").orEmpty()) } },
                    top = w.objects("topContent").mapNotNull(::top).take(5),
                    genres = w.objects("topGenres").mapNotNull { g -> g.text("name")?.let { name -> g.int("percent")?.let { YearReview.Genre(genreId(name), name, it) } } }.take(5),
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
    /** Raison du refus, pour une demande encore refusée. */
    val refusal: String? get() = if (status == Status.REJECTED) history.lastOrNull { it.status == Status.REJECTED }?.reason else null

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

/** Recommandations du profil (`recommendationRoutes.js`). [name] : titre regardé ou genre ; vide pour « Ceux qui ont tes goûts ». */
data class TasteGroup(val key: String, val name: String, val items: List<MediaItem>) {
    companion object {
        fun of(answer: JsonObject): Map<RowKind, List<TasteGroup>> = mapOf(
            RowKind.BECAUSE to answer.objects("becauseYouWatched").mapNotNull { g -> g.text("title")?.let { TasteGroup("${g.text("sourceType")}-${g.text("sourceId")}", it, items(g.objects("items"))) } },
            RowKind.GENRES to answer.objects("topGenres").mapNotNull { g -> g.text("genreName")?.let { TasteGroup("${g.text("genreId")}", it, items(g.objects("items"))) } },
            RowKind.ALSO to listOf(TasteGroup("", "", items(answer.objects("usersAlsoWatched")))),
        )

        private fun items(found: List<JsonObject>) = found.mapNotNull { x ->
            TmdbItem(
                id = x.int("id") ?: return@mapNotNull null,
                title = x.text("title"),
                mediaType = x.text("mediaType"),
                posterPath = x.text("posterPath"),
                backdropPath = x.text("backdropPath"),
                overview = x.text("overview"),
                voteAverage = (x["voteAverage"] as? JsonPrimitive)?.doubleOrNull,
                releaseDate = x.text("releaseDate"),
            ).toMediaItem(MediaType.MOVIE)
        }
    }
}

/** Cinquante votes d'un même côté au moins : même calcul que `calculateLikeDislikeRating` du site. */
internal fun votesRating(likes: Int, dislikes: Int): Double? = if (likes < 50 && dislikes < 50) null else (likes * 100L / (likes + dislikes)) / 10.0

enum class Vote(val key: String) {
    LIKE("like"), DISLIKE("dislike");

    companion object { fun of(key: String?) = entries.firstOrNull { it.key == key } }
}

/** « J'aime » et « Je n'aime pas » d'un titre ; [mine] : le vote du compte, le même pour tous ses profils. */
data class Votes(val likes: Int, val dislikes: Int, val mine: Vote?) {
    /** OK sur son propre vote le retire, comme sur le site (`LikeDislikeButton`). */
    fun tap(vote: Vote): Votes {
        val next = vote.takeIf { it != mine }
        fun count(n: Int, of: Vote) = maxOf(0, n + (if (next == of) 1 else 0) - (if (mine == of) 1 else 0))
        return Votes(count(likes, Vote.LIKE), count(dislikes, Vote.DISLIKE), next)
    }

    /** Note Movix, sur dix ; `null` : pas assez de votes. */
    val rating: Double? get() = votesRating(likes, dislikes)

    companion object {
        fun of(x: JsonObject) = Votes(x.int("likes") ?: throw IOException("votes illisibles"), x.int("dislikes") ?: 0, Vote.of(x.text("userVote")))
    }
}

class MembersApi(private val client: OkHttpClient, private val json: Json, private val baseUrl: HttpUrl) {
    suspend fun year(account: Account, year: Int): YearAnswer =
        YearAnswer.of(get("api/wrapped/generate/$year", mapOf("profileId" to account.profileId), account.token))

    suspend fun tastes(account: Account, language: String): Map<RowKind, List<TasteGroup>> =
        TasteGroup.of(get("api/recommendations/personalized", mapOf("profileId" to account.profileId, "language" to language), account.token))

    /** Voter demande la vérification anti-robot du site, absente ici. */
    suspend fun requests(sort: TitleRequest.Sort, status: TitleRequest.Status?, profileId: String?, page: Int): RequestPage =
        RequestPage.of(get("api/wishboard", mapOf("page" to "$page", "limit" to "30", "sort" to sort.key, "status" to status?.key, "profileId" to profileId), null))

    suspend fun votes(type: MediaType, id: Int, account: Account?): Votes =
        Votes.of(get("api/likes/${type.path}/$id", mapOf("profileId" to account?.profileId), account?.token))

    /** [vote] : `null` retire le vote. */
    suspend fun vote(account: Account, type: MediaType, id: Int, vote: Vote?): Votes = Votes.of(
        get("api/likes", emptyMap(), account.token, buildJsonObject {
            put("contentType", type.path)
            put("contentId", "$id")
            put("voteType", vote?.key)
            put("profileId", account.profileId)
        }),
    )

    /** Demandes du profil, ou celles pour lesquelles il a voté. */
    suspend fun ownRequests(account: Account, voted: Boolean): RequestPage =
        RequestPage.of(get("api/wishboard/user/${if (voted) "votes" else "requests"}", mapOf("profileId" to account.profileId), account.token)).copy(more = false)

    /** [body] : envoyé en POST. */
    private suspend fun get(path: String, query: Map<String, String?>, token: String?, body: JsonObject? = null): JsonObject = withContext(Dispatchers.IO) {
        val url = baseUrl.newBuilder().addPathSegments(path).apply { query.forEach { (k, v) -> if (v != null) addQueryParameter(k, v) } }.build()
        val req = Request.Builder().url(url).apply { if (token != null) header("Authorization", "Bearer $token"); if (body != null) post(body.toString().toRequestBody("application/json".toMediaType())) }.build()
        client.newCall(req).execute().use { res ->
            if (res.code == 401 && token != null) throw SessionRevokedException()
            if (!res.isSuccessful) throw IOException("$path ${res.code}")
            json.parseToJsonElement(res.body.string()).jsonObject
        }
    }
}
