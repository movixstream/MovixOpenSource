package com.movix.tv.data.movix

import com.movix.tv.player.Codecs

/**
 * Rangement des sources et choix de celle qu'on lance. Repris de l'appli
 * React (`sourceAutoSelect.ts`, `types/sourcePriority.ts`), adapté au lecteur
 * natif : seules les sources jouables tout de suite sont candidates.
 *
 * Ordre : la version préférée d'abord (réglage de lecture ; par défaut VF
 * avant VOSTFR avant inconnu avant VO) ; puis les flux extraits par
 * le serveur (HLS d'abord), PurStream, fichiers communautaires, KissKH ; puis
 * la route (Vodix, nos fichiers, puis FStream en tête, Coflix en dernier) ;
 * puis l'hébergeur.
 * Avant de lancer, [byQuality] fait passer devant, dans la langue choisie,
 * les flux en 720p ou plus que l'appareil sait décoder ; ou, au choix, la
 * meilleure ou la plus basse qualité, sans dépasser la qualité maximale.
 */
object SourceSelector {
    /**
     * Rang des langues selon la version préférée. VOSTFR : la VO (son
     * d'origine, sous-titres à ajouter) passe avant l'inconnu, la VF en dernier.
     */
    private val LANG_RANKS = mapOf(
        Lang.VF to mapOf(Lang.VF to 0, Lang.VOSTFR to 1, Lang.UNKNOWN to 2, Lang.VO to 3),
        Lang.VOSTFR to mapOf(Lang.VOSTFR to 0, Lang.VO to 1, Lang.UNKNOWN to 2, Lang.VF to 3),
        Lang.VO to mapOf(Lang.VO to 0, Lang.VOSTFR to 1, Lang.UNKNOWN to 2, Lang.VF to 3),
    )

    private fun langRank(prefer: Lang): Map<Lang, Int> = LANG_RANKS[prefer] ?: LANG_RANKS.getValue(Lang.VF)

    /** Version préférée rangée dans les réglages (« VF », « VOSTFR », « VO ») ; VF sinon. */
    fun versionOf(name: String?): Lang =
        Lang.entries.firstOrNull { it.name == name && it in LANG_RANKS } ?: Lang.VF

    private val PROVIDER_RANK = listOf(
        Provider.VODIX, Provider.FSTREAM, Provider.SWIFTFLUX, Provider.VOLTAFLUX, Provider.WIFLIX, Provider.VIPER, Provider.J1F, Provider.OMEGA, Provider.LINKS,
        Provider.SWIFTFLOW, Provider.VOX, Provider.ANIME, Provider.PURSTREAM, Provider.KISSKH, Provider.COFLIX,
    )

    private val HOST_RANK = listOf(
        "voe", "vidmoly", "vidzy", "uqload", "sibnet", "veev", "doodstream", "lulustream", "vidara",
        "seekstreaming", "smoothpre", "minochinos", "darkibox", "supervideo", "dropload", "oneupload", "fsvid",
    )

    private fun categoryRank(s: PlaybackSource): Int = when {
        s.provider == Provider.PURSTREAM -> 2
        s.provider == Provider.KISSKH -> 4
        s.provider == Provider.LINKS && s.embedUrl == null -> 3 // fichier MP4 communautaire
        // Rangé avec SwiftFlux, juste derrière lui : 1080p au plus, et chaque
        // lancement coûte une demande d'URL limitée par IP.
        s.provider == Provider.VOLTAFLUX -> 1
        s.kind == StreamKind.HLS -> 0
        else -> 1
    }

    private fun rank(list: List<Any?>, value: Any?): Int = list.indexOf(value).let { if (it < 0) list.size else it }

    private fun comparator(prefer: Lang): Comparator<PlaybackSource> {
        val langs = langRank(prefer)
        return compareBy(
            { langs[it.language] ?: 9 },
            // Même langue : la version principale avant les autres (VF avant VF2).
            { if (it.langTag != null) 1 else 0 },
            { categoryRank(it) },
            { rank(PROVIDER_RANK, it.provider) },
            { rank(HOST_RANK, it.host) },
        )
    }

    /**
     * Sources jouables rangées, doublons retirés (même flux, ou même lecteur
     * embed servi par deux routes). L'ordre est celui des essais successifs.
     */
    fun playable(all: List<PlaybackSource>, prefer: Lang = Lang.VF): List<PlaybackSource> {
        val seenStream = HashSet<String>()
        val seenEmbed = HashSet<String>()
        return all.filter { it.playable }.sortedWith(comparator(prefer)).filter { s ->
            // Une source à la demande n'a pas encore d'URL : son identifiant en tient lieu.
            seenStream.add(s.streamUrl ?: s.id) && (s.embedUrl == null || seenEmbed.add(s.embedUrl))
        }
    }

