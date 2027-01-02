package com.movix.tv.data.local

import androidx.compose.runtime.Immutable
import com.movix.tv.data.tmdb.MediaType
import kotlinx.serialization.Serializable
import kotlinx.serialization.encodeToString
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import java.time.Instant
import java.time.LocalDate

// Formats du site, à l'identique (voir docs/backend-compte.md).

@Serializable
data class Progress(val position: Double, val duration: Double, val timestamp: String)

@Serializable
data class WatchMeta(
    val title: String,
    val backdropPath: String? = null,
    val episodeName: String? = null,
    /** Résumé de l'épisode (série) ou du film, pour le bandeau de « Reprendre ». */
    val overview: String? = null,
    val rating: Double? = null,
    val year: String? = null,
    /** Langue de ces textes : redemandés à TMDB quand celle de l'appli change. */
    val lang: String = "fr",
)

@Immutable
data class ContinueEntry(
    val key: String,
    val id: Int,
    val type: MediaType,
    val season: Int?,
    val episode: Int?,
    val progress: Progress,
    val meta: WatchMeta?,
    /** Mode anime donné par le serveur ; `null` : choisi par le lecteur. */
    val anime: Boolean? = null,
    /** Affiche donnée par le serveur. */
    val posterPath: String? = null,
    /** Série vue, puis une nouvelle saison est sortie. */
    val newSeason: Boolean = false,
) {
    val ratio: Float get() = if (progress.duration > 0) (progress.position / progress.duration).toFloat() else 0f
    val remainingSeconds: Int get() = (progress.duration - progress.position).toInt().coerceAtLeast(0)
}

/**
 * Lecture et écriture de la bibliothèque locale. Fonctions pures sur la carte
 * de [LocalStore] : testables sans Android.
 */
object Library {
    const val MIN_SECONDS = 30.0
    const val FINISHED_RATIO = 0.95
    /** Fin d'un épisode : rien n'est enregistré dans les 30 dernières secondes (comme le site). */
    private const val END_SECONDS = 35.0
    /** Réglage « désactiver l'historique » du site. */
    const val HISTORY_DISABLED_KEY = "settings_disable_history"
    const val RECOMMENDATIONS_DISABLED_KEY = "settings_disable_recommendations"
    /** Plus court : pas un film ni un épisode (vidéo d'erreur d'une source). Même seuil que le serveur. */
    internal const val MIN_MARKED_SECONDS = 60.0

    private val json = Json { ignoreUnknownKeys = true; encodeDefaults = true }
    private val tvKey = Regex("""^progress_tv_(\d+)_s(\d+)_e(\d+)$""")
    private val movieKey = Regex("""^progress_(\d+)$""")

    fun movieProgressKey(id: Int) = "progress_$id"
    fun episodeProgressKey(id: Int, season: Int, episode: Int) = "progress_tv_${id}_s${season}_e$episode"
    fun watchedEpisodesKey(tvId: Int) = "watched_episodes_tv_$tvId"
    private fun watchedKey(type: MediaType) = "watched_${type.path}"

    fun progress(values: Map<String, String>, key: String): Progress? =
        values[key]?.let { runCatching { json.decodeFromString<Progress>(it) }.getOrNull() }

    fun isFinished(p: Progress) = p.duration > 0 && p.position / p.duration >= FINISHED_RATIO

    /**
     * Position à enregistrer, ou `null` : la durée dès que la lecture est finie
     * (fin, générique de fin ou 95 %). Même règle que `positionToSave` du site.
     */
    fun positionToSave(position: Double, duration: Double, ended: Boolean = false, creditsStart: Double? = null): Double? = when {
        duration < MIN_MARKED_SECONDS -> null
        ended || (creditsStart != null && position >= creditsStart) || position / duration >= FINISHED_RATIO -> duration
        position < MIN_SECONDS || duration - position < MIN_SECONDS -> null
        else -> position
    }

    /** Valeur à écrire pour une position donnée par [positionToSave]. */
    fun encodeProgress(position: Double, duration: Double, now: Instant = Instant.now()): String =
        json.encodeToString(Progress.serializer(), Progress(position, duration, now.toString()))

    /** Recommandations du profil : coupées avec leur réglage du site ou avec la collecte des données. */
    fun recommendationsEnabled(values: Map<String, String>) = values[RECOMMENDATIONS_DISABLED_KEY] != "true" && values[TvKeys.DATA_COLLECTION] != "false"

