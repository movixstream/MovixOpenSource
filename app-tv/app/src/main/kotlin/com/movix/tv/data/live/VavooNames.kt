package com.movix.tv.data.live

import java.text.Normalizer
import java.util.Locale

/** Un serveur d'une chaîne, lu dans son nom (« TF1 FHD (7) »). */
class VavooVariant(val id: String, val server: String, val quality: String, val rank: Int, val backup: Boolean, val limited: Boolean) {
    /** « FHD · #7 » : définition, puis numéro ; vide si le nom ne dit rien. */
    val label: String get() = listOf(if (quality == VavooNames.STANDARD) "" else quality, if (server.isEmpty()) "" else "#" + server.uppercase(Locale.ROOT)).filter { it.isNotEmpty() }.joinToString(" · ")
}

class VavooGroup(val name: String, val variants: List<VavooVariant>)

/** Réunion des serveurs d'une même chaîne : port de `src/utils/vavooChannelGroups.ts` (mêmes expressions, mêmes rangs). */
object VavooNames {
    const val STANDARD = "Standard"

    private const val QUALITY = "ULTRA\\s+4K|4K\\s+ULTRA|FULL\\s*HD|FHD\\+?|UHD|4K|HD\\+?|HD|SD|\\d{3,4}P"
    private fun suffix(pattern: String) = Regex("\\s+$pattern\\s*$", RegexOption.IGNORE_CASE)
    // Serveur en fin de nom : « .b » (ancien Vavoo) ou « (7) » (geil.to).
    private val SERVER = suffix("(?:\\.([a-z0-9]+)|\\((\\d{1,3})\\))")
    private val QUALITIES = listOf(suffix("\\(($QUALITY)\\)"), suffix("($QUALITY)"))
    private val BACKUP = suffix("\\(BACKUP\\)")
    private val LIMITED = listOf("\\[LIVE DURING EVENTS ONLY\\]", "\\(MATCH TIME\\)", "\\[NOT 24/7\\]", "\\[GEO-BLOCKED\\]").map(::suffix)
    private val SPACES = Regex("\\s+")
    private val MARKS = Regex("\\p{Mn}+")
    private val OTHER = Regex("[^\\p{L}\\p{N}]+")

    /** Le meilleur serveur d'abord ; l'ordre des chaînes est celui de la liste. */
    fun group(channels: List<Pair<String, String>>): List<VavooGroup> {
        val names = HashMap<String, String>()
        val groups = LinkedHashMap<String, LinkedHashMap<String, VavooVariant>>()
        for ((id, name) in channels) {
            val (display, variant) = parse(id, name)
            val key = groupKey(display).ifEmpty { groupKey(name) }.ifEmpty { id }
            names.putIfAbsent(key, display)
            groups.getOrPut(key, ::LinkedHashMap).putIfAbsent(id, variant)
        }
        return groups.map { (key, variants) -> VavooGroup(names.getValue(key), variants.values.sortedWith(BEST)) }
    }

    /** Sans accents, espaces ni ponctuation ; le plus reste, il fait partie des marques (CANAL+). */
    fun groupKey(name: String): String = Normalizer.normalize(name, Normalizer.Form.NFD).replace(MARKS, "")
        .uppercase(Locale.FRANCE).replace("&", "ET").replace("+", "PLUS").replace(OTHER, "")

    private fun parse(id: String, name: String): Pair<String, VavooVariant> {
        val original = name.trim()
        var rest = original
        var server = ""
        var quality = STANDARD to 40
        var backup = false
        var limited = false
        fun cut(pattern: Regex): MatchResult? = pattern.find(rest)?.also { rest = rest.substring(0, it.range.first).trim() }
        cut(SERVER)?.let { server = (it.groupValues[1].ifEmpty { it.groupValues[2] }).lowercase(Locale.ROOT) }
        // Les mentions se suivent dans n'importe quel ordre : on en retire tant qu'il y en a.
        while (true) {
            if (cut(BACKUP) != null) backup = true
            else if (LIMITED.any { cut(it) != null }) limited = true
            else quality = quality(QUALITIES.firstNotNullOfOrNull(::cut)?.groupValues?.get(1) ?: break)
        }
        return rest.replace(SPACES, " ").ifEmpty { original } to VavooVariant(id, server, quality.first, quality.second, backup, limited)
    }

    private fun quality(raw: String): Pair<String, Int> {
        val name = raw.uppercase(Locale.ROOT).replace(SPACES, " ")
        return when (name) {
            "ULTRA 4K", "4K ULTRA", "4K" -> "4K" to 100
            "UHD" -> "UHD" to 90
            "FULL HD", "FULLHD" -> "FHD" to 82
            "FHD+" -> "FHD+" to 82
            "FHD" -> "FHD" to 80
            "HD+" -> "HD+" to 70
            "HD" -> "HD" to 60
            "SD" -> "SD" to 20
            else -> {
                val lines = name.removeSuffix("P").toInt()
                "${lines}p" to when { lines >= 2160 -> 100; lines >= 1080 -> 80; lines >= 720 -> 60; else -> 20 }
            }
        }
    }

    private val BEST = compareByDescending<VavooVariant> { it.rank }.thenBy { it.backup }.thenBy { it.limited }
        // Sans serveur, puis les numéros dans l'ordre, puis les lettres.
        .thenBy { if (it.server.isEmpty()) -1 else it.server.toIntOrNull() ?: Int.MAX_VALUE }.thenBy { it.server }
}
