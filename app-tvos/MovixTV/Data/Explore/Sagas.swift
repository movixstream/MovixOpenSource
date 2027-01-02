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

    /// Nom à afficher, sans le suffixe de TMDB (« Avatar - Saga »), comme `stripSagaSuffix` du site.
    /// Les listes enregistrées gardent le nom complet.
    var title: String {
        let short = name.replacing(/\s*(?:[-–—:]\s*(?:saga|collection)|\s+collection)\s*$/.ignoresCase(), with: "")
            .trimmingCharacters(in: .whitespaces)
        return short.isEmpty ? name : short
    }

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

/// Années et note moyenne d'une saga, avec les règles du site.
nonisolated struct SagaFacts: Equatable, Sendable {
    /// « 2001 – 2011 », ou une seule année ; `nil` sans date connue.
    var years: String?
    /// Moyenne des films notés : un film pas sorti ne la tire pas vers le bas.
    var rating: Double?

    init(_ films: [MediaItem]) {
        let known = films.compactMap { $0.year.flatMap(Int.init) }
        if let first = known.min(), let last = known.max() { years = first == last ? "\(first)" : "\(first) – \(last)" }
        let ratings = films.compactMap(\.rating).filter { $0 > 0 }
        if !ratings.isEmpty { rating = ratings.reduce(0, +) / Double(ratings.count) }
    }
}

/// Avancement d'une saga : films vus, et le prochain à voir.
nonisolated struct SagaProgress: Equatable, Sendable {
    var watched: Set<Int>
    var next: MediaItem?

    init(_ films: [MediaItem], values: [String: String], today: String = RowSpec.isoDay(Date())) {
        watched = Library.ids(values[Shelf.watched.key(.movie)]).intersection(films.map(\.id))
        next = films.first { film in !watched.contains(film.id) && film.releasedOn.map { !$0.isEmpty && $0 <= today } == true }
    }
}

extension Catalog {
    /// Sagas toujours proposées, les mêmes que sur le site et les autres télés.
    static let popularSagas = RowRegistry.bundled.sagas
    /// Sagas de la rangée de l'accueil.
    static let homeSagas = 20

    /// Saga et ses films visibles pour le profil qui regarde.
    func saga(_ id: Int) async throws -> Saga {
        let found: TmdbSaga = try await client.get("/collection/\(id)", [:])
        // Avant le filtre d'âge et le tri des affiches, qui retirent des films.
        if Found.sagaAdult((found.parts ?? []).compactMap(\.value).map(\.adult)) { throw URLError(.resourceUnavailable) }
        var saga = found.saga
        saga.films = await allowedOnly(saga.films) { TitleRef(type: .movie, id: $0.id, adult: $0.adult) }
        return saga
    }

    /// Durée de chaque film en minutes, quand elle est connue ; elle n'est que sur leurs fiches.
    func runtimes(of saga: Saga) async -> [Int: Int] {
        await withTaskGroup(of: (Int, Int).self) { group in
            for film in saga.films { group.addTask { (film.id, (try? await self.details(type: .movie, id: film.id))?.runtime ?? 0) } }
            var found: [Int: Int] = [:]
            for await (id, minutes) in group where minutes > 0 { found[id] = minutes }
            return found
        }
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

    /// Sagas gardées et leur date d'ajout, la dernière ajoutée d'abord.
    static func datedSagas(_ values: [String: String], _ shelf: Shelf) -> [(saga: Saga, added: String)] {
        let dates = Dictionary(array(values[sagaKey(shelf)]).compactMap { element in
            idOf(element).map { ($0, (element as? [String: Any])?["addedAt"] as? String ?? "") }
        }, uniquingKeysWith: { first, _ in first })
        return sagas(values, shelf).map { ($0, dates[$0.id] ?? "") }.sorted { $0.1 > $1.1 }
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
