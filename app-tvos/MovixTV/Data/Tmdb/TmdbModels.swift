import Foundation

// Réponses TMDB : seuls les champs lus sont déclarés. Port de
// app-tv/.../data/tmdb/TmdbModels.kt.

nonisolated enum MediaType: String, Codable, Sendable, Hashable, CaseIterable {
    case movie, tv

    /// Segment d'URL TMDB (`/movie/…`, `/tv/…`).
    var path: String { rawValue }
}

nonisolated struct TmdbPage: Decodable, Sendable {
    var page: Int = 1
    var results: [TmdbItem] = []
    var totalPages: Int = 1

    enum CodingKeys: String, CodingKey {
        case page, results
        case totalPages = "total_pages"
    }

    init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        page = try c.decodeIfPresent(Int.self, forKey: .page) ?? 1
        // Un élément illisible (personne sans titre…) ne fait pas tomber la page.
        results = (try c.decodeIfPresent([Lenient<TmdbItem>].self, forKey: .results) ?? []).compactMap(\.value)
        totalPages = try c.decodeIfPresent(Int.self, forKey: .totalPages) ?? 1
    }
}

/// Décode un élément de liste sans faire échouer toute la liste.
nonisolated struct Lenient<T: Decodable & Sendable>: Decodable, Sendable {
    let value: T?
    init(from decoder: Decoder) throws {
        value = try? T(from: decoder)
    }
}

nonisolated struct TmdbItem: Decodable, Sendable {
    var id: Int
    var title: String?
    var name: String?
    var mediaType: String?
    var posterPath: String?
    var backdropPath: String?
    var overview: String?
    var voteAverage: Double?
    var voteCount: Int?
    var releaseDate: String?
    var firstAirDate: String?
    var adult: Bool?
    var popularity: Double?
    var genreIds: [Int]?

    enum CodingKeys: String, CodingKey {
        case id, title, name, overview, adult, popularity
        case genreIds = "genre_ids"
        case mediaType = "media_type"
        case posterPath = "poster_path"
        case backdropPath = "backdrop_path"
        case voteAverage = "vote_average"
        case voteCount = "vote_count"
        case releaseDate = "release_date"
        case firstAirDate = "first_air_date"
    }

    func toMediaItem(fallback: MediaType) -> MediaItem? {
        let type: MediaType
        switch mediaType {
        case "movie": type = .movie
        case "tv": type = .tv
        case nil: type = fallback
        default: return nil // personnes, collections : pas des titres
        }
        guard let label = title ?? name else { return nil }
        return MediaItem(
            id: id,
            type: type,
            title: label,
            posterPath: posterPath,
            backdropPath: backdropPath,
            overview: overview ?? "",
            rating: voteAverage.flatMap { $0 > 0 ? $0 : nil },
            year: Self.year(releaseDate ?? firstAirDate),
            adult: adult ?? false,
            releasedOn: releaseDate ?? firstAirDate
        )
    }

    static func year(_ date: String?) -> String? {
        guard let date, date.count >= 4 else { return nil }
        let y = String(date.prefix(4))
        return y.allSatisfy(\.isNumber) ? y : nil
    }
}

nonisolated struct TmdbNamed: Decodable, Sendable {
    var id: Int?
    var name: String?
}

nonisolated struct TmdbSeasonSummary: Decodable, Sendable {
    var seasonNumber: Int
    var episodeCount: Int?
    var airDate: String?

    enum CodingKeys: String, CodingKey {
        case seasonNumber = "season_number"
        case episodeCount = "episode_count"
        case airDate = "air_date"
    }
}

nonisolated struct TmdbLastEpisode: Decodable, Sendable {
    var seasonNumber: Int
    var episodeNumber: Int
    var airDate: String?

    enum CodingKeys: String, CodingKey {
        case seasonNumber = "season_number"
        case episodeNumber = "episode_number"
        case airDate = "air_date"
    }
}

nonisolated struct TmdbVideo: Decodable, Sendable {
    var key: String?
    var site: String?
    var type: String?
}

nonisolated struct TmdbCast: Decodable, Sendable {
    var id: Int?
    var name: String?
    var character: String?
    var profilePath: String?
    var order: Int?

    enum CodingKeys: String, CodingKey {
        case id, name, character, order
        case profilePath = "profile_path"
    }
}

nonisolated struct TmdbRating: Decodable, Sendable {
    var country: String?
    var rating: String?

    enum CodingKeys: String, CodingKey {
        case rating
        case country = "iso_3166_1"
    }
}

nonisolated struct TmdbReleaseDate: Decodable, Sendable {
    var certification: String?
    /// Type de sortie TMDB : 2 et 3 = en salle (préférées pour l'âge).
    var type: Int?
    var day: String?

    enum CodingKeys: String, CodingKey {
        case certification, type
        case day = "release_date"
    }
}

