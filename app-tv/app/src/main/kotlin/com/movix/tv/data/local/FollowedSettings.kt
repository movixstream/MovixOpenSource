package com.movix.tv.data.local

import kotlinx.serialization.Serializable
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.booleanOrNull
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.doubleOrNull
import kotlinx.serialization.json.jsonObject
import kotlin.math.roundToInt

/**
 * Réglages de la télé qui suivent le compte, rangés dans le profil sous les
 * clés du site. `null` : inconnu. Fonctions pures, mêmes règles que
 * `followed.ts` de LG (cas communs : `tests/fixtures/reglages.json`).
 */
@Serializable
data class FollowedSettings(
    val language: String? = null,
    val autoplay: Boolean? = null,
    /** Secondes avant l'écran de veille ; 0 = coupé. */
    val saver: Int? = null,
    val subtitles: SubtitleStyle? = null,
    val quality: String? = null,
    /** « VO » n'existe pas sur le site : elle n'y est pas écrite. */
    val version: String? = null,
    val partyName: String? = null,
) {
    companion object {
        private const val LANGUAGE = "user_language"
        private const val AUTOPLAY = "playerAutoNextEpisodePref"
        private const val SAVER = "screensaver_enabled"
        private const val SAVER_SECONDS = "screensaver_timeout"
        private const val SUBTITLES = "subtitleStyle"
        private const val SOURCES = "settings_source_priority_prefs"
        private const val PARTY_NAME = "watchPartyNickname"

        /** Clés du profil concernées. */
        val KEYS = setOf(LANGUAGE, AUTOPLAY, SAVER, SAVER_SECONDS, SUBTITLES, SOURCES, PARTY_NAME)

        val TV_DEFAULTS = FollowedSettings(autoplay = true, saver = 300, subtitles = SubtitleStyle(), quality = "manual", version = "VF")
        private val SITE_DEFAULTS = TV_DEFAULTS.copy(saver = 0, subtitles = SubtitleStyle(background = 40))

        /** Sources quand le compte n'a rien : le site ignore l'objet si une liste manque, et complète celles qui sont vides. */
        private const val NO_SOURCES = """{"version":5,"categories":{"moviesTv":{"qualitySort":"manual","sourceOrder":[],"hosterOrder":[],"languageOrder":[],"overrides":{},"pinnedSource":null,"pinnedHoster":null,"pinnedLanguage":null},"anime":{"languageOrder":[],"hosterOrder":[],"overrides":{},"pinnedLanguage":null,"pinnedHoster":null}},"customHosters":[],"patternOverrides":{},"updatedAt":0}"""

        private fun parse(raw: String?): JsonObject? = raw?.let { runCatching { Json.parseToJsonElement(it) as? JsonObject }.getOrNull() }
        private fun JsonObject.value(name: String) = get(name) as? JsonPrimitive
        private fun JsonObject.text(name: String) = value(name)?.contentOrNull
        private fun JsonObject.number(name: String) = value(name)?.takeIf { !it.isString }?.doubleOrNull

        /** Polices du site sans équivalent ici : la plus proche. */
        private fun font(site: String?) = when (site) {
            "arial", "verdana", "trebuchet", "tahoma" -> "system"
            in SubtitleStyle.FONTS -> if (site == "system") "standard" else site!!
            else -> "standard"
        }

        private fun readSubtitles(s: JsonObject): SubtitleStyle {
            val hex = s.text("color")?.lowercase()?.takeIf(SubtitleStyle::isHex) ?: "#ffffff"
            return SubtitleStyle(
                size = if (s.text("fontSizeMode") == "auto") 100 else ((s.number("fontSizePx") ?: 24.0) / 24 * 100).roundToInt(),
                color = SubtitleStyle.COLORS.keys.firstOrNull { SubtitleStyle.hex(it) == hex } ?: hex,
                background = if (s.value("backgroundEnabled")?.booleanOrNull == false) 0 else ((s.number("backgroundOpacity") ?: 0.4) * 100).roundToInt(),
                // À mi-chemin entre les deux hauteurs que la télé propose.
                position = if ((s.number("bottomOffsetPx") ?: 96.0) >= 158) "raised" else "bottom",
                outline = s.text("edgeStyle") == "outline",
                font = font(s.text("fontFamily")),
            )
        }

        /** Seuls les champs qui changent ce que la télé montre sont réécrits. */
        private fun writeSubtitles(old: JsonObject?, next: SubtitleStyle): JsonObject {
            val now = old?.let(::readSubtitles)
            val s = LinkedHashMap<String, JsonElement>(old ?: mapOf("version" to JsonPrimitive(3)))
            if (now?.size != next.size) {
                s["fontSizeMode"] = JsonPrimitive("manual")
                s["fontSizePx"] = JsonPrimitive((next.size * 24 / 100.0).roundToInt())
            }
            if (now?.color != next.color) s["color"] = JsonPrimitive(SubtitleStyle.hex(next.color))
            if (now?.background != next.background) {
                s["backgroundEnabled"] = JsonPrimitive(next.background > 0)
                if (next.background > 0) s["backgroundOpacity"] = JsonPrimitive(next.background / 100.0)
            }
            if (now?.position != next.position) s["bottomOffsetPx"] = JsonPrimitive(if (next.position == "raised") 220 else 96)
            if (now?.outline != next.outline) s["edgeStyle"] = JsonPrimitive(if (next.outline) "outline" else "none")
            if (now?.font != next.font) s["fontFamily"] = JsonPrimitive(if (next.font == "system") "arial" else next.font)
            return JsonObject(s)
        }

        private fun sourcesVersion(s: JsonObject?) = s?.number("version") ?: 0.0
        private fun JsonObject.movies() = (get("categories") as? JsonObject)?.get("moviesTv") as? JsonObject

        /** Sources lisibles par l'appli ; `null` : rien, ou un format plus récent. */
        private fun sources(raw: String?): JsonObject? =
            parse(raw)?.takeIf { sourcesVersion(it) in 1.0..5.0 && it.movies() != null && (it["categories"] as JsonObject)["anime"] is JsonObject }

        private fun order(movies: JsonObject): List<JsonObject> = (movies["languageOrder"] as? JsonArray)?.filterIsInstance<JsonObject>().orEmpty()

        /** Réglages que le compte connaît ; absent : la télé garde le sien. */
        fun read(account: Map<String, String>): FollowedSettings {
            val movies = sources(account[SOURCES])?.movies()
            val first = movies?.let(::order)?.firstOrNull { it.value("enabled")?.booleanOrNull == true && it.text("id") in listOf("vf", "vostfr") }
            return FollowedSettings(
                language = account[LANGUAGE]?.takeIf { it == "fr" || it == "en" },
                autoplay = account[AUTOPLAY]?.toBooleanStrictOrNull(),
                saver = account[SAVER]?.let { if (it == "true") account[SAVER_SECONDS]?.toIntOrNull()?.takeIf { s -> s > 0 } ?: 60 else 0 },
                subtitles = parse(account[SUBTITLES])?.let(::readSubtitles),
                quality = movies?.text("qualitySort")?.takeIf { it in PlaybackPrefs.QUALITIES },
                version = first?.text("id")?.uppercase(),
                partyName = account[PARTY_NAME]?.takeIf { it.isNotBlank() },
            )
        }

        /** Clés du compte à réécrire pour y porter [change]. */
        fun write(account: Map<String, String>, change: FollowedSettings): Map<String, String> = buildMap {
            val now = read(account)
            change.language?.takeIf { it != now.language }?.let { put(LANGUAGE, it) }
            change.autoplay?.takeIf { it != now.autoplay }?.let { put(AUTOPLAY, it.toString()) }
            change.saver?.takeIf { it != now.saver }?.let {
                put(SAVER, (it > 0).toString())
                if (it > 0) put(SAVER_SECONDS, it.toString())
            }
            change.subtitles?.takeIf { it != now.subtitles }?.let { put(SUBTITLES, writeSubtitles(parse(account[SUBTITLES]), it).toString()) }
            change.partyName?.takeIf { it != now.partyName }?.let { put(PARTY_NAME, it) }
            val quality = change.quality?.takeIf { it != now.quality }
            val version = change.version?.takeIf { it != now.version && it != "VO" }?.lowercase()
            // Format plus récent que l'appli : jamais modifié.
            if ((quality == null && version == null) || sourcesVersion(parse(account[SOURCES])) > 5) return@buildMap
            val old = sources(account[SOURCES]) ?: Json.parseToJsonElement(NO_SOURCES).jsonObject
            val movies = LinkedHashMap<String, JsonElement>(old.movies()!!)
            if (quality != null) movies["qualitySort"] = JsonPrimitive(quality)
            if (version != null) {
                val top = JsonObject(mapOf("id" to JsonPrimitive(version), "enabled" to JsonPrimitive(true)))
                movies["languageOrder"] = JsonArray(listOf(top) + order(old.movies()!!).filter { it.text("id") != version })
                // Comme sur le site quand on reclasse la liste à la main.
                movies["pinnedLanguage"] = JsonNull
            }
            val categories = JsonObject(old.getValue("categories").jsonObject + ("moviesTv" to JsonObject(movies)))
            put(SOURCES, JsonObject(old + ("categories" to categories)).toString())
        }

        /**
         * Première synchronisation d'un profil : un vrai choix du compte gagne ;
         * s'il n'a rien, ou la valeur d'origine du site, le vrai choix de la
         * télé y est écrit. [pending] : clés déjà changées sur la télé.
         */
        fun first(account: Map<String, String>, tv: FollowedSettings, pending: Set<String>): Map<String, String> {
            val now = read(account)
            fun <T> kept(field: (FollowedSettings) -> T?, vararg keys: String): T? = field(tv)?.takeIf {
                it != field(TV_DEFAULTS) && (field(now) == null || field(now) == field(SITE_DEFAULTS)) && keys.none(pending::contains)
            }
            return write(
                account,
                FollowedSettings(
                    language = kept({ it.language }, LANGUAGE),
                    autoplay = kept({ it.autoplay }, AUTOPLAY),
                    saver = kept({ it.saver }, SAVER, SAVER_SECONDS),
                    subtitles = kept({ it.subtitles }, SUBTITLES),
                    quality = kept({ it.quality }, SOURCES),
                    version = kept({ it.version }, SOURCES),
                    partyName = kept({ it.partyName }, PARTY_NAME),
                ),
            )
        }
    }
}