    fun historyDisabled(values: Map<String, String>) = values[HISTORY_DISABLED_KEY] == "true"

    /** Nouvelle valeur de `watched_episodes_tv_<id>` avec l'épisode marqué vu. */
    fun markWatched(values: Map<String, String>, tvId: Int, season: Int, episode: Int): String {
        return JsonObject(rawWatched(values, tvId) + ("S${season}E$episode" to JsonPrimitive(true))).toString()
    }

    /**
     * Comme [markWatched], mais seulement quand la lecture passe 95 % : `null`
     * si [values] la disait déjà finie, sinon chaque sauvegarde du générique
     * remettrait un « Vu » retiré entre-temps sur un autre appareil. Rien non plus
     * si l'historique est désactivé.
     */
    fun markOnFinish(values: Map<String, String>, tvId: Int, season: Int, episode: Int, position: Double, duration: Double): String? {
        if (!crossesFinish(values, episodeProgressKey(tvId, season, episode), position, duration)) return null
        return markWatched(values, tvId, season, episode)
    }

    /** La lecture de [key] passe la fin à cette sauvegarde : le titre devient « Vu » (film et épisode). */
    fun crossesFinish(values: Map<String, String>, key: String, position: Double, duration: Double): Boolean =
        !historyDisabled(values) && duration >= MIN_MARKED_SECONDS && position / duration >= FINISHED_RATIO &&
            progress(values, key)?.let(::isFinished) != true

    /** Film ou série marqué « Vu » (`watched_movie`, `watched_tv`, tenus à jour par le site et le serveur). */
    fun isWatched(values: Map<String, String>, type: MediaType, id: Int): Boolean {
        val list = values[watchedKey(type)]?.let { runCatching { json.parseToJsonElement(it) }.getOrNull() } as? kotlinx.serialization.json.JsonArray
        return list.orEmpty().any { e ->
            val raw = if (e is kotlinx.serialization.json.JsonObject) e["id"] else e
            (raw as? kotlinx.serialization.json.JsonPrimitive)?.contentOrNullSafe()?.toIntOrNull() == id
        }
    }

    /** Assez pour une rangée « Reprendre » locale sans limite. */
    const val WATCH_META_MAX = 400

    /**
     * Nouvelle valeur de `TvKeys.WATCH_META` avec [meta] pour [key]. Au-delà de
     * 400 fiches, la plus ancienne qui n'est pas dans [keep] (clés de la rangée
     * « Reprendre » affichée) saute d'abord ; si toutes y sont, la plus ancienne.
     * [key] elle-même n'est jamais évincée.
     */
    fun putWatchMeta(values: Map<String, String>, key: String, meta: WatchMeta, keep: Set<String> = emptySet()): String {
        val current = LinkedHashMap(watchMeta(values))
        current.remove(key)
        current[key] = meta
        while (current.size > WATCH_META_MAX) {
            val victim = current.keys.firstOrNull { it != key && it !in keep }
                ?: current.keys.first { it != key }
            current.remove(victim)
        }
        return json.encodeToString<Map<String, WatchMeta>>(current)
    }

    /** Clé de la liste « Reprendre » du site, synchronisée : `{movies:[{id,lastAccessed}], tv:[{id,currentEpisode:{season,episode},lastAccessed}]}`. */
    const val CONTINUE_KEY = "continueWatching"

    /** Une entrée de la liste du site (les plus anciens films n'y sont qu'un nombre). */
    private data class SiteEntry(val type: MediaType, val id: Int, val season: Int?, val episode: Int?, val lastAccessed: String)

    private fun siteList(values: Map<String, String>): List<SiteEntry> {
        val root = values[CONTINUE_KEY]?.let { runCatching { json.parseToJsonElement(it) }.getOrNull() } as? kotlinx.serialization.json.JsonObject
            ?: return emptyList()
        fun str(o: kotlinx.serialization.json.JsonObject, k: String) = (o[k] as? kotlinx.serialization.json.JsonPrimitive)?.contentOrNullSafe()
        fun int(o: kotlinx.serialization.json.JsonObject?, k: String) = o?.let { str(it, k)?.toIntOrNull() }
        val movies = (root["movies"] as? kotlinx.serialization.json.JsonArray).orEmpty().mapNotNull { e ->
            when (e) {
                is kotlinx.serialization.json.JsonPrimitive -> e.contentOrNullSafe()?.toIntOrNull()?.let { SiteEntry(MediaType.MOVIE, it, null, null, "") }
                is kotlinx.serialization.json.JsonObject -> int(e, "id")?.let { SiteEntry(MediaType.MOVIE, it, null, null, str(e, "lastAccessed").orEmpty()) }
                else -> null
            }
        }
        val shows = (root["tv"] as? kotlinx.serialization.json.JsonArray).orEmpty().mapNotNull { e ->
            val o = e as? kotlinx.serialization.json.JsonObject ?: return@mapNotNull null
            val ep = o["currentEpisode"] as? kotlinx.serialization.json.JsonObject
            int(o, "id")?.let { SiteEntry(MediaType.TV, it, int(ep, "season"), int(ep, "episode"), str(o, "lastAccessed").orEmpty()) }
        }
        return movies + shows
    }

