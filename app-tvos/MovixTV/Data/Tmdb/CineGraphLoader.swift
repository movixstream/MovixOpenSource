import Foundation

/// Cartes du CinéGraph : la fiche du centre, puis tout le reste en parallèle.
/// Un échec secondaire ne retire qu'une info.
actor CineGraphLoader {
    private let api: TmdbClient
    private let language: @Sendable () -> String
    /// Revenir sur ses pas ne recharge rien.
    private var known: [(key: String, map: CineMap)] = []

    init(api: TmdbClient, language: @escaping @Sendable () -> String) {
        self.api = api
        self.language = language
    }

    func map(_ center: CineEntity) async throws -> CineMap {
        let key = "\(language())|\(center.id)"
        if let hit = known.first(where: { $0.key == key }) { return hit.map }
        let map = center.kind == .person ? try await person(center.tmdbId) : try await work(center.kind, center.tmdbId)
        try Task.checkCancellation()
        known = (known + [(key, map)]).suffix(20)
        return map
    }

    func search(_ text: String) async throws -> [CineEntity] {
        let found: CineRawResults = try await api.get("/search/multi", ["query": text, "include_adult": "false"])
        return CineGraph.hits(found.results?.values ?? []).unique(by: \.id)
    }

    /// Films et séries de la semaine, pour un premier centre.
    func trending() async throws -> [CineEntity] {
        let found: CineRawResults = try await api.get("/trending/all/week", [:])
        return CineGraph.hits(found.results?.values ?? []).filter { $0.kind != .person }
    }

    private func work(_ kind: CineKind, _ id: Int) async throws -> CineMap {
        let credits = kind == .movie ? "credits" : "aggregate_credits"
        let details: CineRawDetails = try await api.get("/\(kind.rawValue)/\(id)", ["append_to_response": "\(credits),keywords,similar,recommendations"])
        let people = CineGraph.team(kind, details).people.map(\.id), candidates = CineGraph.moodCandidates(kind, details).map(\.key)
        let sagaId = kind == .movie ? details.collection?.id : nil, silent = details.work.overview?.isEmpty != false
        async let collection: CineRawCollection? = saga(sagaId)
        async let careers: [Int: CineRawCareer] = all(people) { ("/person/\($0)/combined_credits", [:]) }
        // TMDB ne traduit pas les mots-clés.
        async let keywords: [String: CineRawKeywords] = all(candidates) { ("/\($0.replacing("-", with: "/"))/keywords", ["language": ""]) }
        async let english: CineRawWork? = silent ? english("/\(kind.rawValue)/\(id)") : nil
        var complete = details
        if let english = await english { complete.work.overview = english.overview }
        return CineGraph.map(kind, complete, collection: await collection, careers: await careers,
                             keywords: await keywords.mapValues(\.all), language: language())
    }

    private func person(_ id: Int) async throws -> CineMap {
        var person: CineRawPerson = try await api.get("/person/\(id)", ["append_to_response": "combined_credits"])
        let sources = CineGraph.sources(person)
        async let credits: [String: CineRawCredits] = all(sources.map(\.key)) {
            ("/\($0.replacing("-", with: "/"))/\($0.hasPrefix("tv") ? "aggregate_credits" : "credits")", [:])
        }
        if person.biography?.isEmpty != false, let english: CineRawPerson = await english("/person/\(id)") { person.biography = english.biography }
        return CineGraph.map(person, credits: await credits)
    }

    private func saga(_ id: Int?) async -> CineRawCollection? {
        guard let id else { return nil }
        return try? await api.get("/collection/\(id)", [:])
    }

    /// TMDB n'a pas toujours de texte français.
    private func english<T: Decodable & Sendable>(_ path: String) async -> T? {
        guard !language().hasPrefix("en") else { return nil }
        return try? await api.get(path, ["language": "en-US"])
    }

    private func all<Key: Hashable & Sendable, T: Decodable & Sendable>(
        _ keys: [Key], _ request: @Sendable (Key) -> (path: String, params: [String: String])
    ) async -> [Key: T] {
        await withTaskGroup(of: (Key, T?).self) { group in
            for key in keys {
                let (path, params) = request(key)
                group.addTask { [api] in (key, try? await api.get(path, params)) }
            }
            var out: [Key: T] = [:]
            for await (key, value) in group { out[key] = value }
            return out
        }
    }
}
