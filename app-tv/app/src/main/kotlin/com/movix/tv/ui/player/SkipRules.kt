package com.movix.tv.ui.player

import kotlin.math.abs
import kotlin.math.max
import kotlin.math.min
import kotlin.math.roundToInt
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.booleanOrNull
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.doubleOrNull

/** Que faire d'un passage : rien, un bouton « Passer », ou le sauter tout seul. */
enum class SkipMode {
    OFF, BUTTON, AUTO;

    companion object {
        fun of(name: String?): SkipMode? = entries.firstOrNull { it.name.lowercase() == name }
    }
}

private fun JsonElement?.obj(name: String) = (this as? JsonObject)?.get(name)
private fun JsonElement?.list() = (this as? JsonArray).orEmpty()
private fun JsonElement?.string() = (this as? JsonPrimitive)?.contentOrNull
private fun JsonElement?.number() = (this as? JsonPrimitive)?.doubleOrNull
private fun JsonElement?.flag() = (this as? JsonPrimitive)?.booleanOrNull

/**
 * Choix faits sur le site (« Passer l'intro ») et reçus du compte. Lus
 * seulement : la télé ne les modifie pas. Même règle que `skipSegmentPrefs.ts`
 * et `segmentConsensus.ts`, avec les mêmes cas (`tests/fixtures/passer.json`).
 */
class SkipSettings private constructor(root: JsonElement?) {
    private val general = SkipMode.of(root.obj("mode").string()) ?: SkipMode.BUTTON
    private val types = SegmentKind.entries.associateWith { kind ->
        val type = root.obj("types").obj(kind.name.lowercase())
        if (type.obj("enabled").flag() == false) SkipMode.OFF else SkipMode.of(type.obj("mode").string())
    }
    private val order = known(root, "providerOrder").let { it + PROVIDERS.filter { id -> id !in it } }
    private val enabled = known(root, "enabledProviders").ifEmpty { PROVIDERS }
    val minConfidence = root.obj("minConfidence").number()?.coerceIn(0.0, 1.0) ?: 0.4
    val minSources = root.obj("minSources").number()?.coerceIn(1.0, PROVIDERS.size.toDouble())?.roundToInt() ?: 1

    /** Secondes entre le début du passage et le bouton. */
    private val promptDelay = root.obj("promptDelay").number()?.coerceIn(0.0, 10.0) ?: 0.0

    /** Secondes ajoutées à la fin du passage ; négatif : saute moins loin. */
    val endOffset = root.obj("endOffset").number()?.coerceIn(-10.0, 10.0) ?: 0.0

    /** Propositions de la communauté pas encore adoptées, traitées comme les autres. */
    val trustPending = root.obj("trustPendingProposals").flag() == true

    /** Passages tracés sur la barre de progression. */
    val showMarkers = root.obj("showMarkers").flag() != false
    private val colors = SegmentKind.entries.associateWith { kind -> hex(root.obj("colors").obj(kind.name.lowercase()).string()) ?: kind.color }

    /** Couleur choisie sur le site, sinon celle du type. */
    fun color(kind: SegmentKind): Long = colors.getValue(kind)

    /** Un mode général « rien » l'emporte sur le choix de chaque type. */
    fun mode(kind: SegmentKind): SkipMode = if (general == SkipMode.OFF) SkipMode.OFF else types[kind] ?: general

    /** Bouton « Passer » à montrer à [positionMs]. */
    fun offers(s: Segment, positionMs: Long): Boolean = mode(s.kind) == SkipMode.BUTTON && positionMs >= s.range.first + promptDelay * 1000

    val allOff: Boolean get() = SegmentKind.entries.all { mode(it) == SkipMode.OFF }

    fun allows(source: String) = source == COMMUNITY || source in enabled
    fun rank(source: String) = if (source == COMMUNITY) -1 else order.indexOf(source)

    companion object {
        const val KEY = "playerSkipSegments"

        /** Base de la communauté Movix : ni réglable ni classable, toujours la première. */
        private const val COMMUNITY = "movix"
        private val PROVIDERS = listOf("skipdb", "introdb", "theintrodb", "aniskip")

        private fun known(root: JsonElement?, field: String) = root.obj(field).list().mapNotNull { it.string() }.filter { it in PROVIDERS }.distinct()

        /** « #abc », « aabbcc » ou « #AABBCC », comme `normalizeHexColor` du site. */
        private fun hex(value: String?): Long? {
            val digits = value?.trim()?.removePrefix("#")?.takeIf { v -> (v.length == 3 || v.length == 6) && v.all { it.isDigit() || it.lowercaseChar() in 'a'..'f' } } ?: return null
            return 0xFF000000 or (if (digits.length == 3) digits.map { "$it$it" }.joinToString("") else digits).toLong(16)
        }

        /** Une valeur absente ou illisible garde le choix par défaut. */
        fun of(stored: String?) = SkipSettings(stored?.let { runCatching { Json.parseToJsonElement(it) }.getOrNull() })
    }
}

