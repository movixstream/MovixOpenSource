package com.movix.tv.data.local

import com.movix.tv.data.tmdb.MediaType
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.put
import java.time.Instant

/** Épisode déjà diffusé ; [airedOn] : jour (`2026-12-30`), `null` si inconnu d'une série terminée. */
data class AiredEpisode(val season: Int, val episode: Int, val airedOn: String?)

/**
 * « Vu » à la main : port de `watchMarks.ts` du site, mêmes cas de test
 * (`tests/fixtures/vu-manuel.json`). Une série vue = tous ses épisodes diffusés
 * vus. Fonctions pures : chacune rend les clés à écrire (`null` = retirer).
 */
object WatchMarks {
    /** Film ou série à marquer. */
    data class Title(val id: Int, val title: String, val posterPath: String?)

    private fun listKey(type: MediaType) = "watched_${type.path}"

    /** Épisodes diffusés d'une saison : date passée, ou inconnue si la série est terminée ([ended]). [dates] : numéro → jour. */
    fun aired(season: Int, dates: List<Pair<Int, String?>>, ended: Boolean, today: String): List<AiredEpisode> =
        dates.map { (n, day) -> AiredEpisode(season, n, day?.ifBlank { null }) }
            .filter { if (it.airedOn == null) ended else it.airedOn <= today }

    /** Film, ou série entière avec ses épisodes diffusés. */
    fun mark(values: Map<String, String>, type: MediaType, item: Title, aired: List<AiredEpisode>, now: Instant = Instant.now()): Map<String, String?> {
        val list = list(values, type)
        if (list.any { idOf(it) == item.id }) return emptyMap()
        val entry = buildJsonObject {
            put("id", item.id)
            put("type", type.path)
            put("title", item.title)
            put("poster_path", item.posterPath.orEmpty())
            put("addedAt", now.toString())
        }
        // Un film se range en tête, une série en fin, comme sur le site.
        val next = if (type == MediaType.MOVIE) listOf(entry) + list else list + entry
        return mapOf(listKey(type) to JsonArray(next).toString()) + (if (type == MediaType.TV) add(values, item.id, aired) else emptyMap())
    }

    /** Film, ou série avec tous ses épisodes. */
    fun unmark(values: Map<String, String>, type: MediaType, id: Int): Map<String, String?> {
        val writes = without(values, type, id)
        if (writes.isEmpty() || type == MediaType.MOVIE) return writes
        return writes + (Library.watchedEpisodesKey(id) to null)
    }

    /** Épisodes [episodes] (saison, numéro) : seulement ceux déjà diffusés. Le dernier qui manquait marque la série. */
    fun markEpisodes(values: Map<String, String>, item: Title, episodes: Collection<Pair<Int, Int>>, aired: List<AiredEpisode>, now: Instant = Instant.now()): Map<String, String?> {
        val writes = add(values, item.id, aired.filter { it.season to it.episode in episodes })
        if (writes.isEmpty()) return writes
        return writes + settle(values + writes, item, aired, now)
    }

    /** Épisodes marqués sans attendre la liste des diffusés ; la série est corrigée après ([settle]). */
    fun addEpisodes(values: Map<String, String>, id: Int, season: Int, episodes: List<Int>): Map<String, String> =
        add(values, id, episodes.map { AiredEpisode(season, it, null) })

    /** La série n'est plus vue en entier non plus. */
    fun unmarkEpisodes(values: Map<String, String>, id: Int, episodes: Collection<Pair<Int, Int>>): Map<String, String?> {
        val names = episodes.map { (s, e) -> "S${s}E$e" }.toSet()
        val record = record(values, id)
        val kept = record.filterKeys { it.uppercase() !in names }
        val writes = if (kept.size == record.size) emptyMap() else mapOf(Library.watchedEpisodesKey(id) to JsonObject(kept).toString())
        return writes + without(values, MediaType.TV, id)
    }

    /**
     * Remet d'accord une série et ses épisodes. Sa marque couvre les épisodes
     * diffusés jusqu'à sa date ; un épisode plus récent la retire. Sans marque,
     * une série dont tout est vu la reçoit.
     */
    fun settle(values: Map<String, String>, item: Title, aired: List<AiredEpisode>, now: Instant = Instant.now()): Map<String, String> {
        if (aired.isEmpty()) return emptyMap()
        val mark = list(values, MediaType.TV).firstOrNull { idOf(it) == item.id }
        if (mark == null) {
            if (add(values, item.id, aired).isNotEmpty()) return emptyMap()
            return mark(values, MediaType.TV, item, emptyList(), now).filterValues { it != null }.mapValues { it.value!! }
        }
        val day = ((mark as? JsonObject)?.get("addedAt") as? JsonPrimitive)?.contentOrNull?.take(10)
        val writes = add(values, item.id, aired.filter { it.airedOn == null || day == null || it.airedOn <= day })
        return if (add(values + writes, item.id, aired).isEmpty()) writes else writes + without(values, MediaType.TV, item.id)
    }

    // « À voir » : un titre a un seul état à la fois. Mêmes cas que le site : `tests/fixtures/quitte-a-voir.json`.