    /** Hébergeurs que le userscript sait extraire (`EMBED_PATTERNS`). */
    val DEVICE_HOSTS = setOf(
        "voe", "vidmoly", "uqload", "sibnet", "doodstream", "lulustream", "veev", "vidara", "seekstreaming", "vidzy", "fsvid",
    )

    /**
     * Lecteurs à extraire sur la télé, dans l'ordre des essais : hébergeurs
     * connus d'abord, puis les inconnus (domaines tournants de Voe, que le
     * userscript reconnaît à leur page).
     *
     * Vidzy n'est pas pénalisé sans Cronet : son CDN refuse les clients qui se
     * présentent comme okhttp/Dalvik ou dont l'empreinte TLS est celle de
     * Java ou Python, mais accepte la pile TLS d'Android avec l'identité
     * Chrome de l'appli (vérifié en 1080p sur Android TV 9, Cronet coupé).
     */
    fun deviceCandidates(device: List<PlaybackSource>, prefer: Lang = Lang.VF): List<PlaybackSource> {
        val langs = langRank(prefer)
        return device.filter { it.embedUrl != null && (it.host == null || it.host in DEVICE_HOSTS) }
            .sortedWith(compareBy(
                { langs[it.language] ?: 9 },
                { if (it.langTag != null) 1 else 0 },
                { if (it.host == null) 1 else 0 },
            ))
    }

    /** Lecteurs sans flux résolu par le serveur, à extraire sur la télé. */
    fun deviceOnly(all: List<PlaybackSource>, prefer: Lang = Lang.VF): List<PlaybackSource> {
        val resolvedEmbeds = all.filter { it.playable }.mapNotNullTo(HashSet()) { it.embedUrl }
        return all.filter { !it.playable && it.embedUrl != null && it.embedUrl !in resolvedEmbeds }
            .sortedWith(comparator(prefer)).distinctBy { it.embedUrl }
    }

    /**
     * Lecteurs à ouvrir dans le lecteur web (souris virtuelle), dernier
     * recours : chaque page embed une fois, ceux que la télé ne sait pas
     * extraire d'abord (c'est pour eux que le lecteur web existe), puis les autres.
     */
    fun webCandidates(all: List<PlaybackSource>, prefer: Lang = Lang.VF): List<PlaybackSource> {
        val langs = langRank(prefer)
        return all.filter { it.embedUrl?.startsWith("http") == true }
            .distinctBy { it.embedUrl }
            .sortedWith(compareBy<PlaybackSource>(
                { langs[it.language] ?: 9 },
                { if (it.host != null && it.host in DEVICE_HOSTS) 1 else 0 },
            ).then(comparator(prefer)))
    }

    /**
     * Source à lancer. Un film ne démarre jamais sur KissKH (catalogue de
     * séries asiatiques, correspondances de films peu sûres) ni sur Coflix
     * (pubs dans ses lecteurs), sauf s'il n'y a rien d'autre.
     */
    fun pick(playable: List<PlaybackSource>, isTv: Boolean): PlaybackSource? =
        playable.firstOrNull { startable(it, isTv) } ?: playable.firstOrNull()

    private fun startable(s: PlaybackSource, isTv: Boolean) =
        s.provider != Provider.COFLIX && (isTv || s.provider != Provider.KISSKH)

    /**
     * Langue à extraire sur la télé avant de lancer la source du serveur ([first]) :
     * la préférée s'il ne l'a pas, sinon la même si son image est trop grande ([over]).
     * `null` : lancer le serveur. [device] : langues à extraire.
     */
    fun extractFirst(first: Lang, over: Boolean, prefer: Lang, device: Set<Lang>): Lang? = when {
        first != prefer && prefer in device -> prefer
        over && first in device -> first
        else -> null
    }

    /**
     * Vrai s'il faut dire « Pas de VF, lecture en VOSTFR. » : la source lancée est
     * dans une autre langue, et aucune source trouvée ([known], même illisible ici)
     * n'est, ou ne peut être, dans la langue voulue. Même règle que `missingLanguage.ts`.
     */
    fun languageMissing(prefer: Lang, launched: Lang, known: Collection<Lang>): Boolean =
        launched != prefer && launched != Lang.UNKNOWN && prefer !in known && Lang.UNKNOWN !in known

    /** Hauteur équivalente (voir [HlsMaster.equivalentHeight]) à partir de laquelle une source est « HD ». */
    const val HD_HEIGHT = 720

    /**
     * Flux dont on lit la playlist HLS ou l'en-tête MP4 avant de lancer :
     * ceux de la langue de la source qu'on lancerait, au plus [limit]. Les
     * autres langues ne passent jamais devant (VF avant VOSTFR, même en 360p).
     */
    fun probeCandidates(playable: List<PlaybackSource>, isTv: Boolean, limit: Int = 12): List<PlaybackSource> {
        val lang = pick(playable, isTv)?.language ?: return emptyList()
        return playable.filter { it.language == lang && startable(it, isTv) }.take(limit)
    }

