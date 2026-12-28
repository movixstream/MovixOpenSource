import CryptoKit
import Foundation
import os

/// Source « Vodix » : nos propres vidéos, comme sur le site
/// (`src/services/vodixService.ts`) et `VodixSources.kt` d'Android TV.
///
/// La Main API donne les codes des vidéos d'un film ou d'un épisode. La télé
/// demande ensuite à Vodix, pour chaque code, un défi (GET `/e/<code>/challenge`),
/// le résout (preuve de travail : un nombre dont le SHA-256 de « défi:nombre »
/// commence par `bits` bits à zéro) et l'échange (POST `/e/<code>/source`)
/// contre l'adresse du manifeste HLS, liée à l'IP de la télé et valable 8 h.
///
/// Vodix n'accepte ces appels que d'un site autorisé : le défi et l'échange
/// partent avec l'`Origin` d'un domaine Movix, la lecture (manifeste,
/// segments, sous-titres) avec son `Referer`. Sans eux : 403.
///
/// Une copie 4K que l'appareil ne sait pas décoder s'efface devant une copie
/// plus petite de la même version, quand il y en a une (`forDevice`).
nonisolated struct VodixSources: Sendable {
    struct Listed: Sendable, Equatable {
        var code: String
        var quality: String?
        var language: String?
        var label: String?
    }

    /// Réponse HTTP d'erreur de Vodix, ou réponse illisible (`code` 0).
    enum Failure: Error, Equatable {
        case refused(Int)
        case invalid(String)
    }

    /// Au plus 8 vidéos par titre, comme le site.
    static let maxSources = 8
    /// Nouvel essai d'une vidéo : seulement si le premier a échoué vite, après une courte pause.
    static let retryWithin: TimeInterval = 5
    static let retryDelay: Duration = .milliseconds(600)

    /// Domaine Movix autorisé dans les règles d'accès de Vodix.
    static let siteOrigin = "https://movix.luxe"
    /// User-Agent de navigateur sur tous les appels : le pare-feu de vodix.top
    /// refuse (403) les clients qui ne s'annoncent pas comme un navigateur.
    static let userAgent = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/142.0.0.0 Safari/537.36"
    static let gateHeaders = ["Origin": siteOrigin, "User-Agent": userAgent]
    /// En-têtes de lecture (manifeste, segments, sous-titres).
    static let playHeaders = ["Referer": "\(siteOrigin)/", "User-Agent": userAgent]

    let api: MovixApi
    let session: URLSession
    /// L'appareil décode-t-il du 2160p ?
    let decodes2160p: @Sendable () -> Bool

    init(api: MovixApi, session: URLSession, decodes2160p: @escaping @Sendable () -> Bool = { true }) {
        self.api = api
        self.session = session
        self.decodes2160p = decodes2160p
    }

    func load(_ req: PlayRequest) async -> [PlaybackSource] {
        // Numéros d'anime-sama : l'épisode TMDB demandé serait un autre.
        if req.isAnimeMode { return [] }
        let path = req.isTv ? "api/vodix/tv/\(req.tmdbId)/\(req.season ?? 1)/\(req.episode ?? 1)" : "api/vodix/movie/\(req.tmdbId)"
        guard let body = try? await api.getSource(path: path), !body.pending else { return [] }
        let root = try? JSONSerialization.jsonObject(with: Data(body.body.utf8), options: .fragmentsAllowed)
        guard let (base, listed) = Self.parseList(root) else { return [] }
        let kept = Self.forDevice(Array(listed.prefix(Self.maxSources)), decodes2160p: decodes2160p())
        let log = Logger(subsystem: "com.movix.tvos", category: "sources")
        return await withTaskGroup(of: (Int, PlaybackSource?).self) { group in
            for (index, item) in kept.enumerated() {
                group.addTask {
                    do {
                        // `let` obligatoire : voir `Catalog.load` (`index` ne serait pas écrit en Release).
                        let source = try await openWithRetry(base, item)
                        return (index, source)
                    } catch {
                        log.warning("Vodix \(item.code, privacy: .public) ignorée : \(String(describing: error), privacy: .public)")
                        return (index, nil)
                    }
                }
            }
            var out: [(Int, PlaybackSource)] = []
            for await (index, source) in group { if let source { out.append((index, source)) } }
            return out.sorted { $0.0 < $1.0 }.map(\.1)
        }
    }

    /// Une vidéo refusée disparaît pour toute la séance : une coupure réseau ou
    /// une erreur 5xx passagère est donc retentée une fois. Pas un refus net
    /// (403, 404), ni un échec lent : le lancement attend cette liste.
    private func openWithRetry(_ base: URL, _ item: Listed) async throws -> PlaybackSource {
        let started = Date()
        do {
            return try await open(base, item)
        } catch is CancellationError {
            throw CancellationError()
        } catch {
            let quick = Date().timeIntervalSince(started) < Self.retryWithin
            let passing: Bool = switch error {
            case is URLError: true
            case Failure.refused(let code): code >= 500
            default: false
            }
            guard quick, passing else { throw error }
            try await Task.sleep(for: Self.retryDelay)
            return try await open(base, item)
        }
    }

    /// Échange le défi d'une vidéo et rend la source prête à jouer, avec ses sous-titres.
    private func open(_ base: URL, _ item: Listed) async throws -> PlaybackSource {
        let manifest = try await manifest(base, code: item.code)
        // Un échec des sous-titres ne retire pas la source.
        let subtitles = await subtitles(manifest, language: item.language)
        return PlaybackSource(
            provider: .vodix,
            label: Self.label(item),
            language: Self.language(item.language),
            quality: item.quality,
            host: "vodix",
            streamUrl: manifest.absoluteString,
            kind: .hls,
            subtitles: subtitles,
            headers: Self.playHeaders,
            langTag: Self.langTag(item.language),
            shownLang: Self.shownLang(item.language)
        )
    }

    private func manifest(_ base: URL, code: String) async throws -> URL {
        guard let gateURL = Self.sameOrigin(base, "/e/\(code)/challenge") else { throw Failure.invalid("adresse Vodix invalide") }
        guard let gate = try await getJSON(gateURL, headers: Self.gateHeaders) as? [String: Any] else { throw Failure.invalid("défi refusé") }
        guard let challenge = Self.text(gate, "challenge"),
              let exchange = Self.text(gate, "url").flatMap({ Self.sameOrigin(base, $0) }) else { throw Failure.invalid("défi illisible") }
        let nonce = try await Self.solve(challenge, bits: (gate["bits"] as? NSNumber)?.intValue ?? 0)
        var request = URLRequest(url: exchange, cachePolicy: .reloadIgnoringLocalCacheData)
        request.httpMethod = "POST"
        request.httpBody = try JSONSerialization.data(withJSONObject: ["challenge": challenge, "nonce": nonce])
        request.setValue("application/json", forHTTPHeaderField: "Content-Type")
        for (name, value) in Self.gateHeaders { request.setValue(value, forHTTPHeaderField: name) }
        let (data, response) = try await session.data(for: request)
        let status = (response as? HTTPURLResponse)?.statusCode ?? 0
        guard (200..<300).contains(status) else { throw Failure.refused(status) }
        let answer = (try? JSONSerialization.jsonObject(with: data)) as? [String: Any]
        guard let url = answer.flatMap({ Self.text($0, "url") }).flatMap({ Self.sameOrigin(base, $0) }) else {
            throw Failure.invalid("réponse sans adresse de lecture")
        }
        return url
    }

    /// Sous-titres texte extraits du fichier (`subtitles.json`) et ajoutés dans
    /// le Studio (`external-subtitles`), à côté du manifeste et lus avec son jeton.
    private func subtitles(_ manifest: URL, language: String?) async -> [SubtitleTrack] {
        async let extracted = list(manifest, "subtitles.json")
        async let external = list(manifest, "external-subtitles")
        return Self.parseSubtitles(manifest: manifest, lists: [await extracted, await external], language: language)
    }

    private func list(_ manifest: URL, _ name: String) async -> SendableJSON {
        guard let url = URL(string: name, relativeTo: manifest)?.absoluteURL else { return SendableJSON(nil) }
        return SendableJSON(try? await getJSON(url, headers: Self.playHeaders))
    }

    private func getJSON(_ url: URL, headers: [String: String]) async throws -> Any? {
        var request = URLRequest(url: url, cachePolicy: .reloadIgnoringLocalCacheData)
        for (name, value) in headers { request.setValue(value, forHTTPHeaderField: name) }
        let (data, response) = try await session.data(for: request)
        let status = (response as? HTTPURLResponse)?.statusCode ?? 0
        guard (200..<300).contains(status) else { throw Failure.refused(status) }
        return try JSONSerialization.jsonObject(with: data, options: .fragmentsAllowed)
    }

    // MARK: Règles pures (testées)

    private static func text(_ object: [String: Any], _ key: String) -> String? {
        guard let value = object[key] else { return nil }
        let raw: String? = switch value {
        case let s as String: s
        case let n as NSNumber: n.stringValue
        default: nil
        }
        return raw?.trimmingCharacters(in: .whitespacesAndNewlines).nilIfEmpty
    }

    /// Adresse de `path` sur l'hôte de `base`, ou `nil` si elle mène ailleurs.
    static func sameOrigin(_ base: URL, _ path: String) -> URL? {
        guard let url = URL(string: path, relativeTo: base)?.absoluteURL,
              url.scheme == base.scheme, url.host() == base.host(), url.port == base.port else { return nil }
        return url
    }

    /// `{ base, sources: [{ code, quality, language, label }] }` de la Main API, le meilleur d'abord.
    static func parseList(_ root: Any?) -> (URL, [Listed])? {
        guard let object = root as? [String: Any],
              let raw = text(object, "base"), let base = URL(string: raw),
              let scheme = base.scheme?.lowercased(), scheme == "http" || scheme == "https",
              base.host() != nil else { return nil }
        let listed: [Listed] = (object["sources"] as? [Any] ?? []).compactMap { entry in
            guard let s = entry as? [String: Any], let code = text(s, "code"), isCode(code) else { return nil }
            return Listed(code: code, quality: text(s, "quality"), language: text(s, "language"), label: text(s, "label"))
        }
        guard !listed.isEmpty else { return nil }
        // Tri stable : 4K avant 1080p avant 720p ; à définition égale, MULTi avant VF, puis VFQ, VOSTFR.
        let sorted = listed.enumerated().sorted { a, b in
            let (ha, hb) = (heightOf(a.element.quality), heightOf(b.element.quality))
            if ha != hb { return ha > hb }
            let (ra, rb) = (rankOf(a.element.language), rankOf(b.element.language))
            if ra != rb { return ra < rb }
            return a.offset < b.offset
        }.map(\.element)
        return (base, sorted)
    }

    private static func isCode(_ code: String) -> Bool {
        (4...64).contains(code.count) && code.allSatisfy { $0.isASCII && ($0.isLetter || $0.isNumber || $0 == "_" || $0 == "-") }
    }

    /// Sans décodeur 2160p, une copie 4K est retirée quand une copie plus petite
    /// de la même version existe. Seule, elle reste : le lecteur passe à la
    /// source suivante si elle échoue.
    static func forDevice(_ list: [Listed], decodes2160p: Bool) -> [Listed] {
        if decodes2160p { return list }
        return list.filter { item in
            heightOf(item.quality) < 2160 || !list.contains { other in
                (1..<2160).contains(heightOf(other.quality)) && language(other.language) == language(item.language)
            }
        }
    }

    /// « Vodix 1080p VOSTFR », ou « Vodix » + le libellé posé dans le catalogue.
    static func label(_ item: Listed) -> String {
        if let label = item.label { return "Vodix \(label)" }
        return ["Vodix", item.quality, item.language].compactMap { $0 }.joined(separator: " ")
    }

    /// MULTi, VFF, TRUEFRENCH, VF, FRENCH, VFQ → VF ; VOSTFR ; VO.
    static func language(_ raw: String?) -> Lang {
        switch raw?.trimmingCharacters(in: .whitespaces).uppercased() {
        case nil, "": .unknown
        case "MULTI", "VFF", "TRUEFRENCH", "VF", "FRENCH", "VFQ", "VFI": .vf
        default: SourceParsers.language(raw)
        }
    }

    /// « MULTI » affiché tel quel (son français et VO), rangé comme la VF.
    static func shownLang(_ raw: String?) -> String? {
        raw?.trimmingCharacters(in: .whitespaces).uppercased() == "MULTI" ? "MULTI" : nil
    }

    /// VFQ (doublage québécois) se distingue de la VF ; les autres non.
    static func langTag(_ raw: String?) -> String? {
        raw?.trimmingCharacters(in: .whitespaces).uppercased() == "VFQ" ? "VFQ" : nil
    }

    private static let languageRank = ["MULTI", "VFF", "TRUEFRENCH", "VF", "FRENCH", "VFQ", "VOSTFR", "VO"]

    private static func rankOf(_ value: String?) -> Int {
        languageRank.firstIndex(of: value?.uppercased() ?? "") ?? languageRank.count
    }

    static func heightOf(_ quality: String?) -> Int {
        let text = (quality ?? "").lowercased()
        if text.contains("2160") || text.contains("4k") || text.contains("uhd") { return 2160 }
        guard let match = text.firstMatch(of: /(\d{3,4})p/) else { return 0 }
        return Int(match.1) ?? 0
    }

    /// Le nombre attendu : le premier dont le SHA-256 de « challenge:nombre »
    /// commence par `bits` bits à zéro (32 au plus, comme le site). Calculé
    /// hors du fil principal ; s'arrête si la tâche est annulée.
    @concurrent
    static func solve(_ challenge: String, bits: Int) async throws -> String {
        let want = min(max(bits, 0), 32)
        if want == 0 { return "0" }
        let limit = UInt64(1) << UInt64(32 - want)
        let prefix = Array("\(challenge):".utf8)
        var nonce: UInt64 = 0
        while true {
            var hasher = SHA256()
            hasher.update(data: prefix)
            hasher.update(data: Array(String(nonce).utf8))
            let head = hasher.finalize().withUnsafeBytes { raw in
                (UInt64(raw[0]) << 24) | (UInt64(raw[1]) << 16) | (UInt64(raw[2]) << 8) | UInt64(raw[3])
            }
            if head < limit { return String(nonce) }
            if nonce % 20_000 == 19_999 { try Task.checkCancellation() }
            nonce += 1
        }
    }

    private static let languageCodes = [
        "fre": "fr", "fra": "fr", "fr": "fr", "eng": "en", "en": "en", "spa": "es", "es": "es", "ita": "it", "it": "it",
        "ger": "de", "deu": "de", "de": "de", "por": "pt", "pt": "pt", "ara": "ar", "ar": "ar", "jpn": "ja", "ja": "ja", "kor": "ko", "ko": "ko",
    ]
    private static let languageNames = [
        "fr": "Français", "en": "Anglais", "es": "Espagnol", "it": "Italien", "de": "Allemand", "pt": "Portugais",
        "ar": "Arabe", "ja": "Japonais", "ko": "Coréen",
    ]

    private static func subtitleLang(_ value: String?) -> String {
        let code = (value ?? "").lowercased()
        if let known = languageCodes[code] { return known }
        return (2...3).contains(code.count) && code.allSatisfy({ $0 >= "a" && $0 <= "z" }) ? code : "und"
    }

    /// « Français forcés · SDH » : la langue, puis le libellé d'origine s'il apprend quelque chose.
    private static func subtitleLabel(_ original: String?, lang: String, forced: Bool) -> String {
        let name = languageNames[lang] ?? (lang == "und" ? "Sous-titres" : lang.uppercased())
        let base = forced ? "\(name) forcés" : name
        let text = (original ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
        let generic = text.lowercased().wholeMatch(of: /sous-titres?\s*\d*/) != nil
        let informative = !text.isEmpty && !generic && text.caseInsensitiveCompare(name) != .orderedSame
        return informative ? "\(base) · \(text.prefix(40))" : base
    }

    /// Pistes texte de `lists` (réponses de `subtitles.json` et
    /// `external-subtitles`), sur l'hôte du manifeste. Le français d'abord ; la
    /// piste par défaut : en VO/VOSTFR les français complets, sinon les
    /// français « forcés » s'il y en a.
    static func parseSubtitles(manifest: URL, lists: [SendableJSON], language: String? = nil) -> [SubtitleTrack] {
        struct Sub {
            var url: String
            var lang: String
            var forced: Bool
            var label: String
        }
        let subs: [Sub] = lists.flatMap { ($0.value as? [Any]) ?? [] }.compactMap { entry in
            guard let track = entry as? [String: Any], let raw = text(track, "url") else { return nil }
            if text(track, "format") == "bitmap" { return nil }
            guard let url = URL(string: raw, relativeTo: manifest)?.absoluteURL, url.host() == manifest.host() else { return nil }
            let lang = subtitleLang(text(track, "language"))
            let forced = (track["forced"] as? Bool) == true
            return Sub(url: url.absoluteString, lang: lang, forced: forced, label: subtitleLabel(text(track, "label"), lang: lang, forced: forced))
        }
        .enumerated()
        .sorted { a, b in
            let ka = (a.element.lang == "fr" ? 0 : 1, a.element.forced ? 1 : 0, a.offset)
            let kb = (b.element.lang == "fr" ? 0 : 1, b.element.forced ? 1 : 0, b.offset)
            return ka < kb
        }
        .map(\.element)
        let original = ["VO", "VOSTFR"].contains(language?.trimmingCharacters(in: .whitespaces).uppercased() ?? "")
        let wanted: Int? = original
            ? (subs.firstIndex { $0.lang == "fr" && !$0.forced } ?? subs.firstIndex { $0.lang == "fr" })
            : subs.firstIndex { $0.lang == "fr" && $0.forced }
        return subs.enumerated().map { index, sub in
            SubtitleTrack(url: sub.url, label: sub.label, lang: sub.lang, format: "vtt", isDefault: index == wanted,
                          headers: playHeaders, forced: sub.forced)
        }
    }
}

/// Valeur JSON lue par `JSONSerialization` (tableaux, dictionnaires et
/// scalaires de Foundation, jamais modifiés) : passe d'une tâche à l'autre.
nonisolated struct SendableJSON: @unchecked Sendable {
    let value: Any?
    init(_ value: Any?) { self.value = value }
}

fileprivate extension String {
    nonisolated var nilIfEmpty: String? { isEmpty ? nil : self }
}
