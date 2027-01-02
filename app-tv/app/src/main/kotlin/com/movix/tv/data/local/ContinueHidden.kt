package com.movix.tv.data.local

import com.movix.tv.data.tmdb.MediaType
import kotlinx.serialization.json.Json
import java.time.Instant

/**
 * Titres retirés de « Reprendre » sur cette télé, par profil relié : `movie:7`
 * ou `tv:7` → date du retrait. Le titre revient s'il est relu après, comme sur
 * le site (`DELETE /api/history/continue/:type/:id`).
 */
object ContinueHidden {
    /** Au-delà, les plus anciens retraits sont oubliés. */
    private const val MAX = 200

    fun key(profileId: String?) = TvKeys.CONTINUE_HIDDEN + profileId?.let { "_$it" }.orEmpty()

    fun read(values: Map<String, String>, profileId: String?): Map<String, String> =
        values[key(profileId)]?.let { runCatching { Json.decodeFromString<Map<String, String>>(it) }.getOrNull() }.orEmpty()

    /** Nouvelle valeur de [key] avec le titre retiré à [now]. */
    fun hide(values: Map<String, String>, profileId: String?, type: MediaType, id: Int, now: Instant = Instant.now()): String {
        val all = read(values, profileId) + ("${type.path}:$id" to now.toString())
        return Json.encodeToString(all.entries.sortedByDescending { it.value }.take(MAX).associate { it.key to it.value })
    }

    /** Retiré, et pas relu depuis. */
    fun isHidden(hidden: Map<String, String>, type: MediaType, id: Int, watchedAt: String): Boolean {
        val at = hidden["${type.path}:$id"]?.let(::instant) ?: return false
        return instant(watchedAt)?.isAfter(at) != true
    }

    private fun instant(s: String): Instant? = runCatching { Instant.parse(s) }.getOrNull()
}
