import Foundation

/// En-têtes de lecture par hôte : port fidèle de `MediaHeaders.kt` d'Android TV
/// (lui-même repris de `applyMediaProxyHeaderRules` de l'appli mobile).
/// Appliqué par le relais local à **chaque** requête du lecteur (manifeste,
/// segments, clés, CDN) : les hébergeurs servent leurs segments depuis des
/// domaines frères.
nonisolated enum ProxyHeaders {
    // Un vrai Chrome n'émet jamais Sec-Ch-Ua seul, et la version majeure de
    // l'User-Agent correspond à celle de Sec-Ch-Ua : sinon Fsvid sert son leurre.
    static let signedUserAgent =
        "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/142.0.0.0 Safari/537.36"
    static let secChUa = "\"Chromium\";v=\"142\", \"Not=A?Brand\";v=\"24\", \"Google Chrome\";v=\"142\""
    static let secChUaMobile = "?0"
    static let secChUaPlatform = "\"Windows\""
    static let acceptLanguage = "fr-FR,fr;q=0.9,en-US;q=0.8,en;q=0.7"
    /// Fsvid/Vidzy servent un faux master à tout Accept-Encoding qui n'est pas
    /// exactement celui de Chrome.
    static let chromeAcceptEncoding = "gzip, deflate, br, zstd"
    /// User-Agent de l'extraction Lulu/Veev/Vidara : leur jeton est lié à cette identité.
    static let extractionUserAgent = "Mozilla/5.0 Chrome/143.0.0.0"

    private static let clientHints = ["Sec-Ch-Ua", "Sec-Ch-Ua-Mobile", "Sec-Ch-Ua-Platform"]
    private static let mediaExtensions: Set<String> = ["m3u8", "mpd", "mp4", "m4v", "m4s", "ts", "aac", "m4a", "vtt", "srt", "key"]

    // Un suffixe qui commence par un point ne vaut que pour les sous-domaines.
    private static let providerOrigins: [(hosts: [String], origin: String)] = [
        (["lulustream.com", "luluvdo.com", "luluvdoo.com", "luluvid.com", "lulu.st",
          "streamhihi.com", "cdn1.site", "d00ds.site", "732eg54de642sa.sbs", ".tnmr.org"], "https://lulustream.com"),
        (["veev.to", "veev.pro", "poophq.com", "doods.to", ".veevcdn.co"], "https://veev.to"),
        (["vidara.to", "vidara.so", ".s1q2105.com", ".97bf1.com"], "https://vidara.to"),
    ]

    private static func matchesHost(_ host: String, _ suffix: String) -> Bool {
        suffix.hasPrefix(".") ? host.hasSuffix(suffix) : (host == suffix || host.hasSuffix("." + suffix))
    }

    private static func providerOrigin(for host: String) -> String? {
        providerOrigins.first { entry in entry.hosts.contains { matchesHost(host, $0) } }?.origin
    }

    /// Hôte d'une URL absolue, en minuscules, sans point final ; `nil` si illisible.
    static func hostname(of url: String) -> String? {
        let text = url.trimmingCharacters(in: .whitespacesAndNewlines)
        guard let schemeEnd = text.range(of: "://") else { return nil }
        let scheme = text[..<schemeEnd.lowerBound]
        guard let first = scheme.first, first.isASCII, first.isLetter,
              scheme.allSatisfy({ $0.isASCII && ($0.isLetter || $0.isNumber || "+.-".contains($0)) }) else { return nil }
        let rest = text[schemeEnd.upperBound...]
        let authority = rest.prefix { !"/?#".contains($0) }
        let hostPort = authority.lastIndex(of: "@").map { authority[authority.index(after: $0)...] } ?? authority
        if hostPort.hasPrefix("[") {
            guard let end = hostPort.firstIndex(of: "]") else { return nil }
            return hostPort[...end].lowercased()
        }
        let host = hostPort.prefix { $0 != ":" }
        guard !host.isEmpty else { return nil }
        var lowered = host.lowercased()
        while lowered.hasSuffix(".") { lowered.removeLast() }
        return lowered
    }

    /// En-têtes à envoyer pour `url`, à partir de ceux de la source (`input`).
    /// Les noms sont comparés sans casse ; la valeur posée garde le nom canonique.
    static func apply(_ url: String, _ input: [String: String]) -> [String: String] {
        var headers = input
        guard let host = hostname(of: url) else { return headers }
        let isFsvid = host == "fsvid.lol" || host.hasSuffix(".fsvid.lol")
        let isVidzy = host == "vidzy.org" || host.hasSuffix(".vidzy.org") || host == "vidzy.cc" || host.hasSuffix(".vidzy.cc")
        let origin = providerOrigin(for: host)
        guard isFsvid || isVidzy || origin != nil else { return headers }

        if isFsvid {
            let fsOrigin = host == "fsvid.lol" ? "https://fs13.lol" : "https://fsvid.lol"
            set(&headers, "Origin", fsOrigin)
            set(&headers, "Referer", fsOrigin + "/")
        } else if isVidzy {
            if value(headers, "Referer") == nil { set(&headers, "Referer", "https://vidzy.org/") }
        } else if let origin {
            set(&headers, "Origin", origin)
            set(&headers, "Referer", origin + "/")
        }
        if origin != nil {
            set(&headers, "User-Agent", extractionUserAgent)
            set(&headers, "Accept-Language", acceptLanguage)
            for hint in clientHints {
                if let v = value(headers, hint), !v.isEmpty { set(&headers, hint, v) } else { remove(&headers, hint) }
            }
        } else {
            set(&headers, "Accept-Language", acceptLanguage)
            set(&headers, "Sec-Ch-Ua", secChUa)
            set(&headers, "Sec-Ch-Ua-Mobile", secChUaMobile)
            set(&headers, "Sec-Ch-Ua-Platform", secChUaPlatform)
            set(&headers, "User-Agent", signedUserAgent)
            // Médias seulement : sur une page embed, la réponse compressée serait illisible.
            if isMediaPath(url) { set(&headers, "Accept-Encoding", chromeAcceptEncoding) }
        }
        set(&headers, "Sec-Fetch-Site", "cross-site")
        set(&headers, "Sec-Fetch-Mode", "cors")
        set(&headers, "Sec-Fetch-Dest", "empty")
        return headers
    }

    private static func isMediaPath(_ url: String) -> Bool {
        let path = url.prefix { $0 != "#" }.prefix { $0 != "?" }
        guard let dot = path.lastIndex(of: "."), !path[dot...].contains("/") else { return false }
        return mediaExtensions.contains(path[path.index(after: dot)...].lowercased())
    }

    private static func value(_ headers: [String: String], _ name: String) -> String? {
        headers.first { $0.key.caseInsensitiveCompare(name) == .orderedSame }?.value
    }

    private static func remove(_ headers: inout [String: String], _ name: String) {
        for key in headers.keys where key.caseInsensitiveCompare(name) == .orderedSame { headers[key] = nil }
    }

    private static func set(_ headers: inout [String: String], _ name: String, _ value: String) {
        remove(&headers, name)
        headers[name] = value
    }
}
