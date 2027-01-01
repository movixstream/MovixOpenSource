import Foundation

nonisolated enum DiscoverSort: String, CaseIterable, Sendable {
    case popular, rating, newest, oldest, votes

    func param(_ type: MediaType) -> String {
        let date = type == .movie ? "primary_release_date" : "first_air_date"
        return switch self {
        case .popular: "popularity.desc"
        case .rating: "vote_average.desc"
        case .newest: "\(date).desc"
        case .oldest: "\(date).asc"
        case .votes: "vote_count.desc"
        }
    }
}

/// Origine d'une œuvre (K-Drama, Bollywood…), comme les raccourcis de la recherche du site.
nonisolated enum DiscoverOrigin: String, CaseIterable, Sendable {
    case french, american, british, korean, japanese, chinese, thai, turkish, indian, spanish, nordic

    var params: [String: String] {
        switch self {
        case .french: ["with_original_language": "fr"]
        case .american: ["with_origin_country": "US"]
        case .british: ["with_origin_country": "GB"]
        case .korean: ["with_origin_country": "KR"]
        case .japanese: ["with_origin_country": "JP"]
        case .chinese: ["with_origin_country": "CN"]
        case .thai: ["with_origin_country": "TH"]
        case .turkish: ["with_origin_country": "TR"]
        case .indian: ["with_origin_country": "IN"]
        case .spanish: ["with_original_language": "es"]
        case .nordic: ["with_origin_country": "SE|DK|NO|FI|IS"]
        }
    }
}

/// Recherche par filtres : devient une rangée TMDB `/discover`.
nonisolated struct DiscoverFilter: Hashable, Sendable {
    var type: MediaType = .movie
    var genres: Set<Int> = []
    var sort: DiscoverSort = .popular
    /// Années de sortie, bornes comprises.
    var years: ClosedRange<Int>?
    var minRating = 0
    var origin: DiscoverOrigin?
    /// Plateforme de streaming (identifiant TMDB), en France.
    var provider: Int?

    /// En dessous, une moyenne ne veut rien dire (même seuil que le site).
    static let minVotes = 100

    var spec: RowSpec {
        var p = ["sort_by": sort.param(type), "include_adult": "false"]
        let date = type == .movie ? "primary_release_date" : "first_air_date"
        if !genres.isEmpty { p["with_genres"] = genres.sorted().map(String.init).joined(separator: ",") }
        if let years {
            p["\(date).gte"] = "\(years.lowerBound)-01-01"
            p["\(date).lte"] = "\(years.upperBound)-12-31"
        } else if sort == .newest {
            p["\(date).lte"] = "@today"
        }
        if minRating > 0 { p["vote_average.gte"] = String(minRating) }
        if minRating > 0 || sort == .rating {
            p["vote_count.gte"] = String(Self.minVotes)
        } else if sort == .newest || sort == .oldest {
            // Sans ça, la liste commence par des fiches vides.
            p["vote_count.gte"] = "5"
        }
        if let origin { p.merge(origin.params) { $1 } }
        if let provider {
            p["with_watch_providers"] = String(provider)
            p["watch_region"] = "FR"
        }
        return RowSpec(id: "discover", title: "", path: "/discover/\(type.path)", type: type, params: p)
    }

    /// Genre TMDB équivalent de l'autre type ; `nil` s'il n'existe pas.
    static func genre(_ id: Int, in type: MediaType) -> Int? {
        let tv = [28: 10759, 12: 10759, 878: 10765, 14: 10765, 10752: 10768]
        let movie = [10759: 28, 10765: 878, 10768: 10752, 10762: 10751]
        let known = Set(type == .movie ? movieGenres : tvGenres)
        if known.contains(id) { return id }
        return (type == .tv ? tv : movie)[id]
    }

    func with(type: MediaType) -> DiscoverFilter {
        var next = self
        next.type = type
        next.genres = Set(genres.compactMap { Self.genre($0, in: type) })
        return next
    }

    static let movieGenres = [28, 12, 16, 35, 80, 99, 18, 10751, 14, 36, 27, 10402, 9648, 10749, 878, 53, 10752, 37]
    static let tvGenres = [10759, 16, 35, 80, 99, 18, 10751, 10762, 9648, 10764, 10765, 10766, 10768, 37]
}

nonisolated struct Genre: Decodable, Sendable, Identifiable, Hashable {
    var id: Int
    var name: String
}

/// Plateforme de streaming, avec son logo TMDB.
nonisolated struct StreamingProvider: Decodable, Sendable, Identifiable, Hashable {
    var id: Int
    var name: String
    var logoPath: String?
    var priority: Int?

    enum CodingKeys: String, CodingKey {
        case id = "provider_id"
        case name = "provider_name"
        case logoPath = "logo_path"
        case priority = "display_priority"
    }
}

extension TmdbClient {
    nonisolated func genres(_ type: MediaType) async throws -> [Genre] {
        struct Answer: Decodable { var genres: [Genre] }
        let answer: Answer = try await get("/genre/\(type.path)/list", [:])
        let order = type == .movie ? DiscoverFilter.movieGenres : DiscoverFilter.tvGenres
        return answer.genres.filter { order.contains($0.id) }.sorted { $0.name.localizedCompare($1.name) == .orderedAscending }
    }

    /// Plateformes par abonnement les plus courantes en France.
    nonisolated func providers(_ type: MediaType = .movie, limit: Int = 24) async throws -> [StreamingProvider] {
        let answer: TmdbResults<StreamingProvider> = try await get("/watch/providers/\(type.path)", ["watch_region": "FR"])
        return Array((answer.results ?? []).sorted { ($0.priority ?? 999) < ($1.priority ?? 999) }.prefix(limit))
    }
}
