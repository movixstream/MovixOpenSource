import Foundation

/// Traduction des répliques par les services publics de Google Traduction et
/// de Microsoft. Port de `src/services/subtitles/translate.ts` du site : quand
/// un point d'accès refuse, le suivant prend le relais et reste en tête.
///
/// Pas de repli réplique par réplique : des centaines de requêtes d'un coup
/// font bloquer l'adresse IP pendant des heures.
actor SubtitleTranslator {
    typealias Post = @Sendable (URLRequest) async throws -> Data

    enum Endpoint: Sendable, Equatable {
        /// Un seul texte, les répliques collées par un séparateur.
        case gtx(host: String)
        /// Un paramètre `q` par réplique.
        case dictionary
        /// Traducteur d'Edge : une liste de répliques en JSON.
        case microsoft
    }

    static let endpoints: [Endpoint] = [.gtx(host: "translate.googleapis.com"), .microsoft, .dictionary, .gtx(host: "clients5.google.com")]
    static let separator = "\n\n||||\n\n"
    /// Taille d'un bloc, en octets (l'arabe ou le chinois en prennent plus par signe).
    static let maxBytes = 4000

    private var preferred = 0
    private let post: Post

    init(post: @escaping Post) { self.post = post }

    init(session: URLSession) {
        post = { request in
            let (data, response) = try await session.data(for: request)
            guard (response as? HTTPURLResponse)?.statusCode == 200 else { throw URLError(.badServerResponse) }
            return data
        }
    }

    /// Répliques différentes, coupées en blocs, en commençant par celles à venir.
    nonisolated static func chunks(_ cues: [SubtitleCue], from position: Double, maxBytes: Int = maxBytes) -> [[String]] {
        var seen = Set<String>()
        var chunks: [[String]] = []
        var size = 0
        for cue in cues.filter({ $0.end > position }) + cues.filter({ $0.end <= position }) where seen.insert(cue.text).inserted {
            let added = cue.text.utf8.count + 20
            if chunks.isEmpty || size + added > maxBytes {
                chunks.append([])
                size = 0
            }
            chunks[chunks.count - 1].append(cue.text)
            size += added
        }
        return chunks
    }

    /// Traductions d'un bloc par texte d'origine ; vide quand tous les services refusent.
    func translate(_ texts: [String], to language: String) async -> [String: String] {
        guard !texts.isEmpty else { return [:] }
        let first = preferred
        for attempt in Self.endpoints.indices {
            let index = (first + attempt) % Self.endpoints.count
            guard !Task.isCancelled else { return [:] }
            guard let data = try? await post(Self.request(Self.endpoints[index], texts, to: language)),
                  let translated = Self.read(Self.endpoints[index], data, count: texts.count) else { continue }
            preferred = index
            return Dictionary(zip(texts, translated).filter { !$1.isEmpty }) { first, _ in first }
        }
        return [:]
    }

    nonisolated static func request(_ endpoint: Endpoint, _ texts: [String], to language: String) -> URLRequest {
        func form(_ url: String, _ query: [(String, String)], _ values: [String]) -> URLRequest {
            var request = URLRequest(url: URL(string: url + "?" + encode(query))!, timeoutInterval: 15)
            request.setValue("application/x-www-form-urlencoded;charset=UTF-8", forHTTPHeaderField: "Content-Type")
            request.httpBody = Data(encode(values.map { ("q", $0) }).utf8)
            return request
        }
        var request: URLRequest
        switch endpoint {
        case .gtx(let host):
            request = form("https://\(host)/translate_a/single", [("client", "gtx"), ("sl", "auto"), ("tl", language), ("dt", "t")],
                           [texts.joined(separator: separator)])
        case .dictionary:
            request = form("https://clients5.google.com/translate_a/t", [("client", "dict-chrome-ex"), ("sl", "auto"), ("tl", language)], texts)
        case .microsoft:
            request = URLRequest(url: URL(string: "https://edge.microsoft.com/translate/translatetext?"
                    + encode([("from", ""), ("to", language), ("isEnterpriseClient", "false")]))!, timeoutInterval: 15)
            request.setValue("application/json", forHTTPHeaderField: "Content-Type")
            request.httpBody = try? JSONSerialization.data(withJSONObject: texts)
        }
        request.httpMethod = "POST"
        return request
    }

    private nonisolated static func encode(_ pairs: [(String, String)]) -> String {
        let allowed = CharacterSet(charactersIn: "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-._~")
        return pairs.map { "\($0)=\($1.addingPercentEncoding(withAllowedCharacters: allowed) ?? "")" }.joined(separator: "&")
    }

    /// Une traduction par réplique, ou `nil` si la réponse est inutilisable
    /// (un séparateur perdu décalerait toutes les répliques qui suivent).
    nonisolated static func read(_ endpoint: Endpoint, _ data: Data, count: Int) -> [String]? {
        guard let root = try? JSONSerialization.jsonObject(with: data) as? [Any] else { return nil }
        let parts: [String]
        switch endpoint {
        case .gtx:
            let segments = (root.first as? [Any] ?? []).compactMap { ($0 as? [Any])?.first as? String }
            parts = segments.joined().split(separator: #/\s*\|{4}\s*/#, omittingEmptySubsequences: false).map(String.init)
        case .dictionary:
            parts = root.map { ($0 as? [Any])?.first as? String ?? $0 as? String ?? "" }
        case .microsoft:
            parts = root.map { (($0 as? [String: Any])?["translations"] as? [[String: Any]])?.first?["text"] as? String ?? "" }
        }
        return parts.count == count ? parts.map { $0.trimmingCharacters(in: .whitespacesAndNewlines) } : nil
    }
}

extension Subtitles {
    /// Limite du décalage, comme sur le site.
    static let maxDelay = 30.0

    /// Répliques telles qu'elles s'affichent : traduites, puis décalées
    /// (`delay` positif : elles arrivent plus tard).
    static func shown(_ cues: [SubtitleCue], delay: Double, translation: [String: String] = [:]) -> [SubtitleCue] {
        guard delay != 0 || !translation.isEmpty else { return cues }
        return cues.compactMap { cue in
            guard cue.end + delay > 0 else { return nil }
            return SubtitleCue(start: max(0, cue.start + delay), end: cue.end + delay, text: translation[cue.text] ?? cue.text)
        }
    }

    static func clampedDelay(_ value: Double) -> Double { (min(max(value, -maxDelay), maxDelay) * 10).rounded() / 10 }
}
