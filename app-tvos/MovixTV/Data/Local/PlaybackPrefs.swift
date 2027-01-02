import Foundation

/// Préférences de lecture, au format d'Android TV (`PlaybackPrefs` de `UiPrefs.kt`).
nonisolated struct PlaybackPrefs: Codable, Equatable, Sendable {
    static let off = "off"

    /// Langue audio préférée (code à deux lettres).
    var audio = "fr"
    /// Version préférée pour le choix de la source : « VF », « VOSTFR » ou « VO ».
    var version = "VF"
    /// Source lancée d'office dans la version préférée.
    var quality = SourceQuality.auto
    /// Sous-titres par version : `off` ou un code de langue ; une version
    /// absente suit la règle d'office. Couper ceux d'une VF ne les coupe pas en VOSTFR.
    var subtitles: [String: String] = [:]
    /// Les choix faits pendant la lecture deviennent les préférences.
    var remember = true

    init() {}

    init(from decoder: any Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        audio = try c.decodeIfPresent(String.self, forKey: .audio) ?? "fr"
        version = try c.decodeIfPresent(String.self, forKey: .version) ?? "VF"
        quality = (try? c.decodeIfPresent(SourceQuality.self, forKey: .quality)) ?? .auto
        subtitles = try c.decodeIfPresent([String: String].self, forKey: .subtitles) ?? [:]
        remember = try c.decodeIfPresent(Bool.self, forKey: .remember) ?? true
    }

    var preferredVersion: Lang { SourceSelector.versionOf(version) }

    func subtitles(for version: Lang) -> String? { subtitles[version.rawValue] }

    func with(version: Lang) -> PlaybackPrefs {
        var next = self
        next.version = version.rawValue
        return next
    }

    func with(audio: String) -> PlaybackPrefs {
        var next = self
        next.audio = audio
        return next
    }

    func with(quality: SourceQuality) -> PlaybackPrefs {
        var next = self
        next.quality = quality
        return next
    }

    /// `value` `nil` : retour à la règle d'office pour `version`.
    func withSubtitles(_ version: Lang, _ value: String?) -> PlaybackPrefs {
        var next = self
        next.subtitles[version.rawValue] = value
        return next
    }

    /// Langues données au lecteur : le français garde ses trois codes.
    static func audioLanguages(_ audio: String) -> [String] {
        audio == "fr" ? ["fr", "fre", "fra"] : [audio]
    }
}

/// Choix de la source au lancement, mêmes valeurs que sur le site.
/// `auto` : la première source en 720p ou plus.
nonisolated enum SourceQuality: String, Codable, CaseIterable, Sendable {
    case auto = "manual", best, lowest
}

/// Où sont rangées les préférences de lecture (UserDefaults) : une clé par
/// profil relié, une pour la télé sans compte, comme sur Android TV.
nonisolated enum PlaybackSettings {
    static let baseKey = "movix_tv_playback"
    static let autoplayKey = "movix_tv_autoplay_next"
    static let maxQualityKey = "movix_tv_max_quality"
    /// Qualités maximales proposées ; 0 : sans limite.
    static let maxQualities = [0, 1080, 720, 480]

    /// Profil dont on lit les préférences : `<compte>_<profil>`, `nil` sans compte relié.
    static func scope(_ account: Account?) -> String? {
        guard let account, !account.userId.isEmpty, !account.profileId.isEmpty else { return nil }
        return "\(account.userId)_\(account.profileId)"
    }

    static func key(_ scope: String?) -> String {
        scope.map { "\(baseKey)_\($0)" } ?? baseKey
    }

    /// Préférences du profil ; à défaut celles de la télé (choisies avant la liaison), sinon par défaut.
    static func prefs(scope: String?, defaults: UserDefaults = .standard) -> PlaybackPrefs {
        func read(_ key: String) -> PlaybackPrefs? {
            defaults.data(forKey: key).flatMap { try? JSONDecoder().decode(PlaybackPrefs.self, from: $0) }
        }
        return scope.flatMap { read(key($0)) } ?? read(baseKey) ?? PlaybackPrefs()
    }

    static func save(_ prefs: PlaybackPrefs, scope: String?, defaults: UserDefaults = .standard) {
        if scope == nil, prefs == PlaybackPrefs() {
            defaults.removeObject(forKey: baseKey)
        } else if let data = try? JSONEncoder().encode(prefs) {
            defaults.set(data, forKey: key(scope))
        }
    }

    /// Qualité maximale de cette télé, commune à tous les profils ; 0 : sans limite.
    static func maxQuality(defaults: UserDefaults = .standard) -> Int {
        let saved = defaults.integer(forKey: maxQualityKey)
        return maxQualities.contains(saved) ? saved : 0
    }

    static func setMaxQuality(_ height: Int, defaults: UserDefaults = .standard) {
        if height == 0 { defaults.removeObject(forKey: maxQualityKey) } else { defaults.set(height, forKey: maxQualityKey) }
    }

    /// Enchaîner l'épisode suivant à la fin d'un épisode (oui par défaut).
    static func autoplayNext(defaults: UserDefaults = .standard) -> Bool {
        defaults.object(forKey: autoplayKey) as? Bool ?? true
    }

    static func setAutoplayNext(_ on: Bool, defaults: UserDefaults = .standard) {
        if on { defaults.removeObject(forKey: autoplayKey) } else { defaults.set(false, forKey: autoplayKey) }
    }
}