    /**
     * Ce qu'on sait d'une source après lecture : hauteur de la meilleure
     * variante lisible, et types MIME que l'appareil ne sait pas décoder
     * quand aucune variante n'est lisible. [dead] : le lien n'a pas répondu.
     */
    data class Rating(val height: Int?, val unsupported: List<String> = emptyList(), val dead: Boolean = false) {
        val playableHere: Boolean get() = unsupported.isEmpty()
    }

    /** Plus grande hauteur de la qualité maximale [limit] (0 = sans limite) : un « 1080p » peut mesurer 1088, on coupe à mi-chemin de la classe au-dessus. */
    fun ceiling(limit: Int): Int = when (limit) {
        1080 -> 1259
        720 -> 899
        480 -> 527
        else -> Int.MAX_VALUE
    }

    /** Hauteur que le lecteur choisira parmi [heights] : la meilleure sous la limite, sinon la plus basse. */
    fun playedHeight(heights: List<Int>, limit: Int): Int? =
        heights.filter { it <= ceiling(limit) }.maxOrNull() ?: heights.minOrNull()

    /** [s] dépasse-t-elle la qualité maximale ? Une hauteur inconnue ne la dépasse pas. */
    fun overLimit(s: PlaybackSource, ratings: Map<String, Rating>, limit: Int): Boolean =
        (ratings[s.id]?.height ?: declaredHeight(s) ?: 0) > ceiling(limit)

    /**
     * Note de [variants] pour un appareil qui lit les types MIME acceptés
     * par [supports]. Un codec inconnu est supposé lisible. `null` sans variante.
     */
    fun rate(variants: List<Variant>, supports: (String) -> Boolean, limit: Int = 0): Rating? {
        if (variants.isEmpty()) return null
        fun missing(v: Variant) = v.codecs.mapNotNull(Codecs::mimeOf).filterNot(supports).distinct()
        val ok = variants.filter { missing(it).isEmpty() }
        if (ok.isNotEmpty()) return Rating(playedHeight(ok.mapNotNull { it.height }, limit))
        val best = variants.maxBy { it.height ?: 0 }
        return Rating(best.height, missing(best))
    }

    private val DECLARED = Regex("""(?<![\d])(2160|1440|1080|720|576|480|360|240)[pP]""")

    /**
     * Hauteur annoncée par la route dans la qualité ou le libellé
     * (« Bravo - pulse - 1080p - MULTI », « 4K », « FHD »). « HD » seul ne
     * dit rien (le serveur le met partout) : `null`.
     */
    fun declaredHeight(s: PlaybackSource): Int? {
        val text = listOfNotNull(s.quality, s.label).joinToString(" ")
        DECLARED.find(text)?.let { return it.groupValues[1].toInt() }
        val words = text.uppercase().split(Regex("[^A-Z0-9]+"))
        return when {
            "4K" in words || "UHD" in words -> 2160
            "FHD" in words -> 1080
            else -> null
        }
    }

    /**
     * Range à nouveau [playable] d'après [ratings] (par [PlaybackSource.id]),
     * ou à défaut la hauteur annoncée. Dans une même langue : les sources HD
     * d'abord, puis les inconnues, puis les autres de la meilleure à la pire,
     * puis celles que l'appareil ne sait pas décoder. Le reste de l'ordre
     * (catégorie, route, hébergeur) départage. La langue reste le premier critère.
     *
     * [quality] « best » ou « lowest » range toutes les hauteurs connues, de
     * la plus haute à la plus basse ou l'inverse, avant les inconnues. Les
     * sources au-dessus de [limit] passent après les autres, la plus basse d'abord.
     */
    fun byQuality(playable: List<PlaybackSource>, ratings: Map<String, Rating>, prefer: Lang = Lang.VF, quality: String = "manual", limit: Int = 0): List<PlaybackSource> {
        fun height(s: PlaybackSource) = ratings[s.id]?.height ?: declaredHeight(s)
        val langs = langRank(prefer)
        return playable.sortedWith(compareBy(
            { langs[it.language] ?: 9 },
            {
                val h = height(it)
                val rating = ratings[it.id]
                when {
                    rating?.dead == true || rating?.playableHere == false -> 4
                    overLimit(it, ratings, limit) -> 3
                    h == null -> 1
                    quality != "manual" || h >= HD_HEIGHT -> 0
                    else -> 2
                }
            },
            {
                val h = height(it) ?: 0
                when {
                    overLimit(it, ratings, limit) || quality == "lowest" -> h
                    quality == "best" || h < HD_HEIGHT -> -h
                    else -> 0
                }
            },
        ))
    }
}