    private fun kotlinx.serialization.json.JsonPrimitive.contentOrNullSafe(): String? = if (this is kotlinx.serialization.json.JsonNull) null else content

    /**
     * Rangée « Reprendre » locale (repli quand le serveur ne répond pas ou
     * sans compte), avec les règles du serveur : la liste `continueWatching`
     * (titres ouverts, épisode en cours de chaque série) et toutes les
     * progressions, sans durée minimum ni limite. Un seul épisode par série,
     * la plus récente d'abord (dernier accès ou dernière position). Film fini
     * (≥ 95 %) : absent. Épisode fini : l'entrée passe à l'épisode suivant de
     * la même saison (le serveur gère le changement de saison). Historique
     * désactivé : rien, comme sur le site. [hidden] : titres retirés à la main
     * ([ContinueHidden]).
     */
    fun continueWatching(values: Map<String, String>, hidden: Map<String, String> = emptyMap()): List<ContinueEntry> {
        if (historyDisabled(values)) return emptyList()
        val meta = watchMeta(values)
        val best = LinkedHashMap<String, Pair<ContinueEntry, String>>()
        fun offer(e: ContinueEntry, recency: String) {
            val k = "${e.type.path}:${e.id}"
            val cur = best[k]
            if (cur == null || recency > cur.second) best[k] = e to recency
        }
        // Épisode [s]/[e] de [id], ou le suivant s'il est fini ; [recency] reste
        // celle de l'épisode regardé.
        fun offerEpisode(id: Int, s: Int, e: Int, p: Progress?, recency: String) {
            if (p != null && isFinished(p)) {
                val next = episodeProgressKey(id, s, e + 1)
                offer(ContinueEntry(next, id, MediaType.TV, s, e + 1, progress(values, next) ?: Progress(0.0, 0.0, recency), meta[next]), recency)
            } else {
                val key = episodeProgressKey(id, s, e)
                // Sans progression connue : barre vide, l'entrée reste (le site l'affiche aussi).
                offer(ContinueEntry(key, id, MediaType.TV, s, e, p ?: Progress(0.0, 0.0, recency), meta[key]), recency)
            }
        }
        values.forEach { (key, raw) ->
            if (!key.startsWith("progress_")) return@forEach
            val p = runCatching { json.decodeFromString<Progress>(raw) }.getOrNull() ?: return@forEach
            tvKey.matchEntire(key)?.let { m ->
                val (id, s, e) = m.destructured
                offerEpisode(id.toInt(), s.toInt(), e.toInt(), p, p.timestamp)
                return@forEach
            }
            movieKey.matchEntire(key)?.let { m ->
                if (!isFinished(p)) offer(ContinueEntry(key, m.groupValues[1].toInt(), MediaType.MOVIE, null, null, p, meta[key]), p.timestamp)
            }
        }
        for (s in siteList(values)) {
            if (s.type == MediaType.TV) {
                val season = s.season ?: 1
                val episode = s.episode ?: 1
                val p = progress(values, episodeProgressKey(s.id, season, episode))
                offerEpisode(s.id, season, episode, p, maxOf(s.lastAccessed, p?.timestamp.orEmpty()))
                continue
            }
            val key = movieProgressKey(s.id)
            val p = progress(values, key)
            if (p != null && isFinished(p)) continue
            val recency = maxOf(s.lastAccessed, p?.timestamp.orEmpty())
            offer(ContinueEntry(key, s.id, s.type, null, null, p ?: Progress(0.0, 0.0, recency), meta[key]), recency)
        }
        return best.values.filterNot { (e, recency) -> ContinueHidden.isHidden(hidden, e.type, e.id, recency) }.sortedByDescending { it.second }.map { it.first }
    }

