package com.movix.tv.data.movix

import androidx.compose.runtime.Immutable

/**
 * Route de la Main API d'où vient une source, avec le nom de son groupe sur
 * le site (`src/i18n/locales/fr.json`, lecteur HLSPlayer). L'ordre de l'énum
 * ne compte pas.
 */
enum class Provider(val label: String) {
    LINKS("Movix"),
    /** `api/tmdb` : « Lecteurs Multi » sur le site, jamais le nom de la source. */
    COFLIX("Multi"),
    OMEGA("Omega"),
    PURSTREAM("Bravo"),
    FSTREAM("FStream"),
    WIFLIX("Lynx"),
    J1F("1J1F"),
    SWIFTFLOW("SwiftFlow"),
    /** Fichiers MP4 directs de SwiftFlow, réservés aux télés reliées (phase 5). */
    SWIFTFLUX("SwiftFlux"),
    /** Flux HLS dont l'URL à usage unique se demande au moment de lire ([PlaybackSource.onDemand]). */
    VOLTAFLUX("VoltaFlux"),
    VIPER("Viper"),
    KISSKH("KissKH"),
    VOX("Vox"),
    /** Anime-sama (`/anime`), pour les titres d'animation reliés à une œuvre. */
    ANIME("Anime"),
    /** Nos propres vidéos, hébergées sur Vodix (`/api/vodix`, [VodixSources]). */
    VODIX("Vodix"),
}

enum class Lang(val label: String?) { VF("VF"), VOSTFR("VOSTFR"), VO("VO"), UNKNOWN(null) }

enum class StreamKind { HLS, FILE }

@Immutable
data class SubtitleTrack(
    val url: String,
    val label: String,
    val lang: String,
    val format: String,
    val isDefault: Boolean = false,
    /** « Shegu », « OpenSubtitles » pour les sous-titres cherchés à part ; `null` s'ils viennent de la source. */
    val source: String? = null,
    val downloads: Int? = null,
    /** En-têtes exigés par l'hôte du fichier (`Referer` de Vodix). */
    val headers: Map<String, String> = emptyMap(),
    /** Sous-titres « forcés » : seuls les passages en langue étrangère sont traduits. */
    val forced: Boolean = false,
)

/**
 * Une source de lecture. [streamUrl] est un flux que le lecteur natif sait
 * lire tout de suite (URL signée du relais Movix pour un VIP, ou fichier
 * direct) ; sinon seule [embedUrl] existe, à extraire sur la télé (phase 3).
 */
@Immutable
data class PlaybackSource(
    val provider: Provider,
    val label: String,
    val language: Lang,
    val quality: String? = null,
    val host: String? = null,
    val embedUrl: String? = null,
    val streamUrl: String? = null,
    val kind: StreamKind = StreamKind.HLS,
    val subtitles: List<SubtitleTrack> = emptyList(),
    /** En-têtes de lecture rendus par l'extraction sur la télé (Referer…). */
    val headers: Map<String, String> = emptyMap(),
    /** Flux obtenu par le userscript sur la télé (et non par le serveur). */
    val extracted: Boolean = false,
    /** Fichier SwiftFlux annoncé (bloc `mp4`), dont l'URL reste à demander au serveur. */
    val mp4Index: Int? = null,
    /**
     * URL à demander au serveur au moment exact de lire (VoltaFlux) : elle
     * doit être ouverte par le lecteur dans la minute, se verrouille sur son
     * réseau et ne vaut que pour cet épisode. Jamais gardée dans [streamUrl],
     * jamais sondée avant lecture.
     */
    val onDemand: Boolean = false,
    /**
     * Version exacte quand [language] la résume mal : « VF2 », « VA » (doublage
     * anglais), « VJ », « VKR », « VOSTENG » d'anime-sama. `null` ailleurs.
     */
    val langTag: String? = null,
    /**
     * `Referer` de la page embed dans le lecteur web : les lecteurs
     * d'anime-sama (Smoothpre…) n'affichent la vidéo que venant de ce site.
     */
    val pageReferer: String? = null,
    /**
     * Version affichée seulement, sans effet sur le rang : « MULTI » de
     * Vodix, rangé comme la VF. `null` ailleurs.
     */
    val shownLang: String? = null,
) {
    /** Version affichée : [langTag], sinon [shownLang], sinon celle de [language]. */
    val langLabel: String? get() = langTag ?: shownLang ?: language.label
    val playable: Boolean get() = streamUrl != null || onDemand
    val id: String get() = if (onDemand) "${provider.name}|on-demand" else "${provider.name}|${if (extracted) embedUrl else streamUrl ?: embedUrl}"
}

/** Ce qu'on lit : un film, ou un épisode d'une série. */
@Immutable
data class PlayRequest(
    val type: com.movix.tv.data.tmdb.MediaType,
    val tmdbId: Int,
    val season: Int? = null,
    val episode: Int? = null,
    val imdbId: String? = null,
    /**
     * Mode anime ([com.movix.tv.data.anime.AnimeMode]) : `true` = [season] est
     * le rang d'une saison d'anime-sama et [episode] son `index`, seules les
     * sources d'anime-sama comptent ; `false` = numérotation TMDB ; `null` =
     * à décider par le lecteur (reprise lancée depuis l'accueil).
     */
    val anime: Boolean? = null,
) {
    val isTv: Boolean get() = type == com.movix.tv.data.tmdb.MediaType.TV
    /** Épisode d'anime-sama numéroté comme sur le site, et non selon TMDB. */
    val isAnimeMode: Boolean get() = isTv && anime == true
}
