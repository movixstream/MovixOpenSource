package com.movix.tv.data.local

import kotlinx.serialization.Serializable
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject
import kotlin.math.roundToInt

/**
 * Réglages d'interface de la télé, rangés dans [LocalStore]. Un réglage absent
 * vaut sa valeur par défaut. Avec un compte relié, ceux de [FollowedSettings]
 * viennent du compte ; ces clés gardent alors le choix fait sans compte.
 */
object UiKeys {
    /** Langue de l'appli et des titres : "fr" ou "en" ; absente : celle de la télé. [FOLLOW_TV] : choisie, même si le compte en a une autre. */
    const val LANGUAGE = "movix_tv_language"
    const val FOLLOW_TV = "tv"
    /** Couleur d'accent : [AccentColor.id]. */
    const val ACCENT = "movix_tv_accent"
    /** Style des sous-titres : JSON de [SubtitleStyle]. */
    const val SUBTITLE_STYLE = "movix_tv_subtitle_style"
    /** Rangées de l'accueil : JSON de [HomeRows]. */
    const val HOME_ROWS = "movix_tv_home_rows"
    /** Entrées du menu de gauche cachées : noms de `Section` séparés par des virgules. */
    const val RAIL_HIDDEN = "movix_tv_rail_hidden"
    /** Enchaîner l'épisode suivant : "1" (défaut) ou "0". */
    const val AUTOPLAY_NEXT = "movix_tv_autoplay_next"
    /** Bande-annonce muette dans le bandeau de l'accueil : "1" (défaut) ou "0". */
    const val BANNER_VIDEO = "movix_tv_banner_video"
    /** Écran de veille après N minutes sans touche : nombre, "0" = coupé ; défaut 5. */
    const val SCREENSAVER_MIN = "movix_tv_screensaver_min"
    /** Demander « Qui regarde ? » au lancement : "1" (défaut si le compte a plusieurs profils) ou "0". */
    const val PROFILE_PROMPT = "movix_tv_profile_prompt"
    /**
     * Préférences de lecture : JSON de [PlaybackPrefs]. Une clé par profil
     * relié (suffixe `_<compte>_<profil>`, voir [UiPrefs.playbackKey]), cette
     * clé seule sans compte : la langue et les sous-titres sont personnels.
     */
    const val PLAYBACK = "movix_tv_playback"
    /** Son 5.1 envoyé en Dolby Digital : absent = derrière une barre de son, "1" = toujours, "0" = jamais. */
    const val DOLBY_51 = "movix_tv_dolby_51"
    /** Qualité maximale (1080, 720, 480), propre à la télé et non au profil ; absente = sans limite. */
    const val MAX_QUALITY = "movix_tv_max_quality"
}

/** Couleurs d'accent proposées (crochets du focus, progression, boutons actifs). */
enum class AccentColor(val id: String, val argb: Long) {
    RED("red", 0xFFDC2626),
    BLUE("blue", 0xFF2563EB),
    GREEN("green", 0xFF16A34A),
    PURPLE("purple", 0xFF9333EA),
    ORANGE("orange", 0xFFEA580C),
    PINK("pink", 0xFFDB2777),
    YELLOW("yellow", 0xFFEAB308);

    companion object {
        fun of(id: String?): AccentColor = entries.firstOrNull { it.id == id } ?: RED
    }
}

/**
 * Style des sous-titres, le même pour toutes les vidéos.
 * [size] en % de la taille de base (75–200), [color] parmi
 * `white`, `yellow`, `cyan`, `green` ou un `#rrggbb` choisi sur le site, [background] : opacité du fond en %
 * (0 = sans fond), [position] : `bottom` ou `raised` (plus haut).
 */
