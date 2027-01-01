package com.movix.tv.data.live

import androidx.compose.runtime.Immutable
import com.movix.tv.data.local.iso
import com.movix.tv.data.movix.MovixApi
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.async
import kotlinx.coroutines.awaitAll
import kotlinx.coroutines.coroutineScope
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.put
import java.io.IOException
import java.time.Instant

data class LiveStream(val title: String, val url: String, val headers: Map<String, String>)

/**
 * Serveur d'une chaîne, nommé à l'écran par `serverName` ; [stream] : flux déjà connu (rencontre), sinon
 * demandé au lancement ; [name] : nom donné par le serveur, où la recherche regarde aussi.
 */
data class LiveServer(val id: String, val label: String, val stream: LiveStream? = null, val name: String = "")

/** Rencontre à heure fixe. */
data class LiveEvent(val start: Long?, val competition: String, val live: Boolean, val score: String? = null, val emoji: String = "⚽")

@Immutable
data class LiveChannel(
    val id: String,
    val name: String,
    val logo: String?,
    val genre: String?,
    /** Le meilleur d'abord. */
    val servers: List<LiveServer>,
    /** Liste d'où elle vient. */
    val catalog: String?,
    val event: LiveEvent? = null,
    val playable: Boolean = true,
) {
    internal val ids: List<String> get() = listOf(id) + servers.map { it.id }
}

data class LiveCatalog(val id: String, val name: String)

/** Règles de la TV en direct, sans réseau (cas communs : `tests/fixtures/tv-direct.json`). */
object LiveRules {
    const val FAVORITES = "favorites"
    /** Chaînes favorites, synchronisées avec le site. */
    const val KEY = "live_tv_favorite_channels"
    private val SEPARATOR = Regex("^#.*#$")
    private val ORIGIN = Regex("^https?://[^/]+")

    /** Rencontres : le relais du serveur demande une clé VIP. */
    fun isEvents(catalog: String) = catalog.startsWith("matches_")

    /** Listes lisibles sans navigateur ; les lecteurs web n'y sont pas. */
    fun catalogs(answer: JsonElement?, vip: Boolean): List<LiveCatalog> = objects(answer, "catalogs").mapNotNull { c ->
        val id = c.text("id")?.takeIf { it.startsWith("vavoo_") || (vip && isEvents(it)) } ?: return@mapNotNull null
        LiveCatalog(id, c.text("name") ?: id)
    }

    fun channels(answer: JsonElement?, catalog: String): List<LiveChannel> {
        val metas = objects(answer, "metas").filter { it.text("id") != null && it.text("name") != null }
        if (isEvents(catalog)) return metas.map { m ->
            LiveChannel(
                m.text("id")!!, m.text("name")!!, m.text("poster"), genre = null, servers = emptyList(), catalog,
                LiveEvent(m.text("_timestamp")?.toLongOrNull(), m.text("_competition").orEmpty(), m.text("_isLive") == "true", m.text("_score")?.ifBlank { null }, m.text("_emoji") ?: "⚽"),
                playable = (m.text("_serverCount")?.toIntOrNull() ?: 0) > 0,
            )
        }
        val byId = metas.associateBy { it.text("id")!! }
        val all = VavooNames.group(metas.map { it.text("id")!! to it.text("name")!! })
            .filterNot { SEPARATOR.matches(it.name.trim()) } // Séparateurs de la liste, pas des chaînes.
            .map { g ->
                val variants = g.variants.map { byId.getValue(it.id) }
                LiveChannel(
                    g.variants.first().id, g.name,
                    logo = variants.firstNotNullOfOrNull { it.text("logo") ?: it.text("poster") },
                    genre = variants.firstNotNullOfOrNull { it.text("description") },
                    servers = g.variants.map { LiveServer(it.id, it.label, name = byId.getValue(it.id).text("name")!!) }, catalog,
                )
            }
        // Les chaînes connues (avec un logo) d'abord.
        return all.sortedBy { it.logo == null }
    }

    fun streams(answer: JsonElement?): List<LiveStream> = objects(answer, "streams").mapNotNull { s ->
        if (s.text("_isEmbed") == "true") return@mapNotNull null
        val title = s.text("title").orEmpty()
        // Relais du serveur : il pose lui-même les en-têtes.
        s.text("proxyUrl")?.let { return@mapNotNull LiveStream(title, it, emptyMap()) }
        val url = s.text("url") ?: return@mapNotNull null
        val origin = s.text("referer")?.let { ORIGIN.find(it)?.value }
        LiveStream(title, url, if (origin == null) emptyMap() else listOfNotNull(
            "Referer" to s.text("referer")!!, "Origin" to origin, s.text("userAgent")?.let { "User-Agent" to it },
        ).toMap())
    }