    /**
     * « En cours » sans compte, ou sans réponse du serveur : 5 % vus ou un épisode vu, et pas « Vu ».
     * shortcut: une série dont des épisodes sont marqués sans lecture sur cette télé n'y est pas ; le serveur, lui, la donne.
     */
    fun started(values: Map<String, String>, hidden: Map<String, String> = emptyMap()): List<ContinueEntry> = continueWatching(values, hidden).filter {
        !isWatched(values, it.type, it.id) &&
            (WatchMarks.isInProgress(null, values, it.type, it.id) || (it.type == MediaType.TV && watchedEpisodes(values, it.id).isNotEmpty()))
    }

    /**
     * Rangée du serveur, qui connaissait tout de la télé à [readAt], avec seulement ce que la télé a changé
     * depuis : un titre commencé ou repris passe en tête, un titre fini laisse
     * la place à l'épisode suivant (rien pour un film). Un titre que le serveur
     * ne donne plus a été retiré, il ne revient pas. Une progression locale plus
     * récente que celle du serveur remplace la sienne.
     */
    fun overlayLocal(server: List<ContinueEntry>, values: Map<String, String>, readAt: Instant, hidden: Map<String, String> = emptyMap()): List<ContinueEntry> {
        val local = continueWatching(values, hidden)
        fun same(a: ContinueEntry, b: ContinueEntry) = a.type == b.type && a.id == b.id
        val newer = local.filter { instantOrNull(it.progress.timestamp)?.isAfter(readAt) == true }
        return newer + server.filter { e -> newer.none { same(it, e) } }.mapNotNull { e ->
            val mine = progress(values, e.key)?.takeIf { p ->
                val at = instantOrNull(p.timestamp) ?: return@takeIf false
                instantOrNull(e.progress.timestamp)?.let(at::isAfter) ?: true
            }
            // Retiré à la main, et pas relu depuis : caché sans attendre le serveur.
            if (ContinueHidden.isHidden(hidden, e.type, e.id, (mine ?: e.progress).timestamp)) return@mapNotNull null
            if (mine == null) return@mapNotNull e
            if (isFinished(mine)) local.firstOrNull { same(it, e) } else e.copy(progress = mine)
        }
    }

    // Le serveur écrit des millisecondes (`.000Z`), la télé non : comparer des instants, pas des chaînes.
    private fun instantOrNull(s: String): Instant? = runCatching { Instant.parse(s) }.getOrNull()

    /**
     * Nouvelle valeur de `continueWatching` après l'ouverture de [type]/[id]
     * (et de l'épisode [season]/[episode]) sur la télé : même format que le
     * site, entrée remontée en tête avec `lastAccessed` à [now]. Les champs
     * inconnus des autres entrées sont gardés.
     */
    fun touchContinue(values: Map<String, String>, type: MediaType, id: Int, season: Int?, episode: Int?, now: Instant = Instant.now()): String {
        val root = (values[CONTINUE_KEY]?.let { runCatching { json.parseToJsonElement(it) }.getOrNull() } as? kotlinx.serialization.json.JsonObject)
            ?: kotlinx.serialization.json.JsonObject(emptyMap())
        val field = if (type == MediaType.TV) "tv" else "movies"
        val rest = (root[field] as? kotlinx.serialization.json.JsonArray).orEmpty().filter { idOf(it) != id }
        val entry = kotlinx.serialization.json.buildJsonObject {
            put("id", kotlinx.serialization.json.JsonPrimitive(id))
            if (type == MediaType.TV) put("currentEpisode", kotlinx.serialization.json.buildJsonObject {
                put("season", kotlinx.serialization.json.JsonPrimitive(season ?: 1))
                put("episode", kotlinx.serialization.json.JsonPrimitive(episode ?: 1))
            })
            put("lastAccessed", kotlinx.serialization.json.JsonPrimitive(now.toString()))
        }
        val other = if (type == MediaType.TV) "movies" else "tv"
        return kotlinx.serialization.json.JsonObject(
            root + mapOf(
                field to kotlinx.serialization.json.JsonArray(listOf(entry) + rest),
                other to (root[other] ?: kotlinx.serialization.json.JsonArray(emptyList())),
            ),
        ).toString()
    }

    fun watchMeta(values: Map<String, String>): Map<String, WatchMeta> =
        values[TvKeys.WATCH_META]?.let {
            runCatching { json.decodeFromString<Map<String, WatchMeta>>(it) }.getOrNull()
        } ?: emptyMap()

    private fun rawWatched(values: Map<String, String>, tvId: Int): Map<String, JsonElement> =
        (parse(values[watchedEpisodesKey(tvId)]) as? JsonObject).orEmpty()