@Serializable
data class SubtitleStyle(
    val size: Int = 100,
    val color: String = "white",
    val background: Int = 45,
    val position: String = "bottom",
    /** Contour noir autour des lettres (lisible sans fond). */
    val outline: Boolean = false,
    /** Police : un id de [FONTS]. */
    val font: String = "standard",
) {
    companion object {
        val COLORS = mapOf("white" to 0xFFFFFFFF, "yellow" to 0xFFFFE066, "cyan" to 0xFF7DE3F4, "green" to 0xFF8BE28B)
        private val HEX = Regex("#[0-9a-f]{6}")
        fun isHex(color: String) = HEX.matches(color)
        fun argb(color: String): Long = COLORS[color] ?: if (isHex(color)) 0xFF000000 or color.drop(1).toLong(16) else 0xFFFFFFFF
        fun hex(color: String): String = "#%06x".format(java.util.Locale.ROOT, argb(color) and 0xFFFFFF)
        /** Polices proposées, dans l'ordre des listes. */
        val FONTS = listOf("standard", "atkinson", "lexend", "opendyslexic", "system", "serif", "monospace")
    }
}

/**
 * Rangées de l'accueil choisies par l'utilisateur : [order] (ids de `RowSpec`
 * dans l'ordre voulu, les autres suivent dans l'ordre par défaut) et [hidden]
 * (ids cachés). Vide = disposition par défaut.
 */
@Serializable
data class HomeRows(val order: List<String> = emptyList(), val hidden: Set<String> = emptySet())

/**
 * Préférences de lecture. Les valeurs par défaut sont le comportement
 * d'avant : son français, VF d'abord, sous-titres selon la règle d'origine
 * (français d'office sur une VOSTFR qui en fournit).
 */
@Serializable
data class PlaybackPrefs(
    /** Langue audio préférée (code ISO 639-1). */
    val audio: String = "fr",
    /** Version préférée pour le choix de la source : « VF », « VOSTFR » ou « VO ». */
    val version: String = "VF",
    /** Choix de la source au lancement, mêmes valeurs que le site : un de [QUALITIES]. */
    val quality: String = "manual",
    /**
     * Sous-titres par version (« VF », « VOSTFR », « VO ») : [OFF] ou un code
     * de langue ; une version absente suit la règle d'origine. Une préférence
     * par version : couper les sous-titres d'une VF ne les coupe pas en VOSTFR.
     */
    val subtitles: Map<String, String> = emptyMap(),
    /** Les choix faits pendant la lecture deviennent les préférences. */
    val remember: Boolean = true,
) {
    fun subtitlesFor(version: String): String? = subtitles[version]

    /** [value] `null` : retour à la règle d'origine pour [version]. */
    fun withSubtitles(version: String, value: String?): PlaybackPrefs =
        copy(subtitles = if (value == null) subtitles - version else subtitles + (version to value))

    companion object {
        const val OFF = "off"
        val QUALITIES = listOf("manual", "best", "lowest")

        /** Langues données au lecteur : le français garde ses trois codes d'avant (« fr », « fre », « fra »). */
        fun audioLanguages(audio: String): List<String> = if (audio == "fr") listOf("fr", "fre", "fra") else listOf(audio)
    }
}

object UiPrefs {
    private val json = Json { ignoreUnknownKeys = true; encodeDefaults = true }

    /** La première synchronisation des réglages du profil relié est faite : ce que le compte n'a pas vaut l'origine. */
    private fun settled(values: Map<String, String>): Boolean {
        val owner = values[TvKeys.LIBRARY_OWNER] ?: return false
        return owner in values[TvKeys.SETTLED].orEmpty().lines()
    }

    private fun linked(values: Map<String, String>) = values[TvKeys.LIBRARY_OWNER] != null

    private fun account(values: Map<String, String>) = if (linked(values)) FollowedSettings.read(values) else FollowedSettings()

    /** Choix gardé sur la télé pour un réglage qui suit le compte. */
    private fun device(values: Map<String, String>, key: String): String? = if (settled(values)) null else values[key]

    private fun known(language: String?) = language?.takeIf { it == "fr" || it == "en" }

    private fun style(raw: String?): SubtitleStyle? =
        raw?.let { runCatching { json.decodeFromString(SubtitleStyle.serializer(), it) }.getOrNull() }

