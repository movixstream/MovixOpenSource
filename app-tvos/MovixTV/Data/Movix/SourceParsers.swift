import Foundation

/// Lecture des réponses des routes de sources de la Main API. Portage de
/// `SourceParsers.kt` d'Android TV. Fonctions pures et tolérantes : un champ
/// absent ou d'un autre type donne une liste vide, jamais une erreur.
///
/// Entrée : la racine JSON telle que la rend `JSONSerialization` (`Any?`).
/// La télé ne demande plus au serveur d'extraire les lecteurs (`?resolve=1`) :
/// un `m3u8Url` posé par le serveur reste lu s'il arrive.
nonisolated enum SourceParsers {
    // MARK: Hôtes

    /// User-Agent de navigateur (celui de `MediaHeaders.SIGNED_USER_AGENT` d'Android).
    static let signedUserAgent =
        "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/142.0.0.0 Safari/537.36"

    /// Hôte d'une URL, en minuscules, sans port ni point final (`MediaHeaders.hostnameOf`).
    static func hostnameOf(_ url: String) -> String? {
        let trimmed = url.trimmingCharacters(in: .whitespacesAndNewlines)
        guard let match = trimmed.firstMatch(of: /^[a-zA-Z][a-zA-Z0-9+.\-]*:\/\/([^\/?#]*)/) else { return nil }
        let authority = String(match.1)
        let hostPort = authority.lastIndex(of: "@").map { String(authority[authority.index(after: $0)...]) } ?? authority
        if hostPort.hasPrefix("[") {
            guard let end = hostPort.firstIndex(of: "]") else { return nil }
            return String(hostPort[...end]).lowercased()
        }
        let host = hostPort.split(separator: ":", maxSplits: 1, omittingEmptySubsequences: false).first.map(String.init) ?? ""
        guard !host.isEmpty else { return nil }
        var lower = host.lowercased()
        while lower.hasSuffix(".") { lower.removeLast() }
        return lower
    }

    // MARK: Règles communes

    static func isPending(_ root: Any?) -> Bool { J(root)["pending"].bool }

    static func language(_ raw: String?) -> Lang {
        guard let s = raw?.trimmingCharacters(in: .whitespacesAndNewlines).lowercased() else { return .unknown }
        if s.contains("vostfr") || s == "vost" { return .vostfr }
        if s.hasPrefix("vf") || s.contains("french") || s.contains("français") || s.contains("francais") || s == "fr" || s.contains("truefrench") {
            return .vf
        }
        if s.hasPrefix("vo") || s.contains("english") || s == "en" { return .vo }
        return .unknown
    }

    private static let hosts = [
        "voe", "vidmoly", "vidzy", "uqload", "sibnet", "veev", "doodstream", "dood", "lulustream", "lulu",
        "vidara", "seekstreaming", "smoothpre", "minochinos", "darkibox", "supervideo", "dropload", "oneupload", "fsvid",
    ]

    /// Hébergeur reconnu dans l'URL (« voe », « uqload »…), ou `nil`.
    static func hoster(_ url: String?) -> String? {
        guard let url, let host = hostnameOf(url) else { return nil }
        switch hosts.first(where: { host.contains($0) }) {
        case "dood": return "doodstream"
        case "lulu": return "lulustream"
        case let h: return h
        }
    }

    /// Hébergeurs dont le relais sert un fichier MP4 et non un manifeste HLS.
    private static let fileHosts: Set<String> = ["uqload", "doodstream", "sibnet", "veev"]

    static func kindFor(_ streamUrl: String, host: String?) -> StreamKind {
        let lower = streamUrl.lowercased()
        let path = lower.split(separator: "?", maxSplits: 1, omittingEmptySubsequences: false).first.map(String.init) ?? lower
        if lower.contains(".m3u8") || lower.contains("m3u8%") { return .hls }
        if path.hasSuffix(".mp4") || lower.contains(".mp4%") || lower.contains(".mp4&") { return .file }
        if let host, fileHosts.contains(host) { return .file }
        return .hls
    }

    private static func subtitles(_ e: J) -> [SubtitleTrack] {
        e.list.compactMap { s in
            guard let url = s["url"].str, url.hasPrefix("https://") else { return nil }
            let lang = s["lang"].str ?? "und"
            return SubtitleTrack(url: url, label: s["label"].str ?? lang.uppercased(), lang: lang,
                                 format: s["format"].str ?? "vtt", isDefault: s["default"].bool)
        }
    }

    /// Un lecteur « embed » des routes catalogue, avec son éventuel `m3u8Url`.
    private static func player(
        _ provider: Provider,
        _ p: J,
        _ lang: Lang,
        label: (String?) -> String,
        quality: String? = nil,
        urlKeys: [String] = ["url", "link", "decoded_url"]
    ) -> PlaybackSource? {
        let embed = urlKeys.lazy.compactMap { p[$0].str }.first
        let m3u8 = p["m3u8Url"].str
        if embed == nil && m3u8 == nil { return nil }
        let host = hoster(embed)
        return PlaybackSource(
            provider: provider,
            label: label(host),
            language: lang,
            quality: quality,
            host: host,
            embedUrl: embed,
            streamUrl: m3u8,
            kind: m3u8.map { kindFor($0, host: host) } ?? .hls,
            subtitles: subtitles(p["subtitles"])
        )
    }

    private static func hostLabel(_ host: String?, _ fallback: String?) -> String {
        host.map(hosterLabel) ?? fallback ?? "Lecteur"
    }

    /// Noms d'hébergeurs du site (`src/utils/hosterRegistry.ts`, HOSTER_LABELS).
    private static let hosterLabels: [String: String] = [
        "voe": "Voe", "vidmoly": "Vidmoly", "uqload": "Uqload", "sibnet": "Sibnet", "veev": "Veev",
        "doodstream": "DoodStream", "darkibox": "Darkibox", "dropload": "Dropload", "fsvid": "Fsvid",
        "lulustream": "LuluStream", "vidara": "Vidara", "seekstreaming": "SeekStreaming", "smoothpre": "SmoothPre",
        "minochinos": "Minochinos", "vidzy": "Vidzy", "supervideo": "Supervideo", "oneupload": "OneUpload",
    ]

    /// « doodstream » → « DoodStream » ; un id inconnu prend une majuscule, comme sur le site.
    static func hosterLabel(_ id: String) -> String {
        hosterLabels[id.lowercased()] ?? capitalizedFirst(id)
    }

    /// Nom d'un lecteur extrait sur la télé : hébergeur puis langue, sans le site d'origine.
    static func extractedLabel(host: String, lang: Lang, tag: String? = nil) -> String {
        [hosterLabel(host), tag ?? lang.label].compactMap { $0 }.joined(separator: " ")
    }

    /// Nom de lecteur rendu par une route : « premium » est le Fsvid de FStream.
    private static func playerName(_ raw: String?, _ host: String?) -> String? {
        if host == "fsvid" || raw?.caseInsensitiveCompare("premium") == .orderedSame { return "Fsvid" }
        return raw
    }

    private static func capitalizedFirst(_ s: String) -> String {
        guard let first = s.first else { return s }
        return first.uppercased() + s.dropFirst()
    }

    // MARK: /api/links

    static func links(_ root: Any?) -> [PlaybackSource] {
        let r = J(root)
        let data = r["data"]
        let links = data.isArray ? (data.list.first ?? J(nil))["links"] : data["links"]
        let m3u8By = r["m3u8ByPlayer"]
        let subsBy = r["subtitlesByPlayer"]
        var n = 0
        return links.list.compactMap { l in
            guard let url = l.str ?? l["url"].str else { return nil }
            let parsed = language(l["language"].str)
            let lang = parsed == .unknown ? Lang.vf : parsed
            let host = hoster(url)
            let path = url.split(separator: "?", maxSplits: 1, omittingEmptySubsequences: false).first.map(String.init) ?? url
            if path.lowercased().hasSuffix(".mp4") {
                return PlaybackSource(provider: .links, label: l["label"].str ?? "Viblix", language: lang,
                                      host: host, streamUrl: url, kind: .file)
            }
            // Comme le site : « uqload.cx · Lecteur Movix 2 » (domaine sans www).
            n += 1
            let domain = hostnameOf(url).map { $0.hasPrefix("www.") ? String($0.dropFirst(4)) : $0 }
            let label: String
            if host == "seekstreaming" {
                label = "SeekStreaming \(n)"
            } else if let domain {
                label = "\(domain) · Lecteur Movix \(n)"
            } else {
                label = "Lecteur Movix \(n)"
            }
            let m3u8 = m3u8By[url].str
            return PlaybackSource(
                provider: .links, label: label, language: lang, host: host,
                embedUrl: url, streamUrl: m3u8, kind: m3u8.map { kindFor($0, host: host) } ?? .hls,
                subtitles: subtitles(subsBy[url])
            )
        }
    }

    // MARK: /api/tmdb (« Lecteurs Multi » sur le site)

    static func coflix(_ root: Any?) -> [PlaybackSource] {
        let r = J(root)
        let current = r["current_episode"]["player_links"].list
        let players = current.isEmpty ? r["player_links"].list : current
        return players.enumerated().compactMap { i, p in
            let parsed = language(p["language"].str)
            let lang = parsed == .unknown ? Lang.vf : parsed
            // `quality` est le nom du lecteur (« Voe / HD ») : seule sa première partie s'affiche.
            let name = p["quality"].str
                .map { String($0.split(separator: "/", maxSplits: 1, omittingEmptySubsequences: false).first ?? "") }
                .map { $0.trimmingCharacters(in: .whitespaces) }
                .flatMap { $0.isEmpty ? nil : $0 }
            return player(.coflix, p, lang, label: { h in playerName(name, h) ?? name ?? hostLabel(h, "Source \(i + 1)") },
                          urlKeys: ["decoded_url", "clone_url", "url"])
        }
    }

    // MARK: /api/imdb (Omega, films)

    static func omega(_ root: Any?) -> [PlaybackSource] {
        J(root)["player_links"].list.enumerated().compactMap { i, p in
            player(.omega, p, .vf, label: { h in p["player"].str.map(capitalizedFirst) ?? hostLabel(h, "Lecteur \(i + 1)") },
                   quality: p["is_hd"].bool ? "HD" : nil, urlKeys: ["link", "url"])
        }
    }

    // MARK: /api/purstream (Bravo)

    /// En-têtes de l'adresse directe de Bravo : ceux que pose l'extension du
    /// site, plus un User-Agent de navigateur (le CDN refuse les autres clients).
    static let bravoHeaders: [String: String] = [
        "Referer": "https://purstream.mx/",
        "Origin": "https://purstream.mx",
        "User-Agent": signedUserAgent,
    ]

    /// Sans clé, le serveur rend l'adresse directe du CDN : lisible avec
    /// `bravoHeaders`. Avec une clé, une adresse signée de son relais
    /// (`/cinep-proxy`), sans en-tête à ajouter.
    static func purstream(_ root: Any?) -> [PlaybackSource] {
        J(root)["sources"].list.compactMap { s in
            guard let url = s["url"].str else { return nil }
            let name = (s["name"].str ?? "Bravo")
                .replacing(/^pur\s*\|\s*/.ignoresCase(), with: "")
                .replacingOccurrences(of: " | ", with: " - ")
            let format = s["format"].str?.lowercased() ?? ""
            let parsed = language(name)
            return PlaybackSource(
                provider: .purstream, label: name, language: parsed == .unknown ? .vf : parsed,
                streamUrl: url, kind: format.contains("mp4") ? .file : kindFor(url, host: nil),
                headers: url.contains("/cinep-proxy") ? [:] : bravoHeaders
            )
        }
    }

    // MARK: /api/fstream

    static func fstream(_ root: Any?, episode: Int?) -> [PlaybackSource] {
        let r = J(root)
        let groups = episode.map { r["episodes"][String($0)]["languages"] } ?? r["players"]
        let order = episode != nil ? ["VF", "VOSTFR", "VOENG", "Default"] : ["VFQ", "VFF", "VOSTFR", "Default"]
        guard let obj = groups.object else { return [] }
        // Les clés hors de l'ordre connu suivent, triées (un dictionnaire n'a pas d'ordre).
        let keys = order.filter { obj[$0] != nil } + obj.keys.filter { !order.contains($0) }.sorted()
        return keys.flatMap { cat -> [PlaybackSource] in
            let lang = cat == "Default" ? Lang.vf : language(cat)
            return J(obj[cat]).list.compactMap { p in
                // Site : « VFF - Vidzy HD » (nom du lecteur puis qualité).
                player(.fstream, p, lang, label: { h in
                    ["\(cat) - \(playerName(p["player"].str, h) ?? hostLabel(h, nil))", p["quality"].str]
                        .compactMap { $0 }.joined(separator: " ")
                }, quality: p["quality"].str)
            }
        }
    }

    /// Wiflix, 1J1F, SwiftFlow : `players.{vf,vostfr}` (film) ou `episodes[N].{vf,vostfr}` (série).
    static func vfVostfr(_ provider: Provider, _ root: Any?, episode: Int?) -> [PlaybackSource] {
        let r = J(root)
        let container = episode.map { r["episodes"][String($0)] } ?? r["players"]
        return [("vf", Lang.vf), ("vostfr", Lang.vostfr)].flatMap { key, lang in
            container[key].list.compactMap { p in
                let name = playerName(p["label"].str ?? p["name"].str, nil)
                return player(provider, p, lang, label: { h in
                    "\(provider.label) \(lang.label ?? "") - \(playerName(name, h) ?? hostLabel(h, nil))"
                }, quality: p["label"].str.flatMap { $0.contains("p") ? $0 : nil })
            }
        }
    }

    /// Fichiers MP4 annoncés par SwiftFlow (bloc `mp4.entries`, jamais d'URL) :
    /// une source à résoudre par entrée, via la route signée des télés.
    static func swiftfluxEntries(_ root: Any?) -> [PlaybackSource] {
        let block = J(root)["mp4"]
        guard block["available"].bool else { return [] }
        return block["entries"].list.compactMap { e in
            guard let index = e["index"].str.flatMap({ Int($0) }) else { return nil }
            let parsed = language(e["language"].str)
            let lang = parsed == .unknown ? Lang.vf : parsed
            let quality = e["quality"].str
            return PlaybackSource(
                provider: .swiftflux,
                label: "SwiftFlux \(lang.label ?? "")" + (quality.map { " - \($0)" } ?? ""),
                language: lang,
                quality: quality,
                kind: .file,
                mp4Index: index
            )
        }
    }

    /// Flux HLS annoncé par MiamMiam (VoltaFlux, bloc `hls.entries`, jamais
    /// d'URL). Une seule source par titre, dont l'URL se demande au moment de lire.
    static func voltaflux(_ root: Any?) -> [PlaybackSource] {
        let block = J(root)["hls"]
        guard block["available"].bool, let e = block["entries"].list.first else { return [] }
        let parsed = language(e["language"].str)
        let lang = parsed == .unknown ? Lang.vf : parsed
        let quality = e["quality"].str
        return [
            PlaybackSource(
                provider: .voltaflux,
                label: "\(Provider.voltaflux.label) \(lang.label ?? "")" + (quality.map { " - \($0)" } ?? ""),
                language: lang,
                quality: quality,
                kind: .hls,
                onDemand: true
            ),
        ]
    }

    // MARK: /api/cpasmal (Viper)

    /// Site : « Viper VF - voe 1 » pour un film, le serveur seul pour une série.
    static func viper(_ root: Any?, isTv: Bool = false) -> [PlaybackSource] {
        let r = J(root)
        return [("vf", Lang.vf), ("vostfr", Lang.vostfr)].flatMap { key, lang in
            r["links"][key].list.enumerated().compactMap { i, p in
                player(.viper, p, lang, label: { h in
                    let server = p["server"].str ?? hostLabel(h, nil)
                    return isTv ? server : "Viper \(lang.label ?? "") - \(server) \(i + 1)"
                }, quality: "HD")
            }
        }
    }

    // MARK: /api/kisskh

    static func kisskh(_ root: Any?) -> [PlaybackSource] {
        let r = J(root)
        // Sous-titres : seuls les SRT en clair (les `txt*` sont chiffrés).
        let subs: [SubtitleTrack] = r["subtitles"].list.compactMap { s in
            guard s["cipher"]["mode"].str == "none" else { return nil }
            guard let url = s["proxyUrl"].str ?? s["sourceUrl"].str else { return nil }
            let lang = s["lang"].str ?? "und"
            return SubtitleTrack(url: url, label: s["label"].str ?? lang, lang: lang, format: s["format"].str ?? "srt")
        }
        return r["sources"].list.compactMap { s in
            guard let url = s["url"].str else { return nil }
            return PlaybackSource(provider: .kisskh, label: "KissKH", language: .vostfr, streamUrl: url,
                                  kind: s["type"].str == "mp4" ? .file : .hls, subtitles: subs)
        }
    }

    // MARK: /api/drama (Vox, séries)

    static func vox(_ root: Any?) -> [PlaybackSource] {
        J(root)["data"].list.compactMap { p in
            player(.vox, p, .vostfr, label: { h in p["name"].str ?? hostLabel(h, nil) }, urlKeys: ["link", "url"])
        }
    }
}

/// Accès JSON tolérants sur une valeur de `JSONSerialization`, comme les
/// extensions de `SourceParsers.kt` : un mauvais type donne « rien ».
private nonisolated struct J {
    let value: Any?

    init(_ value: Any?) { self.value = value }

    subscript(key: String) -> J { J((value as? [String: Any])?[key]) }

    var object: [String: Any]? { value as? [String: Any] }
    var isArray: Bool { value is [Any] }
    var list: [J] { (value as? [Any])?.map(J.init) ?? [] }

    /// Texte non vide ; un nombre ou un booléen donne son écriture JSON.
    var str: String? {
        let text: String?
        switch value {
        case let s as String:
            text = s
        case let n as NSNumber:
            text = CFGetTypeID(n) == CFBooleanGetTypeID() ? (n.boolValue ? "true" : "false") : n.stringValue
        default:
            text = nil
        }
        guard let text, !text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty else { return nil }
        return text
    }

    /// Vrai pour `true` (ou le texte « true »), faux sinon.
    var bool: Bool {
        switch value {
        case let n as NSNumber:
            return CFGetTypeID(n) == CFBooleanGetTypeID() && n.boolValue
        case let s as String:
            return s.lowercased() == "true"
        default:
            return false
        }
    }
}