nonisolated struct TmdbReleaseCountry: Decodable, Sendable {
    var country: String?
    var dates: [TmdbReleaseDate]?

    enum CodingKeys: String, CodingKey {
        case country = "iso_3166_1"
        case dates = "release_dates"
    }
}

nonisolated struct TmdbResults<T: Decodable & Sendable>: Decodable, Sendable {
    var results: [T]?
}

nonisolated struct TmdbDetails: Decodable, Sendable {
    var id: Int
    var title: String?
    var name: String?
    var overview: String?
    var adult: Bool?
    var posterPath: String?
    var backdropPath: String?
    var voteAverage: Double?
    var releaseDate: String?
    var firstAirDate: String?
    var status: String?
    var collection: TmdbSaga?
    var runtime: Int?
    var episodeRunTime: [Int]?
    var genres: [TmdbNamed]?
    var networks: [TmdbNamed]?
    var companies: [TmdbNamed]?
    var seasons: [TmdbSeasonSummary]?
    var lastEpisode: TmdbLastEpisode?
    var nextEpisode: TmdbLastEpisode?
    var videos: TmdbResults<TmdbVideo>?
    var contentRatings: TmdbResults<TmdbRating>?
    var releaseDates: TmdbResults<TmdbReleaseCountry>?
    var credits: TmdbCreditsList?
    /// Créateurs d'une série.
    var createdBy: [TmdbCrew]?
    var recommendations: TmdbPage?
    var similar: TmdbPage?
    /// Film : `imdb_id` direct ; série : dans `external_ids`.
    var imdbId: String?
    var externalIds: TmdbExternalIds?

    enum CodingKeys: String, CodingKey {
        case id, title, name, overview, adult, status, runtime, genres, networks, seasons, videos, credits, recommendations, similar
        case createdBy = "created_by"
        case lastEpisode = "last_episode_to_air"
        case nextEpisode = "next_episode_to_air"
        case imdbId = "imdb_id"
        case externalIds = "external_ids"
        case posterPath = "poster_path"
        case backdropPath = "backdrop_path"
        case voteAverage = "vote_average"
        case releaseDate = "release_date"
        case firstAirDate = "first_air_date"
        case episodeRunTime = "episode_run_time"
        case companies = "production_companies"
        case collection = "belongs_to_collection"
        case contentRatings = "content_ratings"
        case releaseDates = "release_dates"
    }

    func toDetails(type: MediaType, today: String = RowSpec.isoDay(Date())) -> Details {
        let item = MediaItem(
            id: id,
            type: type,
            title: title ?? name ?? "",
            posterPath: posterPath,
            backdropPath: backdropPath,
            overview: overview ?? "",
            rating: voteAverage.flatMap { $0 > 0 ? $0 : nil },
            year: TmdbItem.year(releaseDate ?? firstAirDate),
            adult: adult ?? false,
            releasedOn: releaseDate ?? firstAirDate
        )
        // Ni la saison 0 (« épisodes spéciaux »), ni une saison annoncée sans épisode : cas communs dans `tests/fixtures/saisons.json`.
        let shown = (seasons ?? []).filter { $0.seasonNumber > 0 && ($0.episodeCount ?? 0) > 0 }
        let seasonNumbers = Set(shown.map(\.seasonNumber)).sorted()
        let ended = status == "Ended" || status == "Canceled"
        // Son premier épisode à venir l'emporte : la date de la saison est parfois plus tôt de deux jours.
        let awaited = nextEpisode.flatMap { $0.episodeNumber == 1 && ($0.airDate ?? "") > today ? $0.seasonNumber : nil }
        let started = shown.filter { season in
            if season.seasonNumber == awaited { return false }
            let day = season.airDate ?? ""
            return (day.isEmpty ? ended : day <= today) || season.seasonNumber <= (lastEpisode?.seasonNumber ?? 0)
        }
        let certification: String? = switch type {
        case .tv:
            contentRatings?.results?.first { $0.country == "FR" }?.rating
        case .movie:
            releaseDates?.results?.first { $0.country == "FR" }?
                .dates?.first { !($0.certification ?? "").isEmpty }?.certification
        }
        let youtube = (videos?.results ?? []).filter { $0.site == "YouTube" && !($0.key ?? "").isEmpty }
        let trailer = (youtube.first { $0.type == "Trailer" } ?? youtube.first { $0.type == "Teaser" })?.key
        let pool = (recommendations?.results ?? []).isEmpty ? (similar?.results ?? []) : (recommendations?.results ?? [])
        var seenSimilar = Set<String>()
        let similarItems = pool
            .compactMap { $0.toMediaItem(fallback: type) }
            .filter { $0.id != id && $0.posterPath != nil && seenSimilar.insert($0.key).inserted }
        // Qui a fait le titre d'abord, puis les acteurs, comme sur les autres télés ; une personne n'est là qu'une fois.
        var people = Set<Int>()
        let role = type == .movie ? String(localized: "Réalisation", bundle: L10n.bundle) : String(localized: "Création", bundle: L10n.bundle)
        let makers = (type == .movie ? (credits?.crew ?? []).filter { $0.job == "Director" } : createdBy ?? [])
            .filter { !($0.name ?? "").isEmpty && people.insert($0.id ?? 0).inserted }
            .map { CastMember(id: $0.id ?? 0, name: $0.name ?? "", character: role, profilePath: $0.profilePath) }
        let cast = (credits?.cast ?? [])
            .sorted { ($0.order ?? 999) < ($1.order ?? 999) }
            .filter { !($0.name ?? "").isEmpty && people.insert($0.id ?? 0).inserted }
            .prefix(20)
            .map { CastMember(id: $0.id ?? 0, name: $0.name ?? "", character: $0.character.flatMap { $0.isEmpty ? nil : $0 }, profilePath: $0.profilePath) }
        return Details(
            item: item,
            genres: (genres ?? []).map { GenreNames.name($0.id, tmdb: $0.name) }.filter { !$0.isEmpty },
            runtime: runtime ?? episodeRunTime?.first,
            seasonNumbers: seasonNumbers,
            startedSeasons: Set(started.map(\.seasonNumber)),
            studio: (networks?.first ?? companies?.first)?.name,
            certification: certification.flatMap { $0.isEmpty ? nil : $0 },
            trailerKey: trailer,
            similar: Array(similarItems.prefix(20)),
            cast: makers + cast,
            makers: makers.map(\.name),
            age: age(type: type),
            imdbId: [imdbId, externalIds?.imdbId].compactMap { $0 }.first { !$0.isEmpty },
            animation: (genres ?? []).contains { $0.id == 16 },
            episodeCounts: Dictionary((seasons ?? []).map { ($0.seasonNumber, $0.episodeCount ?? 0) }, uniquingKeysWith: { first, _ in first }),
            lastAired: lastEpisode.flatMap { $0.seasonNumber > 0 ? ($0.seasonNumber, $0.episodeNumber) : nil },
            airedCount: airedCount(started.map(\.seasonNumber), shown: shown, today: today),
            ended: ended,
            status: type == .tv ? status : nil,
            saga: collection?.saga,
            releases: type == .movie ? ReleaseAlerts.days(releaseDates?.results ?? [], primary: releaseDate) : [:],
            next: nextEpisode.flatMap { next in
                (next.airDate ?? "").isEmpty ? nil : DatedEpisode(season: next.seasonNumber, episode: next.episodeNumber, airDate: next.airDate ?? "")
            }
        )
    }
}