/// Son et sous-titres lancés d'office (fonctions pures). Même règle que
/// `src/utils/autoTracks.ts`, qui l'explique ; cas partagés : `tests/fixtures/sous-titres.json`.
nonisolated enum SubtitleAuto {
    enum Decision: Equatable {
        case track(SubtitleTrack)
        case off
        /// Rien dans la langue voulue pour l'instant : les sous-titres en ligne peuvent encore arriver.
        case wait
    }

    /// `pref` : `nil` (règle d'office), `off` ou un code de langue.
    /// `searched` : trouvés en ligne, les meilleurs d'abord.
    /// `audioLang` : langue du son lu, `nil` si inconnue.
    static func pick(pref: String?, source: PlaybackSource?, searched: [SubtitleTrack], audioLang: String?) -> Decision {
        guard let source, pref != PlaybackPrefs.off else { return .off }
        let own = source.subtitles
        let foreign = audioLang != nil && audioLang != "fr"
        if let pref {
            func right(_ t: SubtitleTrack) -> Bool { langOf(t.lang) == pref && !(foreign && t.forced) }
            let found = own.first { right($0) && $0.isDefault } ?? own.first(where: right) ?? searched.first(where: right)
            return found.map(Decision.track) ?? .wait
        }
        let vostfr = source.language == .vostfr
        func full(_ t: SubtitleTrack) -> Bool { langOf(t.lang) == "fr" && !t.forced }
        let found: SubtitleTrack? = if audioLang == "fr" {
            own.first { langOf($0.lang) == "fr" && $0.forced }
        } else if audioLang == nil, !vostfr {
            own.first(where: \.isDefault)
        } else {
            // VOSTFR sans fichier : ses sous-titres sont presque toujours déjà dans l'image.
            own.first(where: full) ?? (vostfr ? nil : searched.first(where: full))
        }
        return found.map(Decision.track) ?? .off
    }

    /// Piste audio à lancer, `nil` pour garder celle du lecteur. `wanted` :
    /// langue réglée, français au départ. Une version originale sous-titrée
    /// garde le son d'origine.
    static func audio(_ languages: [String?], wanted: String, original: Bool) -> Int? {
        languages.firstIndex { lang in original && wanted == "fr" ? lang != nil && lang != "fr" : lang == wanted }
    }

    /// Version qui sert de clé à la préférence de sous-titres : le son lu
    /// d'abord, sinon ce qu'annonce la source ; inconnue = VO.
    static func version(source: Lang?, audioLang: String?) -> Lang {
        if audioLang == "fr" { return .vf }
        switch source {
        case .vf: return audioLang != nil ? .vo : .vf
        case .vostfr: return .vostfr
        default: return .vo
        }
    }

    /// Code à deux lettres (« fr ») d'un code ou d'un nom tel que les sources
    /// l'écrivent (« fr-FR », « fre », « French », « Français ») ; `nil` pour « und ».
    static func langOf(_ raw: String?) -> String? {
        guard let s = raw?.trimmingCharacters(in: .whitespaces).lowercased(), !s.isEmpty else { return nil }
        guard let head = s.split(whereSeparator: { "-_ (,".contains($0) }).first.map(String.init) else { return nil }
        if undefined.contains(head) { return nil }
        if let code = names[head] { return code }
        return (2...3).contains(head.count) && head.allSatisfy(\.isLetter) ? head : nil
    }

    private static let undefined: Set<String> = ["und", "mul", "zxx", "unk", "mis"]

    private static let names: [String: String] = [
        "fre": "fr", "fra": "fr", "french": "fr", "français": "fr", "francais": "fr",
        "eng": "en", "english": "en", "anglais": "en",
        "spa": "es", "spanish": "es", "espagnol": "es", "español": "es",
        "ger": "de", "deu": "de", "german": "de", "allemand": "de", "deutsch": "de",
        "ita": "it", "italian": "it", "italien": "it", "italiano": "it",
        "por": "pt", "pob": "pt", "portuguese": "pt", "portugais": "pt", "português": "pt",
        "dut": "nl", "nld": "nl", "dutch": "nl", "néerlandais": "nl",
        "ara": "ar", "arabic": "ar", "arabe": "ar",
        "rus": "ru", "russian": "ru", "russe": "ru",
        "tur": "tr", "turkish": "tr", "turc": "tr",
        "pol": "pl", "polish": "pl", "polonais": "pl",
        "jpn": "ja", "japanese": "ja", "japonais": "ja",
        "kor": "ko", "korean": "ko", "coréen": "ko",
        "chi": "zh", "zho": "zh", "chinese": "zh", "chinois": "zh",
        "rum": "ro", "ron": "ro", "romanian": "ro", "roumain": "ro",
    ]
}
