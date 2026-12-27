import Foundation

/// Catalogue d'anime-sama de la Main API (`/anime/catalogue`), pour les rangées
/// `RowSource.animeCatalogue` de la page Animés. Repris de `AnimeApi.catalogue`
/// et de `CatalogRepository.animeRow` d'Android TV.
nonisolated struct AnimeCatalogue: Sendable {
    let api: MovixApi

    /// Une page : œuvres reliées à TMDB et qui ont une affiche. Lève une
    /// erreur si l'appel échoue (la rangée apparaît alors en échec).
    func page(_ spec: RowSpec, page: Int, limit: Int = 40) async throws -> (items: [MediaItem], hasMore: Bool) {
        var query = spec.resolvedParams()
        query["linked"] = "1"
        query["page"] = String(page)
        query["limit"] = String(limit)
        let (data, code) = try await api.request("GET", "anime/catalogue", query: query)
        guard (200..<300).contains(code), let parsed = Self.parse(data) else { throw URLError(.badServerResponse) }
        return (Self.items(parsed.items), parsed.page < parsed.totalPages)
    }

    /// Titres d'une rangée. Profil limité (`limit` > 0) : jusqu'à trois pages,
    /// gardées par `keep`, tant que la rangée n'en a pas assez.
    func row(_ spec: RowSpec, limit: Int, keep: ([MediaItem]) async -> [MediaItem]) async throws -> [MediaItem] {
        guard limit > 0 else { return try await page(spec, page: 1).items }
        var kept: [MediaItem] = []
        for number in 1...3 {
            let found = try await page(spec, page: number)
            kept += await keep(found.items)
            if found.items.isEmpty || !found.hasMore || kept.count >= KidCatalog.rowEnough { break }
        }
        var seen = Set<String>()
        return kept.filter { seen.insert($0.key).inserted }
    }

    // MARK: Lecture

    nonisolated struct Page: Decodable, Sendable {
        var page: Int = 1
        var totalPages: Int = 0
        var items: [Item] = []

        enum CodingKeys: String, CodingKey { case page, totalPages, items }

        init(from decoder: Decoder) throws {
            let c = try decoder.container(keyedBy: CodingKeys.self)
            page = (try? c.decode(Int.self, forKey: .page)) ?? 1
            totalPages = (try? c.decode(Int.self, forKey: .totalPages)) ?? 0
            // Une œuvre illisible est ignorée, pas toute la page.
            items = ((try? c.decode([Lenient<Item>].self, forKey: .items)) ?? []).compactMap(\.value)
        }
    }

    nonisolated struct Item: Decodable, Sendable {
        nonisolated struct TmdbRef: Decodable, Sendable {
            var type: String
            var id: Int
        }

        var name: String
        var posterPath: String?
        var tmdb: TmdbRef?
        var year: Int?
    }

    private nonisolated struct Lenient<T: Decodable & Sendable>: Decodable, Sendable {
        let value: T?
        init(from decoder: Decoder) throws { value = try? T(from: decoder) }
    }

    static func parse(_ data: Data) -> Page? {
        try? JSONDecoder().decode(Page.self, from: data)
    }

    /// Œuvres affichables : reliées à un film ou une série TMDB, avec affiche et nom.
    static func items(_ list: [Item]) -> [MediaItem] {
        var seen = Set<String>()
        return list.compactMap { item -> MediaItem? in
            guard let ref = item.tmdb, ref.id > 0, let type = MediaType(rawValue: ref.type),
                  let poster = item.posterPath, poster.hasPrefix("/"),
                  !item.name.trimmingCharacters(in: .whitespaces).isEmpty else { return nil }
            return MediaItem(id: ref.id, type: type, title: item.name, posterPath: poster, backdropPath: nil,
                             overview: "", rating: nil, year: item.year.map(String.init))
        }
        .filter { seen.insert($0.key).inserted }
    }
}
