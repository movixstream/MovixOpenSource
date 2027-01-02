package com.movix.tv.data.local

import com.movix.tv.data.tmdb.MediaItem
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
import java.time.ZoneOffset
import java.time.format.DateTimeFormatter

/** Étagères de « Ma liste » et leurs clés : le site ne nomme pas de la même façon les favoris des films et ceux des séries. */
enum class Shelf(private val movie: String, private val tv: String, private val collection: String?) {
    WATCHLIST("watchlist_movie", "watchlist_tv", "watchlist_collections"),
    FAVORITES("favorite_movie", "favorites_tv", "favorite_collections"),
    WATCHED("watched_movie", "watched_tv", null);

    fun key(type: String): String? = when (type) { "movie" -> movie; "tv" -> tv; else -> collection }
}

/** Titre rangé ; [type] : `movie`, `tv` ou `collection` (une saga). */
data class ShelfEntry(val id: Int, val type: String, val title: String, val poster: String?) {
    val key: String get() = "$type:$id"
}

fun MediaItem.toShelfEntry() = ShelfEntry(id, type.path, title, posterPath)

/** [id] : nombre ou texte selon l'écran du site qui a créé la liste, comparé en texte. */
data class CustomList(val id: String, val name: String, val items: List<ShelfEntry>) {
    operator fun contains(entry: ShelfEntry) = items.any { it.key == entry.key }
}

/**
 * Étagères et listes perso : mêmes clés et mêmes règles que le site (cas
 * communs : `tests/fixtures/listes.json`). Fonctions pures ; celles qui
 * changent quelque chose prennent la valeur de la clé et rendent la nouvelle.
 */
object Shelves {
    const val LISTS = "custom_lists"
    private val TYPES = listOf("movie", "tv", "collection")

    /** Titres d'une étagère, le dernier ajouté d'abord. */
    fun entries(values: Map<String, String>, shelf: Shelf): List<ShelfEntry> =
        TYPES.flatMap { type -> array(values[shelf.key(type)]).mapNotNull { e -> toEntry(e, type)?.let { text(e, "addedAt").orEmpty() to it } } }
            .sortedByDescending { it.first }.map { it.second }

    fun has(values: Map<String, String>, shelf: Shelf, entry: ShelfEntry): Boolean =
        array(values[shelf.key(entry.type)]).any { idOf(it) == entry.id }

    /** Ajoute en tête, ou retire. */
    fun toggle(raw: String?, entry: ShelfEntry, now: Instant = Instant.now()): String {
        val current = array(raw)
        val rest = current.filter { idOf(it) != entry.id }
        return JsonArray(if (rest.size < current.size) rest else listOf(saved(entry, now)) + rest).toString()
    }

    fun lists(raw: String?): List<CustomList> = array(raw).mapNotNull { l ->
        val items = ((l as? JsonObject)?.get("items") as? JsonArray).orEmpty()
        CustomList(
            listId(l) ?: return@mapNotNull null,
            text(l, "name").orEmpty(),
            items.mapNotNull { e -> text(e, "type")?.takeIf { it in TYPES }?.let { toEntry(e, it) } },
        )
    }

    fun toggleInList(raw: String?, id: String, entry: ShelfEntry, now: Instant = Instant.now()): String = edit(raw, id) { l ->
        val items = (l["items"] as? JsonArray).orEmpty()
        val rest = items.filterNot { text(it, "type") == entry.type && idOf(it) == entry.id }
        "items" to JsonArray(if (rest.size < items.size) rest else listOf(saved(entry, now)) + items)
    }

    /** Nouvelle liste, à la fin ; un nom vide ne change rien. */
    fun createList(raw: String?, name: String, entry: ShelfEntry?, now: Instant = Instant.now()): String =
        JsonArray(if (name.isBlank()) array(raw) else array(raw) + buildJsonObject {
            put("id", newListId(now))
            put("name", name.trim())
            put("items", JsonArray(listOfNotNull(entry?.let { saved(it, now) })))
            put("createdAt", iso(now))
        }).toString()

    fun newListId(now: Instant): String = now.toEpochMilli().toString()

    fun renameList(raw: String?, id: String, name: String): String =
        if (name.isBlank()) array(raw).toString() else edit(raw, id) { "name" to JsonPrimitive(name.trim()) }

    fun deleteList(raw: String?, id: String): String = JsonArray(array(raw).filter { listId(it) != id }).toString()

    /** Change un champ d'une liste ; ses autres champs et les autres listes restent tels quels, même abîmés. */
    private fun edit(raw: String?, id: String, change: (JsonObject) -> Pair<String, JsonElement>): String =
        JsonArray(array(raw).map { if (listId(it) == id) JsonObject(it as JsonObject + change(it)) else it }).toString()

    /** `null` : pas une liste lisible. */
    private fun listId(l: JsonElement): String? =
        text(l, "id")?.takeIf { ((l as JsonObject)["name"] as? JsonPrimitive)?.isString == true }

    private fun saved(e: ShelfEntry, now: Instant) = buildJsonObject {
        put("id", e.id)
        put("type", e.type)
        put("title", e.title)
        put("poster_path", e.poster)
        put("addedAt", iso(now))
    }

    private fun toEntry(e: JsonElement, type: String): ShelfEntry? = idOf(e)?.let { id ->
        ShelfEntry(id, type, text(e, "title")?.ifEmpty { null } ?: text(e, "name").orEmpty(), text(e, "poster_path")?.ifEmpty { null })
    }

    /** Le site garde parfois un simple numéro. */
    private fun idOf(e: JsonElement): Int? = (if (e is JsonObject) text(e, "id") else (e as? JsonPrimitive)?.contentOrNull)?.toIntOrNull()?.takeIf { it != 0 }

    private fun text(e: JsonElement, name: String): String? = ((e as? JsonObject)?.get(name) as? JsonPrimitive)?.takeIf { it !is JsonNull }?.contentOrNull

    private fun array(raw: String?): JsonArray =
        raw?.let { runCatching { Json.parseToJsonElement(it) }.getOrNull() } as? JsonArray ?: JsonArray(emptyList())
}

/** Date comme l'écrit le site (`toISOString`), toujours avec les millisecondes : elles se comparent en texte. */
internal fun iso(at: Instant): String = ISO.format(at)
private val ISO: DateTimeFormatter = DateTimeFormatter.ofPattern("yyyy-MM-dd'T'HH:mm:ss.SSS'Z'").withZone(ZoneOffset.UTC)
