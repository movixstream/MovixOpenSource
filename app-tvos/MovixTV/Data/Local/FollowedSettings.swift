import Foundation

/// Réglages de la télé qui suivent le profil relié, rangés dans le compte sous les clés du site.
/// `nil` : inconnu. Fonctions pures, mêmes règles que `FollowedSettings.kt` et `followed.ts` ;
/// cas communs : `tests/fixtures/reglages.json`.
nonisolated struct FollowedSettings: Codable, Equatable, Sendable {
    var language: String?
    var autoplay: Bool?
    /// Secondes avant l'écran de veille ; 0 : coupé. Sur Apple TV, c'est le système qui l'a : lu, jamais appliqué.
    var saver: Int?
    var subtitles: SubtitleStyle?
    var quality: String?
    /// « VO » n'existe pas sur le site : elle n'y est pas écrite.
    var version: String?
    var partyName: String?

    private static let languageKey = "user_language"
    private static let autoplayKey = "playerAutoNextEpisodePref"
    private static let saverKey = "screensaver_enabled"
    private static let saverSecondsKey = "screensaver_timeout"
    private static let subtitlesKey = "subtitleStyle"
    private static let sourcesKey = "settings_source_priority_prefs"
    private static let partyNameKey = "watchPartyNickname"

    /// Clés du profil concernées.
    static let keys: Set<String> = [languageKey, autoplayKey, saverKey, saverSecondsKey, subtitlesKey, sourcesKey, partyNameKey]

    static let tvDefaults = FollowedSettings(autoplay: true, saver: 300, subtitles: SubtitleStyle(), quality: "manual", version: "VF")
    private static let siteDefaults: FollowedSettings = {
        var site = tvDefaults
        site.saver = 0
        site.subtitles?.background = 40
        return site
    }()

    // MARK: Lecture

    /// Réglages que le compte connaît ; absent : la télé garde le sien.
    static func read(_ account: [String: String]) -> FollowedSettings {
        let movies = sources(account[sourcesKey]).flatMap(Self.movies)
        let first = movies.map(order)?.first { $0["enabled"] as? Bool == true && ["vf", "vostfr"].contains($0["id"] as? String) }
        return FollowedSettings(
            language: account[languageKey].flatMap { ["fr", "en"].contains($0) ? $0 : nil },
            autoplay: account[autoplayKey].flatMap(Bool.init),
            saver: account[saverKey].map { on in
                on == "true" ? account[saverSecondsKey].flatMap(Int.init).flatMap { $0 > 0 ? $0 : nil } ?? 60 : 0
            },
            subtitles: object(account[subtitlesKey]).map(readSubtitles),
            quality: (movies?["qualitySort"] as? String).flatMap(SourceQuality.init)?.rawValue,
            version: (first?["id"] as? String)?.uppercased(),
            partyName: account[partyNameKey].flatMap { $0.trimmingCharacters(in: .whitespaces).isEmpty ? nil : $0 }
        )
    }

    private static func readSubtitles(_ s: [String: Any]) -> SubtitleStyle {
        let color = (s["color"] as? String)?.lowercased()
        let hex = color.flatMap(SubtitleStyle.hexValue) == nil ? "#ffffff" : color!
        var style = SubtitleStyle()
        style.size = s["fontSizeMode"] as? String == "auto" ? 100 : Int((((s["fontSizePx"] as? Double) ?? 24) / 24 * 100).rounded())
        style.color = SubtitleStyle.colors.first { SubtitleStyle.hex($0) == hex } ?? hex
        style.background = s["backgroundEnabled"] as? Bool == false ? 0 : Int((((s["backgroundOpacity"] as? Double) ?? 0.4) * 100).rounded())
        // À mi-chemin entre les deux hauteurs que la télé propose.
        style.position = (s["bottomOffsetPx"] as? Double) ?? 96 >= 158 ? "raised" : "bottom"
        style.outline = s["edgeStyle"] as? String == "outline"
        style.font = font(s["fontFamily"] as? String)
        return style
    }

    /// Polices du site sans équivalent ici : la plus proche.
    private static func font(_ site: String?) -> String {
        switch site {
        case "arial", "verdana", "trebuchet", "tahoma": "system"
        case let id? where id != "system" && SubtitleStyle.fonts.contains(id): id
        default: "standard"
        }
    }

    // MARK: Écriture

    /// Clés du compte à réécrire pour y porter `change`.
    static func write(_ account: [String: String], _ change: FollowedSettings) -> [String: String] {
        let now = read(account)
        var out: [String: String] = [:]
        if let language = change.language, language != now.language { out[languageKey] = language }
        if let autoplay = change.autoplay, autoplay != now.autoplay { out[autoplayKey] = "\(autoplay)" }
        if let saver = change.saver, saver != now.saver {
            out[saverKey] = "\(saver > 0)"
            if saver > 0 { out[saverSecondsKey] = "\(saver)" }
        }
        if let subtitles = change.subtitles, subtitles != now.subtitles {
            out[subtitlesKey] = text(writeSubtitles(object(account[subtitlesKey]), subtitles))
        }
        if let name = change.partyName, name != now.partyName { out[partyNameKey] = name }

        let quality = change.quality == now.quality ? nil : change.quality
        let version = change.version == now.version || change.version == "VO" ? nil : change.version?.lowercased()
        // Format plus récent que l'appli : jamais modifié.
        guard quality != nil || version != nil, sourcesVersion(object(account[sourcesKey])) <= 5 else { return out }
        var sources = sources(account[sourcesKey]) ?? noSources
        var categories = sources["categories"] as? [String: Any] ?? [:]
        var movies = Self.movies(sources) ?? [:]
        if let quality { movies["qualitySort"] = quality }
        if let version {
            movies["languageOrder"] = [["id": version, "enabled": true]] + order(movies).filter { $0["id"] as? String != version }
            // Comme sur le site quand on reclasse la liste à la main.
            movies["pinnedLanguage"] = NSNull()
        }
        categories["moviesTv"] = movies
        sources["categories"] = categories
        out[sourcesKey] = text(sources)
        return out
    }

    /// Seuls les champs qui changent ce que la télé montre sont réécrits.
    private static func writeSubtitles(_ old: [String: Any]?, _ next: SubtitleStyle) -> [String: Any] {
        let now = old.map(readSubtitles)
        var s = old ?? ["version": 3]
        if now?.size != next.size {
            s["fontSizeMode"] = "manual"
            s["fontSizePx"] = Int((Double(next.size * 24) / 100).rounded())
        }
        if now?.color != next.color { s["color"] = SubtitleStyle.hex(next.color) }
        if now?.background != next.background {
            s["backgroundEnabled"] = next.background > 0
            if next.background > 0 { s["backgroundOpacity"] = Double(next.background) / 100 }
        }
        if now?.position != next.position { s["bottomOffsetPx"] = next.raised ? 220 : 96 }
        if now?.outline != next.outline { s["edgeStyle"] = next.outline ? "outline" : "none" }
        if now?.font != next.font { s["fontFamily"] = next.font == "system" ? "arial" : next.font }
        return s
    }

    // MARK: Première synchronisation

    /// Un vrai choix du compte gagne ; s'il n'a rien, ou la valeur d'origine du site, le vrai choix
    /// de la télé y est écrit. `pending` : clés déjà changées sur la télé.
    static func first(_ account: [String: String], tv: FollowedSettings, pending: Set<String>) -> [String: String] {
        let now = read(account)
        func kept<T: Equatable>(_ field: KeyPath<FollowedSettings, T?>, _ keys: String...) -> T? {
            guard let value = tv[keyPath: field], value != tvDefaults[keyPath: field], pending.isDisjoint(with: keys) else { return nil }
            let known = now[keyPath: field]
            return known == nil || known == siteDefaults[keyPath: field] ? value : nil
        }
        return write(account, FollowedSettings(
            language: kept(\.language, languageKey),
            autoplay: kept(\.autoplay, autoplayKey),
            saver: kept(\.saver, saverKey, saverSecondsKey),
            subtitles: kept(\.subtitles, subtitlesKey),
            quality: kept(\.quality, sourcesKey),
            version: kept(\.version, sourcesKey),
            partyName: kept(\.partyName, partyNameKey)
        ))
    }

    // MARK: Sources

    /// Sources quand le compte n'a rien : le site ignore l'objet si une liste manque, et complète celles qui sont vides.
    private static var noSources: [String: Any] {
        object("""
        {"version":5,"categories":{"moviesTv":{"qualitySort":"manual","sourceOrder":[],"hosterOrder":[],"languageOrder":[],\
        "overrides":{},"pinnedSource":null,"pinnedHoster":null,"pinnedLanguage":null},"anime":{"languageOrder":[],"hosterOrder":[],\
        "overrides":{},"pinnedLanguage":null,"pinnedHoster":null}},"customHosters":[],"patternOverrides":{},"updatedAt":0}
        """) ?? [:]
    }

    private static func sourcesVersion(_ s: [String: Any]?) -> Double { s?["version"] as? Double ?? 0 }

    private static func movies(_ s: [String: Any]) -> [String: Any]? {
        (s["categories"] as? [String: Any])?["moviesTv"] as? [String: Any]
    }

    private static func order(_ movies: [String: Any]) -> [[String: Any]] {
        (movies["languageOrder"] as? [Any] ?? []).compactMap { $0 as? [String: Any] }
    }

    /// Sources lisibles par l'appli ; `nil` : rien, ou un format plus récent.
    private static func sources(_ raw: String?) -> [String: Any]? {
        guard let s = object(raw), (1...5).contains(sourcesVersion(s)), movies(s) != nil,
              (s["categories"] as? [String: Any])?["anime"] is [String: Any] else { return nil }
        return s
    }

    private static func object(_ raw: String?) -> [String: Any]? {
        raw.flatMap { try? JSONSerialization.jsonObject(with: Data($0.utf8)) as? [String: Any] }
    }

    private static func text(_ object: [String: Any]) -> String? {
        (try? JSONSerialization.data(withJSONObject: object, options: [.sortedKeys, .withoutEscapingSlashes])).map { String(decoding: $0, as: UTF8.self) }
    }
}