    /**
     * Clés à écrire pour [change] : celles du compte s'il y en a un, sinon
     * celles de la télé. La qualité et la version passent par
     * [LocalStore.savePlayback], qui garde aussi celles du profil.
     */
    fun changes(values: Map<String, String>, change: FollowedSettings): Map<String, String?> {
        // Une langue choisie met fin à « Langue de la télé ».
        if (linked(values)) return FollowedSettings.write(values, change) + (if (change.language != null && values[UiKeys.LANGUAGE] == UiKeys.FOLLOW_TV) mapOf(UiKeys.LANGUAGE to null) else emptyMap())
        return listOfNotNull(
            change.language?.let { UiKeys.LANGUAGE to it },
            change.autoplay?.let { UiKeys.AUTOPLAY_NEXT to if (it) null else "0" },
            change.saver?.let { UiKeys.SCREENSAVER_MIN to if (it == 300) null else if (it % 60 == 0) "${it / 60}" else "${it / 60.0}" },
            change.subtitles?.let { UiKeys.SUBTITLE_STYLE to if (it == SubtitleStyle()) null else encode(it) },
            change.partyName?.let { TvKeys.PARTY_NAME to it },
        ).toMap()
    }

    /** Clés du compte à écrire à la première synchronisation du profil [scope] ; `null` : déjà faite. */
    fun settle(values: Map<String, String>, scope: String?, pending: Set<String>): Map<String, String>? {
        if (settled(values)) return null
        val own = ownPlayback(values, scope)
        val tv = FollowedSettings(known(values[UiKeys.LANGUAGE]), flag(values, UiKeys.AUTOPLAY_NEXT), deviceSaver(values), style(values[UiKeys.SUBTITLE_STYLE]), own.quality, own.version, values[TvKeys.PARTY_NAME]?.takeIf { it.isNotBlank() })
        return FollowedSettings.first(values, tv, pending)
    }

    /** Derniers réglages du compte, gardés sur la télé quand on le quitte ; sauf le nom de salon, qui partirait dans le compte suivant. */
    fun keep(values: Map<String, String>, scope: String?): Map<String, String?> {
        val last = FollowedSettings(language(values), autoplayNext(values), screensaverSeconds(values), subtitleStyle(values))
        val own = playback(values, null)
        val playback = playback(values, scope)
        val kept = own.copy(quality = playback.quality, version = playback.version)
        // Un choix fait sur la télé entre-temps vaudra comme le premier, si le même profil revient.
        val owner = values[TvKeys.LIBRARY_OWNER]
        val settled = values[TvKeys.SETTLED].orEmpty().lines().filter { it.isNotBlank() && it != owner }
        val scoped = scope?.let { playbackKey(it) }?.let { key -> values[key]?.let { key to without(it, "quality", "version") } }
        return changes(values - TvKeys.LIBRARY_OWNER, last) + (TvKeys.SETTLED to settled.joinToString("\n").ifEmpty { null }) + listOfNotNull(scoped) + (if (kept == own) emptyMap() else mapOf(playbackKey(null) to encode(kept)))
    }

    /** Langue choisie, ou `null` : celle de la télé. */
    fun language(values: Map<String, String>): String? =
        if (values[UiKeys.LANGUAGE] == UiKeys.FOLLOW_TV) null else account(values).language ?: known(device(values, UiKeys.LANGUAGE))

    /** Enchaîner l'épisode suivant. */
    fun autoplayNext(values: Map<String, String>): Boolean = account(values).autoplay ?: (device(values, UiKeys.AUTOPLAY_NEXT) != "0")

    /** Dernier nom choisi dans un salon ; `null` : celui du profil. */
    fun partyName(values: Map<String, String>): String? = account(values).partyName ?: device(values, TvKeys.PARTY_NAME)?.takeIf { it.isNotBlank() }

    fun accent(values: Map<String, String>): AccentColor = AccentColor.of(values[UiKeys.ACCENT])

