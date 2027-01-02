import Foundation

/// Personne rendue par la recherche de TMDB.
nonisolated struct TmdbPersonHit: Decodable, Sendable {
    nonisolated struct Title: Decodable, Sendable { var id: Int? }

    var id: Int
    var name: String?
    var profilePath: String?
    var knownFor: [Title]?
    var department: String?
    var gender: Int?

    enum CodingKeys: String, CodingKey {
        case id, name, gender
        case profilePath = "profile_path"
        case knownFor = "known_for"
        case department = "known_for_department"
    }
}

/// Sagas et personnes montrées au-dessus des films de la recherche. Règles
/// communes à toutes les télés : `tests/fixtures/recherche.json`.
nonisolated enum Found {
    enum Job: String { case actress, actor, directing }

    static let maxPeople = 6
    static let maxSagas = 4
    /// Au-delà, les films s'affichent sans ces rangées.
    static let timeout: Duration = .seconds(3)

    /// Chaque mot tapé doit commencer un mot du nom : TMDB rend aussi des noms
    /// proches (« harry potter » donne Harry Styles).
    static func people(_ query: String, _ found: [TmdbPersonHit]) -> [TmdbPersonHit] {
        let typed = words(query)
        guard !typed.isEmpty else { return [] }
        return Array(found.filter { hit in
            guard hit.profilePath != nil, hit.knownFor?.isEmpty == false else { return false }
            let name = words(hit.name ?? "")
            return typed.allSatisfy { word in name.contains { $0.hasPrefix(word) } }
        }.prefix(maxPeople))
    }

    static func job(department: String?, gender: Int?) -> Job? {
        switch department {
        case "Acting": gender == 1 ? .actress : .actor
        case "Directing": .directing
        default: nil
        }
    }

    static func sagaIds(_ found: [TmdbSaga]) -> [Int] {
        Array(found.filter { $0.posterPath != nil }.map(\.id).prefix(maxSagas))
    }

    /// Drapeau `adult` de chaque film : TMDB ne marque pas la saga elle-même, un seul suffit à l'écarter, quel que soit le profil.
    static func sagaAdult(_ films: [Bool?]) -> Bool { films.contains(true) }

    /// Affiches des films permis au profil : une saga d'un seul film n'apprend rien de plus que le film.
    static func sagaShown(_ posters: [String?]) -> Bool {
        posters.count { $0 != nil } >= 2
    }

    private static func words(_ text: String) -> [String] {
        SearchHistory.fold(text).split { !$0.isLetter && !$0.isNumber }.map(String.init)
    }
}

extension Catalog {
    func searchSagas(_ query: String) async throws -> [Saga] {
        let answer: TmdbResults<TmdbSaga> = try await client.get("/search/collection", ["query": query, "include_adult": "false"])
        return try await sagas(Found.sagaIds(answer.results ?? [])).filter { Found.sagaShown($0.films.map(\.posterPath)) }
    }

    func searchPeople(_ query: String) async throws -> [TmdbPersonHit] {
        let answer: TmdbResults<TmdbPersonHit> = try await client.get("/search/person", ["query": query, "include_adult": "false"])
        return Found.people(query, answer.results ?? [])
    }
}
