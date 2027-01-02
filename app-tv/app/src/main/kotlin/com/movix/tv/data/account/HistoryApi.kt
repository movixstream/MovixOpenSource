package com.movix.tv.data.account

import com.movix.tv.data.local.ContinueEntry
import com.movix.tv.data.local.Library
import com.movix.tv.data.local.Progress
import com.movix.tv.data.local.TitleHistory
import com.movix.tv.data.local.WatchMeta
import com.movix.tv.data.tmdb.MediaType
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.Json
import okhttp3.CacheControl
import okhttp3.HttpUrl
import okhttp3.OkHttpClient
import okhttp3.Request
import java.io.IOException

/** Un élément de la rangée « Reprendre » du serveur (`GET /api/history/continue`). */
@Serializable
data class ServerContinueItem(
    val mediaType: String,
    val tmdbId: Int,
    val season: Int? = null,
    val episode: Int? = null,
    val position: Double = 0.0,
    val duration: Double = 0.0,
    val lastWatchedAt: String = "",
    val title: String? = null,
    val overview: String? = null,
    val posterPath: String? = null,
    val backdropPath: String? = null,
    /** Année en nombre (`Number(release_year)` côté serveur). */
    val year: Int? = null,
    val rating: Double? = null,
    val episodeName: String? = null,
    val episodeOverview: String? = null,
    val stillPath: String? = null,
    val animeMode: Boolean? = null,
    /** Série vue, puis une nouvelle saison est sortie. */
    val newSeason: Boolean = false,
)

@Serializable
internal data class ContinueResponse(val items: List<ServerContinueItem> = emptyList(), val complete: Boolean = false)

@Serializable
private data class ListResponse(val items: List<ServerContinueItem> = emptyList(), val total: Int = 0)

@Serializable
internal data class TitleResponse(val title: TitleHistory? = null)

/**
 * Entrée de « Reprendre » avec la clé de [Library] (`progress_<id>`,
 * `progress_tv_<id>_s<s>_e<e>`) : reprise et bandeau marchent comme avec la
 * rangée locale. Fiche remplie depuis la réponse, sans appel TMDB.
 * `null` : type inconnu.
 */
fun ServerContinueItem.toContinueEntry(): ContinueEntry? {
    val type = when (mediaType) {
        "movie" -> MediaType.MOVIE
        "tv" -> MediaType.TV
        else -> return null
    }
    val season = if (type == MediaType.TV) season ?: 1 else null
    val episode = if (type == MediaType.TV) episode ?: 1 else null
    val key = if (type == MediaType.TV) Library.episodeProgressKey(tmdbId, season!!, episode!!) else Library.movieProgressKey(tmdbId)
    val meta = title?.let {
        WatchMeta(
            title = it,
            backdropPath = backdropPath ?: posterPath,
            episodeName = episodeName,
            // Résumé de l'épisode s'il existe, sinon celui de la série ou du film.
            overview = episodeOverview?.takeIf { o -> o.isNotBlank() } ?: overview,
            rating = rating,
            year = year?.toString(),
        )
    }
    return ContinueEntry(key, tmdbId, type, season, episode, Progress(position, duration, lastWatchedAt), meta, anime = animeMode.takeIf { type == MediaType.TV }, posterPath = posterPath, newSeason = newSeason)
}

/**
 * Rangée « Reprendre » lue sur la Main API (historique en base). Même style
 * que [AccountApi] : jeton de la télé, jamais d'`Origin` ni de `Referer`.
 */
class HistoryApi(private val client: OkHttpClient, private val json: Json, private val baseUrl: HttpUrl) {

    /**
     * Rangée du profil, la plus récente d'abord, sans limite. Les titres sans
     * infos TMDB (`title: null`) sont retirés.
     *
     * @throws SessionRevokedException session supprimée depuis le site (401).
     * @throws IOException serveur injoignable, route absente (pas encore
     *   déployée) ou liste incomplète (`complete: false`) : la télé garde sa
     *   rangée locale.
     */
    suspend fun continueWatching(token: String, profileId: String, language: String): List<ServerContinueItem> {
        val body = json.decodeFromString(ContinueResponse.serializer(), read(token, "continue", "profileId" to profileId, "language" to language))
        if (!body.complete) throw IOException("history continue incomplète")
        return body.items.filter { !it.title.isNullOrBlank() }
    }

    /** Titres « En cours » du profil : le serveur tient la règle. @throws SessionRevokedException, IOException comme [continueWatching]. */
    suspend fun inProgress(token: String, profileId: String, language: String): List<ServerContinueItem> {
        val all = ArrayList<ServerContinueItem>()
        var page = 1
        while (true) {
            val body = json.decodeFromString(
                ListResponse.serializer(),
                read(token, "list", "profileId" to profileId, "status" to "in_progress", "page" to "$page", "pageSize" to "$PAGE", "language" to language),
            )
            all += body.items
            if (body.items.isEmpty() || page * PAGE >= body.total) return all
            page++
        }
    }

    /** Ce que le compte sait d'un titre ; `null` : rien. @throws SessionRevokedException, IOException comme [continueWatching]. */
    suspend fun title(token: String, profileId: String, type: MediaType, id: Int, language: String): TitleHistory? =
        json.decodeFromString(TitleResponse.serializer(), read(token, "title", "profileId" to profileId, "type" to type.path, "id" to "$id", "language" to language)).title

    private suspend fun read(token: String, route: String, vararg query: Pair<String, String>): String = withContext(Dispatchers.IO) {
        val url = baseUrl.newBuilder().addPathSegments("api/history/$route").apply { query.forEach { (k, v) -> addQueryParameter(k, v) } }.build()
        // Jamais lu dans le cache HTTP de l'appli : l'historique change à chaque visionnage.
        val req = Request.Builder().url(url).header("Authorization", "Bearer $token").cacheControl(CacheControl.FORCE_NETWORK).build()
        client.newCall(req).execute().use { res ->
            if (res.code == 401) throw SessionRevokedException()
            if (!res.isSuccessful) throw IOException("history $route ${res.code}")
            res.body.string()
        }
    }

    /** Retire un titre de « Reprendre » sur le compte. @throws SessionRevokedException, IOException comme [continueWatching]. */
    suspend fun hide(token: String, profileId: String, type: MediaType, id: Int): Unit = withContext(Dispatchers.IO) {
        val url = baseUrl.newBuilder().addPathSegments("api/history/continue/${type.path}/$id").addQueryParameter("profileId", profileId).build()
        client.newCall(Request.Builder().url(url).header("Authorization", "Bearer $token").delete().build()).execute().use { res ->
            if (res.code == 401) throw SessionRevokedException()
            if (!res.isSuccessful) throw IOException("history hide ${res.code}")
        }
    }

    companion object {
        /** Le plus que le serveur accepte par page. */
        private const val PAGE = 50

        /** Langue de l'appli (« fr », « en ») vers celle de TMDB acceptée par le serveur. */
        fun tmdbLanguage(uiLanguage: String): String = if (uiLanguage == "en") "en-US" else "fr-FR"
    }
}