    fun subtitleStyle(values: Map<String, String>): SubtitleStyle =
        account(values).subtitles ?: style(device(values, UiKeys.SUBTITLE_STYLE)) ?: SubtitleStyle()

    fun encode(style: SubtitleStyle): String = json.encodeToString(SubtitleStyle.serializer(), style)

    fun homeRows(values: Map<String, String>): HomeRows =
        values[UiKeys.HOME_ROWS]?.let { runCatching { json.decodeFromString(HomeRows.serializer(), it) }.getOrNull() } ?: HomeRows()

    fun encode(rows: HomeRows): String = json.encodeToString(HomeRows.serializer(), rows)

    fun railHidden(values: Map<String, String>): Set<String> =
        values[UiKeys.RAIL_HIDDEN]?.split(',')?.map { it.trim() }?.filter { it.isNotEmpty() }?.toSet().orEmpty()

    fun flag(values: Map<String, String>, key: String, default: Boolean = true): Boolean =
        when (values[key]) { "1" -> true; "0" -> false; else -> default }

    /** Secondes avant l'écran de veille, 0 = coupé. */
    fun screensaverSeconds(values: Map<String, String>): Int = account(values).saver ?: if (settled(values)) 300 else deviceSaver(values)

    private fun deviceSaver(values: Map<String, String>) = ((values[UiKeys.SCREENSAVER_MIN]?.toDoubleOrNull()?.coerceIn(0.0, 60.0) ?: 5.0) * 60).roundToInt()

    /** Profil dont on lit les préférences de lecture : `<compte>_<profil>`, `null` sans compte relié. */
    fun playbackScope(userId: String?, profileId: String?): String? =
        if (userId.isNullOrBlank() || profileId.isNullOrBlank()) null else "${userId}_$profileId"

    fun playbackKey(scope: String?): String = if (scope == null) UiKeys.PLAYBACK else "${UiKeys.PLAYBACK}_$scope"

    /**
     * Préférences du profil [scope] ; à défaut celles de la télé (choisies
     * avant la liaison du compte), sinon les valeurs par défaut.
     */
    fun playback(values: Map<String, String>, scope: String?): PlaybackPrefs {
        val own = ownPlayback(values, scope)
        if (scope == null) return own
        val account = account(values)
        // « VO » n'existe pas sur le site : choisie ici, elle reste.
        return own.copy(quality = account.quality ?: own.quality, version = if (own.version == "VO") own.version else account.version ?: own.version)
    }

    private fun without(raw: String, vararg fields: String): String =
        runCatching { JsonObject((json.parseToJsonElement(raw) as JsonObject) - fields.toSet()).toString() }.getOrDefault(raw)

    /** Sans ce que dit le compte. */
    private fun ownPlayback(values: Map<String, String>, scope: String?): PlaybackPrefs {
        fun read(key: String) = values[key]?.let { runCatching { json.decodeFromString(PlaybackPrefs.serializer(), it) }.getOrNull() }
        val tv = read(UiKeys.PLAYBACK) ?: PlaybackPrefs()
        val key = scope?.let { playbackKey(it) } ?: return tv
        val own = read(key) ?: return tv
        // Absentes depuis une déconnexion ([keep]) : celles de la télé.
        val raw = runCatching { json.parseToJsonElement(values.getValue(key)) as? JsonObject }.getOrNull().orEmpty()
        return own.copy(quality = if ("quality" in raw) own.quality else tv.quality, version = if ("version" in raw) own.version else tv.version)
    }

    /** Qualités maximales proposées, les mêmes que sur le site ; 0 = sans limite. */
    val MAX_QUALITIES = listOf(0, 1080, 720, 480)

    fun maxQuality(values: Map<String, String>): Int = values[UiKeys.MAX_QUALITY]?.toIntOrNull()?.takeIf { it in MAX_QUALITIES } ?: 0

    fun encode(prefs: PlaybackPrefs): String = json.encodeToString(PlaybackPrefs.serializer(), prefs)
}