object SkipRules {
    private class Candidate(val source: String, val start: Double, val end: Double, val confidence: Double)
    private data class Ranked(val kind: SegmentKind, val start: Double, val end: Double, val confidence: Double, val sources: Int) {
        val length get() = end - start
        fun overlap(o: Ranked) = max(0.0, min(end, o.end) - max(start, o.start))
    }

    // Tolérances du serveur (`mediaSegments/constants.js`), en secondes.
    private const val START_TOLERANCE = 3.0
    private const val END_TOLERANCE = 6.0
    private const val DUPLICATE_RATIO = 0.6

    /** Plus court, le reste d'un passage rogné ne mérite pas un bouton. */
    private const val MIN_KEPT = 3.0

    /**
     * Passages de la réponse `api/segments` selon les choix de la personne,
     * jamais deux au même instant ; un type coupé n'y est pas.
     */
    fun segments(root: JsonObject, durationSec: Double, settings: SkipSettings): List<Segment> {
        if (durationSec <= 0) return emptyList()
        val agreed = withoutOverlap(root["segments"].list().mapNotNull { agreed(it, durationSec, settings) })
        val pending = if (settings.trustPending) root["community"].list().mapNotNull { proposal(it, durationSec, settings) } else emptyList()
        return (if (pending.isEmpty()) agreed else withoutOverlap(agreed + pending))
            .filter { it.start >= 0 && it.end > it.start && it.end <= durationSec + 1 && settings.mode(it.kind) != SkipMode.OFF }
            .map { Segment(it.kind, (it.start * 1000).toLong() until (it.end * 1000).toLong()) }
    }

    /** Bornes sur lesquelles s'accordent les bases permises, la préférée en tête. */
    private fun agreed(raw: JsonElement, duration: Double, settings: SkipSettings): Ranked? {
        val kind = raw.obj("type").string()?.let(SegmentKind::of) ?: return null
        val pool = raw.obj("candidates").list().mapNotNull { c ->
            val source = c.obj("source").string()?.takeIf(settings::allows) ?: return@mapNotNull null
            Candidate(source, c.obj("start").number() ?: return@mapNotNull null, c.obj("end").number() ?: return@mapNotNull null, c.obj("confidence").number() ?: 0.0)
        }
        val leader = pool.minWithOrNull(compareBy<Candidate> { settings.rank(it.source) }.thenByDescending { it.confidence }) ?: return null
        val group = pool.filter { abs(it.start - leader.start) <= START_TOLERANCE && abs(it.end - leader.end) <= END_TOLERANCE }
        val sources = group.distinctBy { it.source }.size
        val confidence = min(1.0, group.maxOf { it.confidence } + 0.15 * (sources - 1))
        if (sources < settings.minSources || confidence < settings.minConfidence) return null
        return bounded(kind, median(group.map { it.start }), median(group.map { it.end }), duration, settings, confidence, sources)
    }

    /** Proposition pas encore adoptée ; sa confiance reste sous celle d'un vrai passage. */
    private fun proposal(raw: JsonElement, duration: Double, settings: SkipSettings): Ranked? {
        if (raw.obj("adopted").flag() == true) return null
        val kind = raw.obj("type").string()?.let(SegmentKind::of) ?: return null
        val start = raw.obj("startMs").number() ?: return null
        val end = raw.obj("endMs").number() ?: return null
        val confidence = min(0.3, 0.15 + 0.03 * max(0.0, raw.obj("score").number() ?: 0.0))
        return bounded(kind, start / 1000, end / 1000, duration, settings, confidence, 1)
    }

    private fun bounded(kind: SegmentKind, start: Double, end: Double, duration: Double, settings: SkipSettings, confidence: Double, sources: Int) =
        Ranked(kind, start, min(duration, max(start + 1, end + settings.endOffset)), confidence, sources)

    /**
     * Le plus sûr d'abord. Un autre nom du même passage est retiré ; un passage
     * qui déborde est réduit à son plus grand morceau libre.
     */
    private fun withoutOverlap(list: List<Ranked>): List<Ranked> {
        val kept = ArrayList<Ranked>()
        for (s in list.sortedWith(compareByDescending<Ranked> { it.confidence }.thenByDescending { it.sources }.thenBy { it.start })) {
            if (s.length <= 0) continue
            val others = kept.filter { s.overlap(it) > 0 }.sortedBy { it.start }
            if (others.isEmpty()) { kept += s; continue }
            if (others.sumOf(s::overlap) / min(s.length, others.minOf { it.length }) >= DUPLICATE_RATIO) continue
            val free = (listOf(s.start) + others.map { it.end }).zip(others.map { it.start } + s.end) { from, to -> s.copy(start = from, end = to) }
            free.maxBy { it.length }.takeIf { it.length >= MIN_KEPT }?.let { kept += it }
        }
        return kept.sortedBy { it.start }
    }

    private fun median(values: List<Double>): Double = values.sorted().let { (it[(it.size - 1) / 2] + it[it.size / 2]) / 2 }
}
