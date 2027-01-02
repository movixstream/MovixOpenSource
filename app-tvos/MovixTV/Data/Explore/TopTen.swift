import Foundation

/// Classements de ce que regardent les membres de Movix (`/api/top10`).
nonisolated enum TopTen {
    enum Kind: String, CaseIterable, Sendable { case movies, tv, anime }
    enum Period: String, CaseIterable, Sendable { case day, week, month, year, all }

    static func parse(_ data: Data, kind: Kind) throws -> [MediaItem] {
        struct Answer: Decodable {
            struct Entry: Decodable, Sendable {
                var contentId: String
                var title: String
                var posterPath: String?
                var backdropPath: String?
                var overview: String?
                var voteAverage: Double?
                var releaseDate: String?
            }
            var top10: [Lenient<Entry>]
        }
        return try JSONDecoder().decode(Answer.self, from: data).top10.compactMap(\.value).compactMap { entry in
            guard let id = Int(entry.contentId) else { return nil }
            return MediaItem(id: id, type: kind == .movies ? .movie : .tv, title: entry.title, posterPath: entry.posterPath,
                             backdropPath: entry.backdropPath, overview: entry.overview ?? "", rating: entry.voteAverage,
                             year: TmdbItem.year(entry.releaseDate))
        }
    }
}

extension MovixApi {
    nonisolated func topTen(_ kind: TopTen.Kind, period: TopTen.Period) async throws -> [MediaItem] {
        let (data, code) = try await request("GET", "api/top10/\(kind.rawValue)", query: ["period": period.rawValue, "algo": "viewers"])
        guard (200..<300).contains(code) else { throw MovixApiError.http(code) }
        return try TopTen.parse(data, kind: kind)
    }
}
