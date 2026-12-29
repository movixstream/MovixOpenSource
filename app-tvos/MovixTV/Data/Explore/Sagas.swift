import Foundation

/// Saga TMDB (« collection »). Enregistrée dans les listes sous le type `collection`.
nonisolated struct Saga: Sendable, Identifiable, Hashable {
    var id: Int
    var name: String
    var posterPath: String?
    var backdropPath: String?
    var overview: String = ""
    /// Films dans l'ordre de sortie.
    var films: [MediaItem] = []

    var listItem: CustomList.Item { CustomList.Item(id: id, type: "collection", title: name, posterPath: posterPath) }
}

nonisolated struct TmdbSaga: Decodable, Sendable {
    var id: Int
    var name: String?
    var overview: String?
    var posterPath: String?
    var backdropPath: String?
    var parts: [Lenient<TmdbItem>]?

    enum CodingKeys: String, CodingKey {
        case id, name, overview, parts
        case posterPath = "poster_path"
        case backdropPath = "backdrop_path"
    }

    var saga: Saga {
        // Un film sans date n'est pas sorti : à la fin.
        let films = (parts ?? []).compactMap(\.value)
            .sorted { ($0.releaseDate.flatMap { $0.isEmpty ? nil : $0 } ?? "9999") < ($1.releaseDate.flatMap { $0.isEmpty ? nil : $0 } ?? "9999") }
            .compactMap { $0.toMediaItem(fallback: .movie) }
        return Saga(id: id, name: name ?? "", posterPath: posterPath, backdropPath: backdropPath, overview: overview ?? "", films: films)
    }
}

/// Avancement d'une saga : films vus, et le prochain à voir.
nonisolated struct SagaProgress: Equatable, Sendable {
    var watched: Set<Int>
    var next: MediaItem?

    init(_ films: [MediaItem], values: [String: String], year: Int = Calendar.current.component(.year, from: Date())) {
        let marked = Library.ids(values[Shelf.watched.key(.movie)])
        watched = Set(films.map(\.id).filter { id in
            marked.contains(id) || Library.progress(values, Library.movieProgressKey(id)).map(Library.isFinished) == true
        })
        next = films.first { film in !watched.contains(film.id) && film.year.flatMap { Int($0) }.map { $0 <= year } == true }
    }
}

extension Catalog {
    /// Sagas toujours proposées, celles du site.
    static let popularSagas = [10, 1241, 531241, 748, 2344, 8091, 9485, 86311, 131295, 131296, 131292, 119, 121938, 1570, 528, 328, 295, 87359,
                               2150, 645, 230, 1575, 84, 2806, 10194, 86066, 8354, 33514, 131635, 404609, 556, 263, 448150, 173710]

    /// Saga et ses films visibles pour le profil qui regarde.
    func saga(_ id: Int) async throws -> Saga {
        let found: TmdbSaga = try await client.get("/collection/\(id)", [:])
        var saga = found.saga
        saga.films = await allowedOnly(saga.films) { TitleRef(type: .movie, id: $0.id, adult: $0.adult) }
        return saga
    }

    /// Sagas à parcourir, dans l'ordre donné ; celles dont aucun film n'est permis au profil sont absentes.
    func sagas(_ ids: [Int] = Catalog.popularSagas) async throws -> [Saga] {
        var found: [Int: Saga] = [:]
        var failure: Error?
        for start in stride(from: 0, to: ids.count, by: 8) {
            await withTaskGroup(of: Result<Saga, Error>.self) { group in
                for id in ids[start..<min(start + 8, ids.count)] {
                    group.addTask {
                        do { return .success(try await self.saga(id)) } catch { return .failure(error) }
                    }
                }
                for await result in group {
                    switch result {
                    case .success(let saga): found[saga.id] = saga
                    case .failure(let error): failure = error
                    }
                }
            }
        }
        if found.isEmpty, let failure { throw failure }
        return ids.compactMap { found[$0] }.filter { !$0.films.isEmpty }
    }

    func searchSagas(_ query: String) async throws -> [Saga] {
        let answer: TmdbResults<TmdbSaga> = try await client.get("/search/collection", ["query": query, "include_adult": "false"])
        return try await sagas((answer.results ?? []).prefix(12).map(\.id))
    }
}

nonisolated extension Library {
    static func sagaKey(_ shelf: Shelf) -> String { shelf == .favorites ? "favorite_collections" : "watchlist_collections" }

    static func sagas(_ values: [String: String], _ shelf: Shelf) -> [Saga] {
        array(values[sagaKey(shelf)]).compactMap { element in
            guard let id = idOf(element), let entry = element as? [String: Any] else { return nil }
            return Saga(id: id, name: entry["name"] as? String ?? entry["title"] as? String ?? "", posterPath: entry["poster_path"] as? String,
                        backdropPath: entry["backdrop_path"] as? String)
        }
    }

    static func toggleSaga(_ values: [String: String], _ shelf: Shelf, _ saga: Saga, now: String = now()) -> [String: String?] {
        let key = sagaKey(shelf)
        var list = array(values[key])
        if list.contains(where: { idOf($0) == saga.id }) {
            list.removeAll { idOf($0) == saga.id }
        } else {
            var entry: [String: Any] = ["id": saga.id, "name": saga.name, "overview": saga.overview, "type": "collection", "addedAt": now]
            entry["poster_path"] = saga.posterPath
            entry["backdrop_path"] = saga.backdropPath
            list.insert(entry, at: 0)
        }
        return [key: text(list)]
    }
}
