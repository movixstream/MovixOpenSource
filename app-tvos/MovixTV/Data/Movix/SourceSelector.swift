import Foundation

/// Rangement des sources et choix de celle qu'on lance. Portage de
/// `SourceSelector.kt` d'Android TV (lui-même repris de `sourceAutoSelect.ts`
/// et `types/sourcePriority.ts` du site) : seules les sources jouables tout
/// de suite sont candidates.
///
/// Ordre : la version préférée d'abord (par défaut VF avant VOSTFR avant
/// inconnu avant VO) ; puis les flux extraits par le serveur (HLS d'abord),
/// PurStream, fichiers communautaires, KissKH ; puis la route (Vodix, FStream
/// en tête, Coflix en dernier) ; puis l'hébergeur. Avant de lancer,
/// `byQuality` fait passer devant, dans la langue choisie, les flux en 720p
/// ou plus que l'appareil sait décoder.
nonisolated enum SourceSelector {
    /// Rang des langues selon la version préférée. VOSTFR : la VO (son
    /// d'origine) passe avant l'inconnu, la VF en dernier.
    private static let langRanks: [Lang: [Lang: Int]] = [
        .vf: [.vf: 0, .vostfr: 1, .unknown: 2, .vo: 3],
        .vostfr: [.vostfr: 0, .vo: 1, .unknown: 2, .vf: 3],
        .vo: [.vo: 0, .vostfr: 1, .unknown: 2, .vf: 3],
    ]

    private static func langRank(_ prefer: Lang) -> [Lang: Int] { langRanks[prefer] ?? langRanks[.vf]! }

    /// Version préférée rangée dans les réglages (« VF », « VOSTFR », « VO ») ; VF sinon.
    static func versionOf(_ name: String?) -> Lang {
        guard let name, let lang = Lang(rawValue: name), langRanks[lang] != nil else { return .vf }
        return lang
    }

    private static let providerRank: [Provider] = [
        .vodix, .fstream, .swiftflux, .voltaflux, .wiflix, .viper, .j1f, .omega, .links,
        .swiftflow, .vox, .anime, .purstream, .kisskh, .coflix,
    ]

    private static let hostRank = [
        "voe", "vidmoly", "vidzy", "uqload", "sibnet", "veev", "doodstream", "lulustream", "vidara",
        "seekstreaming", "smoothpre", "minochinos", "darkibox", "supervideo", "dropload", "oneupload", "fsvid",
    ]

    private static func categoryRank(_ s: PlaybackSource) -> Int {
        if s.provider == .purstream { return 2 }
        if s.provider == .kisskh { return 4 }
        if s.provider == .links && s.embedUrl == nil { return 3 } // fichier MP4 communautaire
        // Rangé avec SwiftFlux, juste derrière lui : 1080p au plus, et chaque
        // lancement coûte une demande d'URL limitée par IP.
        if s.provider == .voltaflux { return 1 }
        return s.kind == .hls ? 0 : 1
    }

    private static func rank<T: Equatable>(_ list: [T], _ value: T?) -> Int {
        guard let value, let i = list.firstIndex(of: value) else { return list.count }
        return i
    }

    /// Clés de tri de `comparator` (Kotlin) : comparées dans l'ordre.
    private static func keys(_ s: PlaybackSource, _ langs: [Lang: Int]) -> [Int] {
        [
            langs[s.language] ?? 9,
            // Même langue : la version principale avant les autres (VF avant VF2).
            s.langTag != nil ? 1 : 0,
            categoryRank(s),
            rank(providerRank, s.provider),
            rank(hostRank, s.host),
        ]
    }

    /// Tri stable par clés entières comparées dans l'ordre (comme `compareBy` de Kotlin).
    private static func stableSorted<T>(_ items: [T], by keys: (T) -> [Int]) -> [T] {
        items.enumerated()
            .map { (index: $0.offset, keys: keys($0.element), item: $0.element) }
            .sorted { a, b in
                if a.keys != b.keys { return a.keys.lexicographicallyPrecedes(b.keys) }
                return a.index < b.index
            }
            .map(\.item)
    }

    /// Sources jouables rangées, doublons retirés (même flux, ou même lecteur
    /// embed servi par deux routes). L'ordre est celui des essais successifs.
    static func playable(_ all: [PlaybackSource], prefer: Lang = .vf) -> [PlaybackSource] {
        let langs = langRank(prefer)
        var seenStream = Set<String>()
        var seenEmbed = Set<String>()
        return stableSorted(all.filter(\.playable)) { keys($0, langs) }.filter { s in
            // Une source à la demande n'a pas encore d'URL : son identifiant en tient lieu.
            guard seenStream.insert(s.streamUrl ?? s.id).inserted else { return false }
            guard let embed = s.embedUrl else { return true }
            return seenEmbed.insert(embed).inserted
        }
    }

    /// Sans écran HDR (Apple TV HD, téléviseur SDR, simulateur), les flux 2160p
    /// (HEVC 10 bits HDR) peuvent ne pas s'ouvrir : ils passent après les autres
    /// de la même langue, qui reste le premier critère.
    static func deferringUHD(_ sources: [PlaybackSource], hdr: Bool, prefer: Lang = .vf) -> [PlaybackSource] {
        guard !hdr else { return sources }
        let langs = langRank(prefer)
        return stableSorted(sources) { [langs[$0.language] ?? 9, VodixSources.heightOf($0.quality) >= 2160 ? 1 : 0] }
    }

    /// Hébergeurs que le userscript sait extraire (`EMBED_PATTERNS`).
    static let deviceHosts: Set<String> = [
        "voe", "vidmoly", "uqload", "sibnet", "doodstream", "lulustream", "veev", "vidara", "seekstreaming", "vidzy", "fsvid",
    ]

    /// Lecteurs à extraire sur la télé, dans l'ordre des essais : hébergeurs
    /// connus d'abord, puis les inconnus (domaines tournants de Voe).
    static func deviceCandidates(_ device: [PlaybackSource], prefer: Lang = .vf) -> [PlaybackSource] {
        let langs = langRank(prefer)
        let kept = device.filter { $0.embedUrl != nil && ($0.host == nil || deviceHosts.contains($0.host!)) }
        return stableSorted(kept) { s in
            [langs[s.language] ?? 9, s.langTag != nil ? 1 : 0, s.host == nil ? 1 : 0]
        }
    }

    /// Lecteurs sans flux résolu par le serveur, à extraire sur la télé.
    static func deviceOnly(_ all: [PlaybackSource], prefer: Lang = .vf) -> [PlaybackSource] {
        let langs = langRank(prefer)
        let resolvedEmbeds = Set(all.filter(\.playable).compactMap(\.embedUrl))
        let open = all.filter { !$0.playable && $0.embedUrl != nil && !resolvedEmbeds.contains($0.embedUrl!) }
        return distinctByEmbed(stableSorted(open) { keys($0, langs) })
    }

    /// Lecteurs à ouvrir dans le lecteur web, dernier recours : chaque page
    /// embed une fois, ceux que la télé ne sait pas extraire d'abord.
    static func webCandidates(_ all: [PlaybackSource], prefer: Lang = .vf) -> [PlaybackSource] {
        let langs = langRank(prefer)
        let embeds = distinctByEmbed(all.filter { $0.embedUrl?.hasPrefix("http") == true })
        return stableSorted(embeds) { s in
            [langs[s.language] ?? 9, (s.host.map { deviceHosts.contains($0) } ?? false) ? 1 : 0] + keys(s, langs)
        }
    }

    private static func distinctByEmbed(_ list: [PlaybackSource]) -> [PlaybackSource] {
        var seen = Set<String?>()
        return list.filter { seen.insert($0.embedUrl).inserted }
    }

    /// Langue à extraire sur la télé avant de lancer la source du serveur (`first`) :
    /// la préférée s'il ne l'a pas, sinon la même si son image est trop grande (`over`).
    /// nil : lancer le serveur. `device` : langues à extraire.
    static func extractFirst(_ first: Lang, over: Bool, prefer: Lang, device: Set<Lang>) -> Lang? {
        if first != prefer, device.contains(prefer) { return prefer }
        return over && device.contains(first) ? first : nil
    }

    /// Source à lancer. Un film ne démarre jamais sur KissKH (correspondances
    /// de films peu sûres) ni sur Coflix (pubs dans ses lecteurs), sauf s'il
    /// n'y a rien d'autre.
    static func pick(_ playable: [PlaybackSource], isTv: Bool) -> PlaybackSource? {
        playable.first { startable($0, isTv: isTv) } ?? playable.first
    }

    /// Attente avant de lancer sans toutes les réponses, comme sur les télés LG. Quand la
    /// qualité décide, plus longue : les routes lentes ont souvent les meilleures.
    static func launchDelay(byQuality: Bool) -> Duration { byQuality ? .seconds(10) : .milliseconds(3_500) }

    /// Une source à lancer d'office existe déjà dans la langue voulue.
    static func ready(_ all: [PlaybackSource], prefer: Lang, isTv: Bool) -> Bool {
        all.contains { $0.playable && $0.language == prefer && startable($0, isTv: isTv) }
    }

    private static func startable(_ s: PlaybackSource, isTv: Bool) -> Bool {
        s.provider != .coflix && (isTv || s.provider != .kisskh)
    }

    /// Hauteur équivalente à partir de laquelle une source est « HD ».
    static let hdHeight = 720

    /// Flux dont on lit la playlist HLS ou l'en-tête MP4 avant de lancer :
    /// ceux de la langue de la source qu'on lancerait, au plus `limit`.
    static func probeCandidates(_ playable: [PlaybackSource], isTv: Bool, limit: Int = 12) -> [PlaybackSource] {
        guard let lang = pick(playable, isTv: isTv)?.language else { return [] }
        return Array(playable.filter { $0.language == lang && startable($0, isTv: isTv) }.prefix(limit))
    }

    /// Ce qu'on sait d'une source après lecture : hauteur de la meilleure
    /// variante lisible, et types MIME que l'appareil ne sait pas décoder
    /// quand aucune variante n'est lisible.
    struct Rating: Sendable, Equatable {
        var height: Int?
        var unsupported: [String] = []
        /// Le lien n'a pas répondu.
        var dead = false

        var playableHere: Bool { unsupported.isEmpty }
    }

    /// Hauteur équivalente la plus grande admise pour une qualité maximale :
    /// « 1080p » couvre 1088 lignes, pas 1440p. 0 : sans limite.
    static func ceiling(_ limit: Int) -> Int {
        switch limit {
        case 1080: 1259
        case 720: 899
        case 480: 527
        default: .max
        }
    }

    /// Hauteur que le lecteur choisira : la meilleure sous la limite, sinon la plus basse.
    static func playedHeight(_ heights: [Int], limit: Int) -> Int? {
        heights.filter { $0 <= ceiling(limit) }.max() ?? heights.min()
    }

    /// La source dépasse-t-elle la qualité maximale ? Une hauteur inconnue ne la dépasse pas.
    static func overLimit(_ s: PlaybackSource, ratings: [String: Rating], limit: Int) -> Bool {
        (ratings[s.id]?.height ?? declaredHeight(s) ?? 0) > ceiling(limit)
    }

    /// Note de `variants` pour un appareil qui lit les types MIME acceptés par
    /// `supports`. Un codec inconnu est supposé lisible. `nil` sans variante.
    static func rate(_ variants: [Variant], limit: Int = 0, supports: (String) -> Bool) -> Rating? {
        guard !variants.isEmpty else { return nil }
        func missing(_ v: Variant) -> [String] {
            var seen = Set<String>()
            return v.codecs.compactMap(Codecs.mimeOf).filter { !supports($0) && seen.insert($0).inserted }
        }
        let ok = variants.filter { missing($0).isEmpty }
        if !ok.isEmpty { return Rating(height: playedHeight(ok.compactMap(\.height), limit: limit)) }
        let best = variants.max { ($0.height ?? 0) < ($1.height ?? 0) }!
        return Rating(height: best.height, unsupported: missing(best))
    }

    /// Hauteur annoncée par la route dans la qualité ou le libellé
    /// (« Bravo - pulse - 1080p - MULTI », « 4K », « FHD »). « HD » seul ne
    /// dit rien (le serveur le met partout) : `nil`.
    static func declaredHeight(_ s: PlaybackSource) -> Int? {
        let text = [s.quality, s.label].compactMap { $0 }.joined(separator: " ")
        let declared = try! NSRegularExpression(pattern: #"(?<![\d])(2160|1440|1080|720|576|480|360|240)[pP]"#)
        if let match = declared.firstMatch(in: text, range: NSRange(text.startIndex..., in: text)),
           let range = Range(match.range(at: 1), in: text) {
            return Int(text[range])
        }
        let words = Set(text.uppercased().split(whereSeparator: { !($0.isASCII && ($0.isLetter || $0.isNumber)) }).map(String.init))
        if words.contains("4K") || words.contains("UHD") { return 2160 }
        if words.contains("FHD") { return 1080 }
        return nil
    }

    /// Range à nouveau `playable` d'après `ratings` (par `PlaybackSource.id`),
    /// ou à défaut la hauteur annoncée. Dans une même langue : les sources HD
    /// d'abord, puis les inconnues, puis les autres de la meilleure à la pire,
    /// puis celles que l'appareil ne sait pas décoder. Le reste de l'ordre
    /// départage ; la langue reste le premier critère.
    ///
    /// `quality` `best` ou `lowest` : de la plus haute à la plus basse, ou
    /// l'inverse ; les inconnues passent après. Les sources au-dessus de
    /// `limit` passent après les autres, la plus basse d'abord.
    static func byQuality(_ playable: [PlaybackSource], ratings: [String: Rating], prefer: Lang = .vf,
                          quality: SourceQuality = .auto, limit: Int = 0) -> [PlaybackSource] {
        let langs = langRank(prefer)
        return stableSorted(playable) { s in
            let rating = ratings[s.id]
            let known = rating?.height ?? declaredHeight(s)
            let h = known ?? 0
            let over = overLimit(s, ratings: ratings, limit: limit)
            let band = if rating?.dead == true || rating?.playableHere == false { 4 }
                else if over { 3 }
                else if known == nil { 1 }
                else if quality != .auto || h >= hdHeight { 0 }
                else { 2 }
            let value = if over || quality == .lowest { h }
                else if quality == .best || h < hdHeight { -h }
                else { 0 }
            return [langs[s.language] ?? 9, band, value]
        }
    }
}
