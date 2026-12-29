import Foundation

/// Préférences de lecture, au format d'Android TV (`PlaybackPrefs` de `UiPrefs.kt`).
nonisolated struct PlaybackPrefs: Codable, Equatable, Sendable {
    static let off = "off"

    /// Langue audio préférée (code à deux lettres).
    var audio = "fr"
    /// Version préférée pour le choix de la source : « VF », « VOSTFR » ou « VO ».
    var version = "VF"
    /// Sous-titres par version : `off` ou un code de langue ; une version
    /// absente suit la règle d'origine. Couper ceux d'une VF ne les coupe pas en VOSTFR.
    var subtitles: [String: String] = [:]
    /// Les choix faits pendant la lecture deviennent les préférences.
    var remember = true

    init() {}

    init(from decoder: any Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        audio = try c.decodeIfPresent(String.self, forKey: .audio) ?? "fr"
        version = try c.decodeIfPresent(String.self, forKey: .version) ?? "VF"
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

    /// `value` `nil` : retour à la règle d'origine pour `version`.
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

/// Où sont rangées les préférences de lecture (UserDefaults) : une clé par
/// profil relié, une pour la télé sans compte, comme sur Android TV.
nonisolated enum PlaybackSettings {
    static let baseKey = "movix_tv_playback"
    static let autoplayKey = "movix_tv_autoplay_next"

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

    /// Enchaîner l'épisode suivant à la fin d'un épisode (oui par défaut).
    static func autoplayNext(defaults: UserDefaults = .standard) -> Bool {
        defaults.object(forKey: autoplayKey) as? Bool ?? true
    }

    static func setAutoplayNext(_ on: Bool, defaults: UserDefaults = .standard) {
        if on { defaults.removeObject(forKey: autoplayKey) } else { defaults.set(false, forKey: autoplayKey) }
    }
}

/// Sous-titres ouverts d'office d'après la préférence (fonctions pures). Port
/// de `SubtitleAuto.kt`.
nonisolated enum SubtitleAuto {
    enum Decision: Equatable {
        case track(SubtitleTrack)
        case off
        /// Rien dans la langue voulue pour l'instant : les sous-titres en ligne peuvent encore arriver.
        case wait
    }

    /// `pref` : `nil` (règle d'origine), `off` ou un code de langue.
    /// `audioLang` : langue du son lu, `nil` si inconnue.
    static func pick(pref: String?, source: PlaybackSource?, searched: [SubtitleTrack], audioLang: String?) -> Decision {
        guard let source else { return .off }
        let foreign = audioLang != nil && audioLang != "fr"
        let own = source.subtitles.filter { !$0.forced || !foreign }
        guard let pref else {
            // Règle d'origine : français pour une VOSTFR, une VO ou un son étranger, sinon la piste par défaut.
            let nonForced = own.filter { !$0.forced }
            if foreign || source.language == .vostfr || source.language == .vo {
                if let fr = nonForced.first(where: { langOf($0.lang) == "fr" }) ?? searched.first(where: { langOf($0.lang) == "fr" }) {
                    return .track(fr)
                }
                return .off
            }
            return own.first(where: \.isDefault).map(Decision.track) ?? .off
        }
        if pref == PlaybackPrefs.off { return .off }
        let wanted = own.filter { langOf($0.lang) == pref }
        if let track = wanted.first(where: \.isDefault) ?? wanted.first { return .track(track) }
        if let track = searched.first(where: { langOf($0.lang) == pref }) { return .track(track) }
        return .wait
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