    private fun parse(raw: String?): JsonElement? = raw?.let { runCatching { json.parseToJsonElement(it) }.getOrNull() }

    /** Identifiant TMDB d'un élément du site : objet avec `id`, ou `id` seul. */
    private fun idOf(e: JsonElement): Int? =
        ((if (e is JsonObject) e["id"] else e) as? JsonPrimitive)?.contentOrNullSafe()?.toIntOrNull()

    /** Comme sur le site : une valeur vide, à 0 ou à faux veut dire « pas vu ». */
    private fun isMark(e: JsonElement) = e !is JsonPrimitive || (if (e.isString) e.content.isNotEmpty() else e.content !in listOf("null", "0", "false"))

    fun watchedEpisodes(values: Map<String, String>, tvId: Int): Set<String> =
        // En majuscules : d'anciennes versions du site écrivaient « s1e3 ».
        rawWatched(values, tvId).filterValues(::isMark).keys.mapTo(HashSet()) { it.uppercase() }

    /** Épisode terminé : sa position décide ; sans position (lecteur web du site), sa marque « Vu ». */
    fun isOver(p: Progress?, marked: Boolean) =
        if (p == null) marked else isFinished(p) || (p.duration > 0 && p.duration - p.position <= END_SECONDS)

    /**
     * Épisode après [season]/[episode], saison suivante comprise ; `null` s'il
     * n'y en a pas ou s'il n'est pas encore diffusé. [counts] : épisodes de
     * chaque saison ; [lastAired] : dernier épisode diffusé, `null` si inconnu.
     */
    fun nextEpisode(counts: Map<Int, Int>, lastAired: Pair<Int, Int>?, season: Int, episode: Int): Pair<Int, Int>? {
        val next = if (episode < (counts[season] ?: 0)) season to episode + 1
        else (counts.filter { it.key > season && it.value > 0 }.keys.minOrNull() ?: return null) to 1
        val aired = lastAired == null || next.first < lastAired.first || (next.first == lastAired.first && next.second <= lastAired.second)
        return next.takeIf { aired }
    }

    /** Épisode suivant quand la fiche n'a pas pu être lue : dans la même saison, et déjà sorti. [dates] : numéro → `AAAA-MM-JJ`. */
    fun nextUnread(dates: Map<Int, String?>, season: Int, episode: Int, today: String = LocalDate.now().toString()): Pair<Int, Int>? =
        dates[episode + 1]?.takeIf { it.isNotBlank() && it <= today }?.let { season to episode + 1 }

    /**
     * Épisode à proposer sur la fiche d'une série : le dernier regardé ou ouvert,
     * le suivant s'il est terminé (au dernier diffusé, on y reste), sinon `null`
     * (on propose le début). [counts] vide (fiche pas encore lue, mode anime) :
     * le numéro suivant. [server] : ce que le compte sait de la série ; son
     * épisode gagne s'il est plus récent, même règle que la fiche du site
     * (`titleHistoryMerge.ts`).
     */
    fun resumeEpisode(
        values: Map<String, String>, tvId: Int, counts: Map<Int, Int> = emptyMap(), lastAired: Pair<Int, Int>? = null, server: TitleHistory? = null,
    ): Pair<Int, Int>? {
        val watched = values.keys.mapNotNull { key ->
            val (id, s, e) = tvKey.matchEntire(key)?.destructured ?: return@mapNotNull null
            if (id.toInt() != tvId) return@mapNotNull null
            progress(values, key)?.let { Triple(s.toInt() to e.toInt(), it, it.timestamp) }
        }
        val opened = siteList(values).firstOrNull { it.type == MediaType.TV && it.id == tvId }?.let {
            val at = (it.season ?: 1) to (it.episode ?: 1)
            val p = progress(values, episodeProgressKey(tvId, at.first, at.second))
            Triple(at, p, maxOf(it.lastAccessed, p?.timestamp.orEmpty()))
        }
        val last = (watched + listOfNotNull(opened)).maxByOrNull { it.third }
        server?.resume(last?.first, last?.third?.let(::instantOrNull), counts, lastAired)?.let { return it }
        val (at, p) = last ?: return null
        val (s, e) = at
        if (!isOver(p, "S${s}E$e" in watchedEpisodes(values, tvId))) return at
        return if (counts.isEmpty()) s to e + 1 else nextEpisode(counts, lastAired, s, e) ?: at
    }
}
