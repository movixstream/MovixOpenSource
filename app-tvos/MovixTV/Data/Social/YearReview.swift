import Foundation

/// Bilan d'une année de visionnage (« Wrapped » du site, `wrappedRoutes.js`).
/// Il compte ce que le site a relevé ; l'appli n'envoie pas de statistiques.
nonisolated struct YearReview: Decodable, Sendable, Equatable {
    struct Persona: Decodable, Sendable, Equatable {
        let title: String
        let emoji: String
        let subtitle: String
    }

    struct Stats: Decodable, Sendable, Equatable {
        let totalMinutes: Int
        let uniqueTitles: Int
        var totalActiveDays: Int?
        var longestStreak: Int?
        /// Part des membres qui ont moins regardé.
        var percentile: Int?
    }

    struct Title: Decodable, Sendable, Equatable {
        let title: String
        let type: String
        let minutes: Int
        var tmdbId: Int?
        var poster_path: String?
        var year: Int?

        /// Fiche du titre ; la TV en direct n'en a pas, un animé est une série.
        var item: MediaItem? {
            guard let tmdbId, let kind = type == "anime" ? .tv : MediaType(rawValue: type) else { return nil }
            return MediaItem(id: tmdbId, type: kind, title: title, posterPath: poster_path, backdropPath: nil, overview: "", rating: nil, year: year.map(String.init))
        }
    }

    struct Genre: Decodable, Sendable, Equatable {
        let name: String
        let percent: Int
    }

    struct Month: Decodable, Sendable, Equatable {
        let month: Int
        let minutes: Int
    }

    let year: Int
    let stats: Stats
    var persona: Persona?
    var topContent: [Title]
    var topGenres: [Genre]
    var monthlyGraph: [Month]

    private enum CodingKeys: String, CodingKey { case year, stats, persona, topContent, topGenres, monthlyGraph }

    init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        year = try c.decode(Int.self, forKey: .year)
        stats = try c.decode(Stats.self, forKey: .stats)
        persona = try? c.decode(Persona.self, forKey: .persona)
        topContent = ((try? c.decode([Lenient<Title>].self, forKey: .topContent)) ?? []).compactMap(\.value)
        topGenres = ((try? c.decode([Lenient<Genre>].self, forKey: .topGenres)) ?? []).compactMap(\.value)
        monthlyGraph = ((try? c.decode([Lenient<Month>].self, forKey: .monthlyGraph)) ?? []).compactMap(\.value)
    }
}

/// Le bilan, ou l'avancement vers celui-ci quand l'année n'est pas assez remplie.
nonisolated struct YearAnswer: Decodable, Sendable {
    struct Progress: Decodable, Sendable { let completionPercent: Int }

    let wrapped: YearReview?
    let progress: Progress?

    static let firstYear = 2024

    /// En janvier, l'année qui vient de finir.
    static func defaultYear(_ now: Date = Date(), calendar: Calendar = .current) -> Int {
        max(firstYear, calendar.component(.year, from: now) - (calendar.component(.month, from: now) == 1 ? 1 : 0))
    }
}

extension AccountApi {
    func yearReview(_ year: Int, token: String, profileId: String) async throws -> YearAnswer {
        try decode(YearAnswer.self, await send("GET", "api/wrapped/generate/\(year)?profileId=\(Self.segment(profileId))", body: nil, token: token))
    }
}