extension TmdbDetails {
    /// Épisodes sortis des saisons commencées. Une saison finie compte en entier ; celle en cours s'arrête au
    /// dernier épisode diffusé, ou au prochain dès le jour de sa sortie. Même règle que `tvSeasons.ts` du site ;
    /// cas communs : `tests/fixtures/episodes-sortis.json`.
    nonisolated private func airedCount(_ started: [Int], shown: [TmdbSeasonSummary], today: String) -> Int {
        started.reduce(0) { total, season in
            let size = shown.first { $0.seasonNumber == season }?.episodeCount ?? 0
            // Certaines séries numérotent sans repartir à 1 : One Piece, saison 23, épisode 1180.
            let before = shown.filter { $0.seasonNumber < season }.reduce(0) { $0 + ($1.episodeCount ?? 0) }
            func rank(_ episode: Int) -> Int { episode > size ? episode - before : episode }
            var known: [Int] = []
            if let last = lastEpisode, last.seasonNumber == season { known.append(rank(last.episodeNumber)) }
            if let next = nextEpisode, next.seasonNumber == season {
                let day = next.airDate ?? ""
                known.append(rank(next.episodeNumber) - (!day.isEmpty && day <= today ? 0 : 1))
            }
            let aired = known.max() ?? 0
            // Rien de connu sur cette saison, ou un numéro qui ne va pas avec elle : la saison entière.
            return total + (aired > 0 && aired < size ? aired : size)
        }
    }

    /// Âge du titre pour les profils enfant, lu dans toutes ses classifications
    /// (pas seulement la française affichée) ; `nil` : aucune que l'on sache lire.
    nonisolated func age(type: MediaType) -> Int? {
        // Drapeau de TMDB : 18 ans d'office, comme dans les listes (`ContentAges`).
        if adult == true { return 18 }
        return switch type {
        case .movie: AgeRules.movieAge(releaseDates?.results ?? [])
        case .tv: AgeRules.tvAge(contentRatings?.results ?? [])
        }
    }
}

