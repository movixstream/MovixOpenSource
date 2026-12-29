import Foundation

/// Suggestions de la barre de recherche d'imdb.com (`v3.sg.media-imdb.com`),
/// sans clé : elles complètent le début d'un mot (« inter » → Interstellar) et
/// rangent par popularité, ce que la recherche TMDB ne fait pas. API non
/// officielle : en cas d'échec, la recherche se contente de TMDB. Port de
/// app-tv/.../data/imdb/ImdbSuggestions.kt.
actor ImdbSuggestions {
    private let session: URLSession
    private let baseURL: URL
    /// Réponses récentes : effacer une lettre puis la retaper ne relance rien.
    private var cache: [String: [String]] = [:]
    private var order: [String] = []

    init(session: URLSession, baseURL: URL = URL(string: "https://v3.sg.media-imdb.com/suggestion/x/")!) {
        self.session = session
        self.baseURL = baseURL
    }

    /// Identifiants IMDb (`tt…`) des films et séries proposés, les plus connus d'abord.
    func titles(_ query: String) async throws -> [String] {
        guard let q = Self.slug(query) else { return [] }
        if let hit = cache[q] { return hit }
        var components = URLComponents(url: baseURL.appendingPathComponent("\(q).json"), resolvingAgainstBaseURL: false)
        components?.queryItems = [URLQueryItem(name: "includeVideos", value: "0")]
        guard let url = components?.url else { return [] }
        let (data, response) = try await session.data(from: url)
        let code = (response as? HTTPURLResponse)?.statusCode ?? 0
        guard (200..<300).contains(code) else { throw TmdbError.http(code) }
        let ids = Self.parse(data)
        cache[q] = ids
        order.append(q)
        if order.count > 40 { cache[order.removeFirst()] = nil }
        return ids
    }

    /// Films et séries ; pas les personnes, épisodes, courts métrages, jeux vidéo…
    static let titleKinds: Set<String> = ["movie", "tvMovie", "tvSeries", "tvMiniSeries", "tvSpecial"]

    /// Forme attendue par IMDb : minuscules, espaces simples. Moins de 2 caractères : rien.
    nonisolated static func slug(_ query: String) -> String? {
        let words = query.split(whereSeparator: \.isWhitespace).joined(separator: " ")
        let q = String(words.lowercased(with: Locale(identifier: "en_US_POSIX")).prefix(60))
        return q.count >= 2 ? q : nil
    }

    /// Identifiants des titres de la réponse, dans son ordre et sans doublon.
    nonisolated static func parse(_ data: Data) -> [String] {
        guard let page = try? JSONDecoder().decode(Page.self, from: data) else { return [] }
        var seen = Set<String>()
        return (page.d ?? []).compactMap { entry -> String? in
            guard let id = entry.id, id.hasPrefix("tt"), let kind = entry.qid, titleKinds.contains(kind),
                  seen.insert(id).inserted else { return nil }
            return id
        }
    }

    private nonisolated struct Page: Decodable {
        var d: [Entry]?
    }

    /// `qid` : sorte de titre ; absent pour une personne (`nm…`).
    private nonisolated struct Entry: Decodable {
        var id: String?
        var qid: String?
    }
}
