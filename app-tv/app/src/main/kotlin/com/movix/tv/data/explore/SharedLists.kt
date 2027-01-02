package com.movix.tv.data.explore

import com.movix.tv.data.local.ShelfEntry
import com.movix.tv.data.movix.MovixApi
import com.movix.tv.data.tmdb.MediaItem
import com.movix.tv.data.tmdb.MediaType
import java.io.IOException
import java.text.Normalizer
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.jsonObject

/** Liste perso publiée par un membre (`sharedListsRoutes.js`) ; partager demande la vérification du site, absente ici. */
data class SharedList(
    val code: String,
    val name: String,
    val author: String,
    val avatar: String?,
    val likes: Int,
    val items: List<ShelfEntry>,
) {
    /** Films et séries, une fois chacun ; les sagas n'ont pas de fiche ici. */
    val titles: List<MediaItem>
        get() = items.filter { it.type != "collection" }.distinctBy { it.key }
            .map { MediaItem(it.id, if (it.type == "movie") MediaType.MOVIE else MediaType.TV, it.title, it.poster, null, "", null, null) }

    companion object {
        // Contenu écrit par d'autres membres : seules les affiches de TMDB et les avatars de Movix sont chargés.
        private val POSTER = Regex("""/[\w-]+\.(jpg|jpeg|png|webp|svg)""")
        private val AVATAR = Regex("""/avatars/[^"\\<>?#]+\.(png|jpg|jpeg|webp|gif|svg)""", RegexOption.IGNORE_CASE)
        private val CODE = Regex("""[A-Za-z0-9_-]{4,32}""")
        private val LINK = Regex("""/list/([A-Za-z0-9_-]+)""")
        private val MARKS = Regex("""\p{Mn}+""")

        private fun text(e: JsonElement?): String? = (e as? JsonPrimitive)?.takeIf { it.isString }?.content
        private fun number(e: JsonElement?): Int? = (e as? JsonPrimitive)?.contentOrNull?.toDoubleOrNull()?.toInt()?.takeIf { it != 0 }
        private fun poster(e: JsonElement?) = text(e)?.takeIf { POSTER.matches(it) }
        private fun avatar(e: JsonElement?) = text(e)?.takeIf { AVATAR.matches(it) && ".." !in it && it.none(Char::isSurrogate) }

        fun of(r: JsonObject): SharedList? = SharedList(
            code = (r["shareCode"] as? JsonPrimitive)?.contentOrNull?.ifEmpty { null } ?: return null,
            name = text(r["listName"]).orEmpty(),
            author = text(r["username"]).orEmpty(),
            avatar = avatar(r["avatar"]),
            likes = number(r["likesCount"]) ?: 0,
            items = (r["items"] as? JsonArray).orEmpty().filterIsInstance<JsonObject>().mapNotNull { x ->
                ShelfEntry(
                    number(x["id"]) ?: return@mapNotNull null,
                    text(x["type"])?.takeIf { it == "movie" || it == "tv" || it == "collection" } ?: return@mapNotNull null,
                    text(x["title"])?.ifEmpty { null } ?: text(x["name"]).orEmpty(),
                    poster(x["poster_path"]),
                )
            },
        )

        private fun fold(s: String) = MARKS.replace(Normalizer.normalize(s.lowercase(), Normalizer.Form.NFD), "").trim()

        /** Par nom de liste ou par membre. */
        fun matching(all: List<SharedList>, query: String): List<SharedList> {
            val q = fold(query)
            return all.filter { q in fold(it.name) || q in fold(it.author) }
        }

        /** Code dans ce qui est tapé : le code seul, ou l'adresse `…/list/<code>`. */
        fun codeIn(text: String): String? {
            val raw = text.trim()
            return (if ('/' in raw) LINK.find(raw)?.groupValues?.get(1) else raw)?.takeIf { CODE.matches(it) }
        }
    }
}

class SharedLists(private val movix: MovixApi, private val json: Json) {
    private suspend fun get(path: String, query: Map<String, String> = emptyMap()): JsonObject =
        json.parseToJsonElement(movix.getSource(path, query)?.body?.ifEmpty { null } ?: throw IOException("$path absent")).jsonObject

    /** Les plus récentes d'abord ; une liste vide n'est pas montrée. */
    suspend fun all(): List<SharedList> = (get("api/shared-lists/catalog", mapOf("limit" to "60"))["lists"] as? JsonArray).orEmpty()
        .filterIsInstance<JsonObject>().mapNotNull(SharedList::of).filter { it.items.isNotEmpty() }.distinctBy { it.code }

    /** [code] : validé par [SharedList.codeIn]. */
    suspend fun one(code: String): SharedList = SharedList.of(get("api/shared-lists/list/$code")) ?: throw IOException("liste illisible")
}