nonisolated struct TmdbCrew: Decodable, Sendable {
    var id: Int?
    var name: String?
    var job: String?
    var profilePath: String?

    enum CodingKeys: String, CodingKey {
        case id, name, job
        case profilePath = "profile_path"
    }
}

nonisolated struct TmdbCreditsList: Decodable, Sendable {
    var cast: [TmdbCast]?
    var crew: [TmdbCrew]?
}

nonisolated struct TmdbEpisode: Decodable, Sendable {
    var episodeNumber: Int
    var name: String?
    var overview: String?
    var stillPath: String?
    var runtime: Int?
    var airDate: String?

    enum CodingKeys: String, CodingKey {
        case name, overview, runtime
        case airDate = "air_date"
        case episodeNumber = "episode_number"
        case stillPath = "still_path"
    }
}

nonisolated struct TmdbSeason: Decodable, Sendable {
    var episodes: [TmdbEpisode]?
}

// MARK: - Modèle de l'appli

nonisolated struct MediaItem: Hashable, Sendable, Identifiable {
    var id: Int
    var type: MediaType
    var title: String
    var posterPath: String?
    var backdropPath: String?
    var overview: String
    var rating: Double?
    var year: String?
    var adult: Bool = false
    /// Jour de sortie (`AAAA-MM-JJ`), quand TMDB le donne avec la liste.
    var releasedOn: String?

    /// Clé stable des listes : un film et une série peuvent partager un id TMDB.
    var key: String { "\(type.path):\(id)" }
}

nonisolated struct Episode: Hashable, Sendable, Identifiable {
    var number: Int
    var title: String
    var overview: String
    var stillPath: String?
    var runtime: Int?
    /// Jour de diffusion (`AAAA-MM-JJ`).
    var airDate: String?

    var id: Int { number }
}

nonisolated struct CastMember: Hashable, Sendable {
    var id: Int
    var name: String
    var character: String?
    var profilePath: String?
}

nonisolated struct Details: Sendable {
    var item: MediaItem
    var genres: [String]
    var runtime: Int?
    /// Saisons montrées : celles dont des épisodes sont connus.
    var seasonNumbers: [Int]
    /// Celles qui ont commencé : seules comptées dans « 2 saisons ».
    var startedSeasons: Set<Int> = []
    var upcomingSeasons: Set<Int> { Set(seasonNumbers).subtracting(startedSeasons) }
    var studio: String?
    var certification: String?
    var trailerKey: String?
    var similar: [MediaItem]
    var cast: [CastMember]
    /// Réalisateurs d'un film, créateurs d'une série.
    var makers: [String] = []
    /// Âge du titre (profils enfant) ; `nil` : sans classification lisible.
    var age: Int? = nil
    /// Identifiant IMDb (« tt… »), pour les sous-titres d'OpenSubtitles.
    var imdbId: String? = nil
    /// Genre « Animation » : seuls ces titres sont cherchés sur anime-sama.
    var animation = false
    /// Épisodes de chaque saison TMDB, pour retrouver l'épisode d'anime-sama.
    var episodeCounts: [Int: Int] = [:]
    /// Dernier épisode diffusé, hors épisodes spéciaux ; `nil` : inconnu.
    var lastAired: (season: Int, episode: Int)?
    /// Épisodes déjà sortis, hors épisodes spéciaux.
    var airedCount = 0
    /// Série terminée ou annulée : aucun épisode à venir.
    var ended = false
    /// Statut de la série sur TMDB (« Returning Series »).
    var status: String? = nil
    /// Saga du film, sans la liste de ses films.
    var saga: Saga?
    /// Jours de sortie d'un film, pour son alerte ; absente : inconnue.
    var releases: [MovieRelease: String] = [:]
    /// Prochain épisode daté d'une série, pour son alerte.
    var next: DatedEpisode?
}

nonisolated struct TmdbExternalIds: Decodable, Sendable {
    var imdbId: String?

    enum CodingKeys: String, CodingKey {
        case imdbId = "imdb_id"
    }
}

/// Tailles d'image TMDB : jamais `original` dans une liste (mémoire de la télé).
nonisolated enum TmdbImage {
    private static let base = "https://image.tmdb.org/t/p/"

    static func poster(_ path: String?) -> URL? { url("w342", path) }
    static func landscape(_ path: String?) -> URL? { url("w780", path) }
    static func backdrop(_ path: String?) -> URL? { url("w1280", path) }
    static func still(_ path: String?) -> URL? { url("w500", path) }
    static func profile(_ path: String?) -> URL? { url("w185", path) }
    /// Photo d'une personne en grand (en-tête de sa filmographie).
    static func portrait(_ path: String?) -> URL? { url("h632", path) }

    private static func url(_ size: String, _ path: String?) -> URL? {
        guard let path, path.hasPrefix("/") else { return nil }
        return URL(string: base + size + path)
    }
}
