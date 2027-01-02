package com.movix.tv.data.local

import kotlinx.serialization.Serializable
import kotlinx.serialization.json.Json

/** Réglage anti-spoiler du site (`anti_spoiler`), suivi d'un appareil à l'autre. */
@Serializable
data class AntiSpoiler(
    val enabled: Boolean = false,
    val seasonImages: Boolean = false,
    val episodeNames: Boolean = false,
    val episodeImages: Boolean = false,
    val episodeOverviews: Boolean = false,
    val nextEpisodeInfo: Boolean = false,
) {
    /** Ce détail d'un épisode est à cacher : réglage allumé, et épisode pas encore vu ([watched] : « S1E2 »…). */
    fun hides(what: Boolean, watched: Set<String>, season: Int, episode: Int): Boolean =
        enabled && what && "S${season}E$episode" !in watched

    /** Allumé d'un geste : tout est masqué si rien n'était choisi. */
    fun toggled(): AntiSpoiler {
        val none = !enabled && !episodeNames && !episodeImages && !episodeOverviews
        return if (none) copy(enabled = true, episodeNames = true, episodeImages = true, episodeOverviews = true, nextEpisodeInfo = true)
        else copy(enabled = !enabled)
    }

    fun encoded(): String = json.encodeToString(serializer(), this)

    companion object {
        const val KEY = "anti_spoiler"
        private val json = Json { ignoreUnknownKeys = true; encodeDefaults = true; coerceInputValues = true }

        fun read(values: Map<String, String>): AntiSpoiler =
            values[KEY]?.let { runCatching { json.decodeFromString(serializer(), it) }.getOrNull() } ?: AntiSpoiler()
    }
}