    /** Un film, ou une série avec ses épisodes, quitte « À voir ». */
    fun leaveWatchlist(values: Map<String, String>, type: MediaType, id: Int): Map<String, String?> {
        val lists = if (type == MediaType.MOVIE) listOf("watchlist_movie") else listOf("watchlist_tv", "watchlist_tv_episodes")
        val writes = lists.mapNotNull { key ->
            val list = array(values[key])
            val kept = list.filter { idOf(it) != id }
            if (kept.size == list.size) null else key to JsonArray(kept).toString()
        }.toMap()
        // Sans ces clés d'épisodes, la série reviendrait dans la liste du site.
        val episodes = "watchlist_episodes_tv_$id"
        return if (type == MediaType.TV && episodes in values) writes + (episodes to null) else writes
    }

    /** Titres que le serveur dit sortis d'« À voir ». */
    fun leftWatchlist(values: Map<String, String>, titles: List<Pair<MediaType, Int>>): Map<String, String?> =
        titles.fold(emptyMap()) { writes, (type, id) -> writes + leaveWatchlist(after(values, writes), type, id) }

    /** Sans compte, c'est la télé qui retire d'« À voir » les titres commencés depuis leur ajout, ou vus. */
    fun settleWatchlist(values: Map<String, String>): Map<String, String?> = leftWatchlist(values, MediaType.entries.flatMap { type ->
        array(values["watchlist_${type.path}"]).mapNotNull { entry ->
            val id = idOf(entry) ?: return@mapNotNull null
            val added = ((entry as? JsonObject)?.get("addedAt") as? JsonPrimitive)?.contentOrNull?.let(::instant) ?: Instant.EPOCH
            (type to id).takeIf { Library.isWatched(values, type, id) || played(values, type, id).any { it > added } }
        }
    })

    /** « En cours » : ce qu'en dit le compte ([server]), sinon au moins 5 % vus sur cette télé. */
    fun isInProgress(server: TitleHistory?, values: Map<String, String>, type: MediaType, id: Int): Boolean =
        if (server != null) server.status == "in_progress" && !server.retired else played(values, type, id).isNotEmpty()

    /** Un titre en cours ou vu ne s'ajoute pas à « À voir ». */
    fun canWatchlist(values: Map<String, String>, entry: ShelfEntry, server: TitleHistory? = null): Boolean {
        val type = MediaType.entries.firstOrNull { it.path == entry.type } ?: return true
        return Shelves.has(values, Shelf.WATCHLIST, entry) || !(Library.isWatched(values, type, entry.id) || isInProgress(server, values, type, entry.id))
    }

    /** Dates des lectures d'au moins 5 %. */
    private fun played(values: Map<String, String>, type: MediaType, id: Int): List<Instant> {
        val keys = if (type == MediaType.MOVIE) listOf(Library.movieProgressKey(id)) else values.keys.filter { it.startsWith("progress_tv_${id}_s") }
        return keys.mapNotNull { Library.progress(values, it) }
            .filter { it.duration >= Library.MIN_MARKED_SECONDS && it.position / it.duration >= STARTED_RATIO }
            .map { instant(it.timestamp) ?: Instant.MAX }
    }

    private const val STARTED_RATIO = 0.05

    private fun instant(s: String): Instant? = runCatching { Instant.parse(s) }.getOrNull()
    private fun after(values: Map<String, String>, writes: Map<String, String?>): Map<String, String> =
        values - writes.keys + writes.mapNotNull { (k, v) -> v?.let { k to it } }

    private fun add(values: Map<String, String>, id: Int, episodes: List<AiredEpisode>): Map<String, String> {
        val record = record(values, id)
        // Anciennes versions du site : « s1e3 ».
        val seen = record.filterValues { it != JsonPrimitive(false) && it != JsonNull }.keys.map { it.uppercase() }.toSet()
        val new = episodes.map { "S${it.season}E${it.episode}" }.filter { it !in seen }
        return if (new.isEmpty()) emptyMap() else mapOf(Library.watchedEpisodesKey(id) to JsonObject(record + new.associateWith { JsonPrimitive(true) }).toString())
    }

    private fun without(values: Map<String, String>, type: MediaType, id: Int): Map<String, String> {
        val list = list(values, type)
        val kept = list.filter { idOf(it) != id }
        return if (kept.size == list.size) emptyMap() else mapOf(listKey(type) to JsonArray(kept).toString())
    }

    private fun parse(raw: String?): JsonElement? = raw?.let { runCatching { Json.parseToJsonElement(it) }.getOrNull() }
    private fun array(raw: String?): List<JsonElement> = (parse(raw) as? JsonArray).orEmpty()
    private fun list(values: Map<String, String>, type: MediaType): List<JsonElement> = array(values[listKey(type)])
    private fun record(values: Map<String, String>, id: Int): Map<String, JsonElement> = (parse(values[Library.watchedEpisodesKey(id)]) as? JsonObject).orEmpty()
    private fun idOf(e: JsonElement): Int? = ((if (e is JsonObject) e["id"] else e) as? JsonPrimitive)?.contentOrNull?.toIntOrNull()
}
