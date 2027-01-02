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
        case .korean: ["with_origin_country": "KR", "with_original_language": "ko"]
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
    /// Animés, comme sur le site : le genre Animation seul compte aussi les dessins animés d'ailleurs.
    var anime = false

    static let rowID = "discover"

    /// Mot-clé TMDB « anime ».
    private static let animeKeyword = "210024"

    /// En dessous, une moyenne ne veut rien dire (même seuil que le site).
    static let minVotes = 100

    var spec: RowSpec { spec(at: Date()) }

    func spec(at now: Date) -> RowSpec {
        var p = ["sort_by": sort.param(type), "include_adult": "false"]
        let date = type == .movie ? "primary_release_date" : "first_air_date"
        // « K-Drama » : le genre Drame compris, comme le raccourci du site.
        let genres = origin == .korean ? genres.union([18]) : genres
        if !genres.isEmpty { p["with_genres"] = genres.sorted().map(String.init).joined(separator: ",") }
        if let years {
            p["\(date).gte"] = "\(years.lowerBound)-01-01"
        }
        // Jamais de titre pas encore sorti.
        p["\(date).lte"] = years.map { "\($0.upperBound)-12-31" }.flatMap { $0 < RowSpec.isoDay(now) ? $0 : nil } ?? "-0"
        if minRating > 0 { p["vote_average.gte"] = String(minRating) }
        if minRating > 0 || sort == .rating {
            p["vote_count.gte"] = String(Self.minVotes)
        } else if sort == .newest || sort == .oldest {
            // Un tri par date commence sinon par des fiches vides.
            p["vote_count.gte"] = "5"
        }
        if anime { p["with_keywords"] = Self.animeKeyword }
        if let origin { p.merge(origin.params) { $1 } }
        if let provider {
            p["with_watch_providers"] = String(provider)
            p["watch_region"] = "FR"
        }
        return RowSpec(id: Self.rowID, title: "", path: "/discover/\(type.path)", type: type, params: p)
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

    static let movieGenres = [28, 12, 16, 35, 80, 99, 18, 10751, 14, 36, 27, 10402, 9648, 10749, 878, 53, 10752, 37, 10770]
    static let tvGenres = [10759, 16, 35, 80, 99, 18, 10751, 10762, 9648, 10764, 10765, 10766, 10768, 37, 10763, 10767]
}

nonisolated struct Genre: Decodable, Sendable, Identifiable, Hashable {
    var id: Int
    var name: String
}

/// Noms des genres montrés partout, d'après leur identifiant : TMDB en écrit certains autrement (« Crime », « Familial »).
nonisolated enum GenreNames {
    /// Mêmes noms que sur le site, Android TV et LG : `tests/fixtures/genres.json`. Deux genres ont leur propre clé,
    /// car la rangée du même nom s'écrit autrement en anglais.
    static let all: [Int: LocalizedStringResource] = [
        28: "Action", 12: "Aventure", 35: "Comédie", 18: "Drame", 27: "Horreur", 53: "Thriller", 878: "Science-fiction",
        10749: "Romance", 16: "Animation", 80: "Policier", 14: "Fantastique", 10751: "Famille", 9648: "Mystère",
        99: "Documentaire", 10752: "Guerre", 36: "Histoire", 10402: "Musique", 37: "Western",
        10759: LocalizedStringResource("genre-10759", defaultValue: "Action et aventure"),
        10765: "SF et fantastique", 10762: "Jeunesse", 10764: "Téléréalité", 10766: "Feuilleton",
        10768: LocalizedStringResource("genre-10768", defaultValue: "Guerre et politique"),
        10763: "Actualités", 10767: "Talk-show", 10770: "Téléfilm",
    ]

    /// Genre d'un nom écrit par TMDB, en français ou en anglais (« Science-Fiction & Fantastique »).
    static func id(of tmdb: String) -> Int? {
        let key = tmdb.folding(options: [.diacriticInsensitive, .caseInsensitive], locale: Locale(identifier: "en_US_POSIX")).filter { $0.isASCII && $0.isLetter }
        return byName[key]
    }

    private static let byName: [String: Int] = [
        "action": 28, "aventure": 12, "adventure": 12, "comedie": 35, "comedy": 35, "drame": 18, "drama": 18, "horreur": 27, "horror": 27,
        "thriller": 53, "sciencefiction": 878, "romance": 10749, "animation": 16, "crime": 80, "fantastique": 14, "fantasy": 14,
        "familial": 10751, "family": 10751, "mystere": 9648, "mystery": 9648, "documentaire": 99, "documentary": 99, "guerre": 10752, "war": 10752,
        "histoire": 36, "history": 36, "musique": 10402, "music": 10402, "western": 37, "actionadventure": 10759, "actionaventure": 10759,
        "scififantasy": 10765, "sciencefictionfantastique": 10765, "kids": 10762, "reality": 10764, "soap": 10766, "warpolitics": 10768,
        "guerrepolitique": 10768, "policier": 80, "famille": 10751, "actionetaventure": 10759, "sfetfantastique": 10765, "jeunesse": 10762,
        "telerealite": 10764, "feuilleton": 10766, "guerreetpolitique": 10768, "actualites": 10763, "talkshow": 10767, "news": 10763, "talk": 10767, "telefilm": 10770, "tvmovie": 10770,
    ]

    /// Un genre absent de la table garde le nom de TMDB.
    static func name(_ id: Int?, tmdb: String? = nil, bundle: Bundle = L10n.bundle) -> String {
        id.flatMap { all[$0] }.map { bundle.localizedString(forKey: $0.key, value: nil, table: nil) } ?? tmdb ?? ""
    }

    /// Genres d'Explorer et des filtres, par ordre alphabétique dans la langue de l'appli.
    static func sorted(_ type: MediaType) -> [Genre] {
        (type == .movie ? DiscoverFilter.movieGenres : DiscoverFilter.tvGenres).map { Genre(id: $0, name: name($0)) }
            .sorted { $0.name.compare($1.name, locale: L10n.locale) == .orderedAscending }
    }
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
    /// Plateformes par abonnement les plus courantes en France.
    nonisolated func providers(_ type: MediaType = .movie, limit: Int = 24) async throws -> [StreamingProvider] {
        let answer: TmdbResults<StreamingProvider> = try await get("/watch/providers/\(type.path)", ["watch_region": "FR"])
        return Array((answer.results ?? []).sorted { ($0.priority ?? 999) < ($1.priority ?? 999) }.prefix(limit))
    }
}
