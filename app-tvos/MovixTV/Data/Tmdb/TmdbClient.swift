import Foundation

nonisolated enum TmdbError: Error, Equatable {
    /// Aucune clé : l'écran propose les réglages au lieu d'une erreur.
    case missingKey
    case http(Int)
}

/// Client TMDB v3 en direct, comme l'appli Android TV. `keyProvider` et
/// `languageProvider` sont relus à chaque appel : une clé saisie dans les
/// réglages sert tout de suite.
nonisolated final class TmdbClient: Sendable {
    private let session: URLSession
    private let baseURL: URL
    private let keyProvider: @Sendable () -> String?
    private let languageProvider: @Sendable () -> String

    init(
        session: URLSession,
        baseURL: URL = URL(string: "https://api.themoviedb.org/3/")!,
        keyProvider: @escaping @Sendable () -> String?,
        languageProvider: @escaping @Sendable () -> String = { "fr-FR" }
    ) {
        self.session = session
        self.baseURL = baseURL
        self.keyProvider = keyProvider
        self.languageProvider = languageProvider
    }

    func list(path: String, params: [String: String], page: Int = 1) async throws -> TmdbPage {
        var query = params
        query["page"] = String(page)
        // Les paramètres de la rangée passent après : le registre peut forcer include_adult.
        if query["include_adult"] == nil { query["include_adult"] = "false" }
        return try await get(path, query)
    }

    func details(type: MediaType, id: Int) async throws -> TmdbDetails {
        let extra = type == .tv ? "content_ratings" : "release_dates"
        return try await get("/\(type.path)/\(id)", [
            "append_to_response": "videos,credits,recommendations,similar,external_ids,\(extra)",
            "include_video_language": "fr,en,null",
        ])
    }

    func season(tvId: Int, season: Int) async throws -> TmdbSeason {
        try await get("/tv/\(tvId)/season/\(season)", [:])
    }

    func search(_ query: String) async throws -> [TmdbItem] {
        let page: TmdbPage = try await get("/search/multi", ["query": query, "include_adult": "false"])
        return page.results.filter { $0.mediaType == "movie" || $0.mediaType == "tv" }
    }

    /// Personne (acteur…) et tous ses rôles en une requête. Les traductions
    /// donnent la biographie anglaise quand TMDB n'en a pas en français.
    func person(id: Int) async throws -> TmdbPerson {
        try await get("/person/\(id)", ["append_to_response": "combined_credits,translations"])
    }

    /// Titre TMDB d'un identifiant IMDb (« tt… »).
    func find(imdbId: String) async throws -> TmdbFind {
        try await get("/find/\(imdbId)", ["external_source": "imdb_id"])
    }

    /// Âge d'un titre pour les profils enfant (`release_dates` ou
    /// `content_ratings`) ; `nil` : aucune classification lisible.
    func age(type: MediaType, id: Int) async throws -> Int? {
        switch type {
        case .movie:
            let found: TmdbResults<TmdbReleaseCountry> = try await get("/movie/\(id)/release_dates", [:])
            return AgeRules.movieAge(found.results ?? [])
        case .tv:
            let found: TmdbResults<TmdbRating> = try await get("/tv/\(id)/content_ratings", [:])
            return AgeRules.tvAge(found.results ?? [])
        }
    }

    /// `true` si TMDB accepte la clé (HTTP 200 sur /configuration), `false`
    /// s'il la refuse ; lève une erreur s'il ne répond pas.
    func validate(key: String) async throws -> Bool {
        guard let url = makeURL("configuration", ["api_key": key]) else { return false }
        let (_, response) = try await session.data(from: url)
        let code = (response as? HTTPURLResponse)?.statusCode ?? 0
        if code >= 500 { throw TmdbError.http(code) }
        return code == 200
    }

    /// URL d'un appel, clé et langue comprises (exposée pour les tests).
    /// Langue de l'appli (`fr-FR`).
    var language: String { languageProvider() }

    func requestURL(_ path: String, _ params: [String: String]) throws -> URL {
        guard let key = keyProvider()?.trimmingCharacters(in: .whitespaces), !key.isEmpty else {
            throw TmdbError.missingKey
        }
        var query = params
        query["api_key"] = key
        // Une langue imposée passe avant celle de l'appli ; vide : aucune.
        let language = params["language"] ?? languageProvider()
        query["language"] = language.isEmpty ? nil : language
        guard let url = makeURL(path, query) else { throw URLError(.badURL) }
        return url
    }

    func get<T: Decodable>(_ path: String, _ params: [String: String]) async throws -> T {
        let url = try requestURL(path, params)
        let (data, response) = try await session.data(from: url)
        let code = (response as? HTTPURLResponse)?.statusCode ?? 0
        guard (200..<300).contains(code) else { throw TmdbError.http(code) }
        return try JSONDecoder().decode(T.self, from: data)
    }

    private func makeURL(_ path: String, _ query: [String: String]) -> URL? {
        let trimmed = path.hasPrefix("/") ? String(path.dropFirst()) : path
        var components = URLComponents(url: baseURL.appendingPathComponent(trimmed), resolvingAgainstBaseURL: false)
        components?.queryItems = query.sorted { $0.key < $1.key }.map { URLQueryItem(name: $0.key, value: $0.value) }
        // `|` et `,` restent lisibles ; `+` doit être encodé sinon TMDB lit une espace.
        let encoded = components?.percentEncodedQuery?.replacingOccurrences(of: "+", with: "%2B")
        components?.percentEncodedQuery = encoded
        return components?.url
    }
}