    /** Genres présents, le plus fourni d'abord. */
    fun genres(all: List<LiveChannel>): List<String> =
        all.mapNotNull { it.genre }.groupingBy { it }.eachCount().entries
            .sortedWith(compareByDescending<Map.Entry<String, Int>> { it.value }.thenBy { it.key }).map { it.key }

    /** Sans accents ni ponctuation ; les noms qui commencent par la recherche d'abord. */
    fun search(all: List<LiveChannel>, query: String): List<LiveChannel> {
        val wanted = VavooNames.groupKey(query).ifEmpty { return all }
        return all.filter { c -> (listOf(c.name) + c.servers.map { it.name }).any { wanted in VavooNames.groupKey(it) } }
            .sortedBy { !VavooNames.groupKey(it.name).startsWith(wanted) }
    }

    private fun saved(raw: String?): List<JsonObject> = parse(raw).let { it as? JsonArray }.orEmpty().filterIsInstance<JsonObject>()
    private fun mine(raw: String?) = saved(raw).filter { it.text("source") == "vavoo" && it.text("id") != null }

    /** Identifiants des serveurs favoris ; un favori vaut pour tous les serveurs de la chaîne. */
    fun favoriteIds(raw: String?): Set<String> = mine(raw).map { it.text("id")!! }.toSet()

    /** Nouvelle valeur de [KEY] après ajout ou retrait de [c]. */
    fun toggleFavorite(raw: String?, c: LiveChannel, now: Instant = Instant.now()): String {
        val keys = c.ids.map { "vavoo:$it" }
        val all = saved(raw)
        if (favoriteIds(raw).any { it in c.ids }) return JsonArray(all.filter { it.text("key") !in keys }).toString()
        return JsonArray(all + buildJsonObject {
            put("key", "vavoo:${c.id}")
            put("source", "vavoo")
            put("id", c.id)
            put("name", c.name)
            put("poster", c.logo)
            put("addedAt", iso(now))
            put("kind", "channel")
            put("catalogId", c.catalog)
        }).toString()
    }

    /** Listes d'où viennent les favoris. */
    fun favoriteCatalogs(raw: String?): List<String> = mine(raw).mapNotNull { it.text("catalogId") }.distinct()

    /** Favoris, le dernier ajouté d'abord, avec les serveurs de [all] ; une chaîne disparue garde le serveur retenu. */
    fun favorites(raw: String?, all: List<LiveChannel>): List<LiveChannel> = mine(raw).asReversed().map { f ->
        val id = f.text("id")!!
        all.firstOrNull { id in it.ids }
            ?: LiveChannel(id, f.text("name") ?: id, f.text("poster"), genre = null, listOf(LiveServer(id, "")), f.text("catalogId"))
    }.distinctBy { it.id }

    internal fun parse(raw: String?): JsonElement? = raw?.let { runCatching { Json.parseToJsonElement(it) }.getOrNull() }
    private fun objects(answer: JsonElement?, name: String) = ((answer as? JsonObject)?.get(name) as? JsonArray).orEmpty().filterIsInstance<JsonObject>()

    /** Champ simple, `null` s'il est absent ou vide. */
    private fun JsonObject.text(name: String): String? = (this[name] as? JsonPrimitive)?.contentOrNull?.ifEmpty { null }
}

/** TV en direct de la Main API. */
class LiveTv(private val api: MovixApi, private val vipKey: () -> String?) {
    suspend fun catalogs(vip: Boolean): List<LiveCatalog> = LiveRules.catalogs(get("manifest"), vip)

    /** Chaînes de [catalog] ; [favorites] : valeur de [LiveRules.KEY], pour la liste des favoris. */
    suspend fun channels(catalog: String, favorites: String?): List<LiveChannel> {
        if (catalog != LiveRules.FAVORITES) return LiveRules.channels(get("catalog/tv/$catalog"), catalog)
        val found = coroutineScope {
            LiveRules.favoriteCatalogs(favorites).map { id ->
                async {
                    // Une liste injoignable n'empêche pas de montrer ses favoris.
                    try { channels(id, null) } catch (e: CancellationException) { throw e } catch (_: Exception) { emptyList() }
                }
            }.awaitAll()
        }
        return LiveRules.favorites(favorites, found.flatten())
    }

    /** Vide : le serveur n'a pas de flux pour cette chaîne. */
    suspend fun streams(id: String): List<LiveStream> =
        LiveRules.streams(LiveRules.parse(api.getSource("api/livetv/stream/tv/$id", emptyMap(), vipKey())?.body))

    private suspend fun get(path: String): JsonElement =
        LiveRules.parse(api.getSource("api/livetv/$path", emptyMap())?.body) ?: throw IOException("livetv/$path illisible")
}
