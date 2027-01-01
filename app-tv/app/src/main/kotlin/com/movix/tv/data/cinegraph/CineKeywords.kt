package com.movix.tv.data.cinegraph

import kotlinx.serialization.Serializable

/**
 * Mots-clés TMDB : ceux qui ne disent rien de l'histoire, et les libellés
 * français des autres (TMDB ne les traduit pas). Listes du site, exportées
 * par `scripts/export-keywords.py`.
 */
@Serializable
class CineKeywords(private val ignored: Set<String> = emptySet(), private val fr: Map<String, String> = emptyMap()) {
    /** Production, source, ton ou genre répété. */
    fun isMeta(name: String): Boolean {
        val key = name.trim().lowercase()
        return key.isEmpty() || key.startsWith("based on ") || key.startsWith("inspired by ") || key.endsWith(" adaptation") || key in ignored
    }

    fun label(name: String, language: String): String {
        val trimmed = name.trim()
        if (!language.lowercase().startsWith("fr")) return trimmed
        val key = trimmed.lowercase()
        fr[key]?.let { return it }
        DECADE.matchEntire(key)?.let { return "années ${it.groupValues[1]}" }
        val century = CENTURY.matchEntire(key)?.groupValues?.get(1)?.toInt()?.takeIf { it in 1..21 } ?: return trimmed
        return if (century == 1) "Ier siècle" else "${"X".repeat(century / 10)}${UNITS[century % 10]}e siècle"
    }
}

// Hors de la classe : un `companion` privé rendrait son décodage impossible depuis un autre paquet.
private val DECADE = Regex("""(\d{3}0)s""")
private val CENTURY = Regex("""(\d{1,2})(?:st|nd|rd|th) century""")
private val UNITS = listOf("", "I", "II", "III", "IV", "V", "VI", "VII", "VIII", "IX")
