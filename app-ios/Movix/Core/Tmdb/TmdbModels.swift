import Foundation

enum MediaType: String, Codable, Hashable, Sendable {
  case movie
  case tv

  var path: String { rawValue }
}

struct MediaItem: Identifiable, Hashable, Codable, Sendable {
  let id: Int
  let type: MediaType
  let title: String
  let posterPath: String?
  let backdropPath: String?
  let overview: String
  let rating: Double?
  let year: String?
  let adult: Bool

  var key: String { "\(type.path):\(id)" }

  func posterURL(width: String = "w342") -> URL? {
    TmdbImages.url(path: posterPath, size: width)
  }

  func backdropURL(width: String = "w1280") -> URL? {
    TmdbImages.url(path: backdropPath, size: width)
  }
}

enum TmdbImages {
  static func url(path: String?, size: String) -> URL? {
    guard let path, !path.isEmpty else { return nil }
    if path.hasPrefix("http://") || path.hasPrefix("https://") {
      return URL(string: path)
    }
    let clean = path.hasPrefix("/") ? path : "/\(path)"
    return URL(string: "https://image.tmdb.org/t/p/\(size)\(clean)")
  }
}

// MARK: - Raw TMDB DTOs

struct TmdbPage: Decodable {
  let page: Int
  let results: [TmdbItem]
  let totalPages: Int

  enum CodingKeys: String, CodingKey {
    case page
    case results
    case totalPages = "total_pages"
  }

  init(from decoder: Decoder) throws {
    let c = try decoder.container(keyedBy: CodingKeys.self)
    page = try c.decodeIfPresent(Int.self, forKey: .page) ?? 1
    results = try c.decodeIfPresent([TmdbItem].self, forKey: .results) ?? []
    totalPages = try c.decodeIfPresent(Int.self, forKey: .totalPages) ?? 1
  }
}

struct TmdbItem: Decodable {
  let id: Int
  let title: String?
  let name: String?
  let mediaType: String?
  let posterPath: String?
  let backdropPath: String?
  let overview: String?
  let voteAverage: Double?
  let voteCount: Int?
  let releaseDate: String?
  let firstAirDate: String?
  let adult: Bool?

  enum CodingKeys: String, CodingKey {
    case id, title, name, overview, adult
    case mediaType = "media_type"
    case posterPath = "poster_path"
    case backdropPath = "backdrop_path"
    case voteAverage = "vote_average"
    case voteCount = "vote_count"
    case releaseDate = "release_date"
    case firstAirDate = "first_air_date"
  }

  func toMediaItem(fallback: MediaType) -> MediaItem? {
    let resolvedType: MediaType
    switch mediaType {
    case "movie": resolvedType = .movie
    case "tv": resolvedType = .tv
    case nil: resolvedType = fallback
    default: return nil
    }
    let resolvedTitle = (title ?? name ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
    guard !resolvedTitle.isEmpty, let posterPath, !posterPath.isEmpty else { return nil }
    let rawDate = releaseDate ?? firstAirDate
    let year = rawDate.flatMap { $0.count >= 4 ? String($0.prefix(4)) : nil }
    let normalizedRating = voteAverage.flatMap { $0 > 0 ? $0 : nil }
    return MediaItem(
      id: id,
      type: resolvedType,
      title: resolvedTitle,
      posterPath: posterPath,
      backdropPath: backdropPath,
      overview: overview ?? "",
      rating: normalizedRating,
      year: year,
      adult: adult ?? false
    )
  }
}

struct TmdbNamed: Decodable, Hashable, Identifiable {
  let id: Int
  let name: String
}

struct TmdbSeasonSummary: Decodable, Hashable, Identifiable {
  let seasonNumber: Int
  let name: String?
  let episodeCount: Int

  var id: Int { seasonNumber }

  enum CodingKeys: String, CodingKey {
    case name
    case seasonNumber = "season_number"
    case episodeCount = "episode_count"
  }
}

struct TmdbVideo: Decodable, Hashable, Identifiable {
  let key: String
  let site: String
  let type: String
  let name: String
  let language: String?
  let official: Bool?

  var id: String { "\(site):\(key)" }

  enum CodingKeys: String, CodingKey {
    case key, site, type, name, official
    case language = "iso_639_1"
  }
}

struct TmdbVideos: Decodable {
  let results: [TmdbVideo]
}

struct TmdbCast: Decodable, Hashable, Identifiable {
  let id: Int
  let name: String
  let character: String?
  let profilePath: String?
  let order: Int?

  enum CodingKeys: String, CodingKey {
    case id, name, character, order
    case profilePath = "profile_path"
  }

  func profileURL() -> URL? {
    TmdbImages.url(path: profilePath, size: "w185")
  }
}

struct TmdbCredits: Decodable {
  let cast: [TmdbCast]
}

struct TmdbExternalIds: Decodable {
  let imdbId: String?

  enum CodingKeys: String, CodingKey {
    case imdbId = "imdb_id"
  }
}

struct TmdbDetails: Decodable {
  let id: Int
  let title: String?
  let name: String?
  let overview: String?
  let adult: Bool?
  let posterPath: String?
  let backdropPath: String?
  let voteAverage: Double?
  let releaseDate: String?
  let firstAirDate: String?
  let runtime: Int?
  let episodeRunTime: [Int]?
  let numberOfSeasons: Int?
  let genres: [TmdbNamed]?
  let seasons: [TmdbSeasonSummary]?
  let videos: TmdbVideos?
  let externalIds: TmdbExternalIds?
  let credits: TmdbCredits?
  let recommendations: TmdbPage?
  let similar: TmdbPage?

  enum CodingKeys: String, CodingKey {
    case id, title, name, overview, adult, runtime, genres, seasons, videos, credits, recommendations, similar
    case posterPath = "poster_path"
    case backdropPath = "backdrop_path"
    case voteAverage = "vote_average"
    case releaseDate = "release_date"
    case firstAirDate = "first_air_date"
    case episodeRunTime = "episode_run_time"
    case numberOfSeasons = "number_of_seasons"
    case externalIds = "external_ids"
  }

  var displayTitle: String {
    title ?? name ?? ""
  }

  var year: String? {
    let raw = releaseDate ?? firstAirDate
    return raw.flatMap { $0.count >= 4 ? String($0.prefix(4)) : nil }
  }

  var displayRuntimeMinutes: Int? {
    runtime ?? episodeRunTime?.first
  }

  func toMediaItem(type: MediaType) -> MediaItem {
    MediaItem(
      id: id,
      type: type,
      title: displayTitle,
      posterPath: posterPath,
      backdropPath: backdropPath,
      overview: overview ?? "",
      rating: voteAverage.flatMap { $0 > 0 ? $0 : nil },
      year: year,
      adult: adult ?? false
    )
  }

  var bestTrailer: TmdbVideo? {
    let yt = (videos?.results ?? []).filter { $0.site.lowercased() == "youtube" && !$0.key.isEmpty }
    return yt.first(where: { $0.type == "Trailer" && $0.language == "fr" })
      ?? yt.first(where: { $0.type == "Trailer" })
      ?? yt.first(where: { $0.type == "Teaser" })
      ?? yt.first
  }
}

struct TmdbEpisode: Decodable, Hashable, Identifiable {
  let episodeNumber: Int
  let name: String?
  let overview: String?
  let stillPath: String?
  let runtime: Int?

  var id: Int { episodeNumber }

  enum CodingKeys: String, CodingKey {
    case name, overview, runtime
    case episodeNumber = "episode_number"
    case stillPath = "still_path"
  }

  func stillURL() -> URL? {
    TmdbImages.url(path: stillPath, size: "w500")
  }
}

struct TmdbSeason: Decodable {
  let seasonNumber: Int?
  let episodes: [TmdbEpisode]

  enum CodingKeys: String, CodingKey {
    case episodes
    case seasonNumber = "season_number"
  }
}

struct TmdbPersonCredit: Decodable, Hashable, Identifiable {
  let id: Int
  let title: String?
  let name: String?
  let mediaType: String?
  let posterPath: String?
  let backdropPath: String?
  let overview: String?
  let voteAverage: Double?
  let releaseDate: String?
  let firstAirDate: String?
  let character: String?
  let popularity: Double?
  let adult: Bool?

  enum CodingKeys: String, CodingKey {
    case id, title, name, overview, character, popularity, adult
    case mediaType = "media_type"
    case posterPath = "poster_path"
    case backdropPath = "backdrop_path"
    case voteAverage = "vote_average"
    case releaseDate = "release_date"
    case firstAirDate = "first_air_date"
  }

  func toMediaItem() -> MediaItem? {
    let type: MediaType
    switch mediaType {
    case "movie": type = .movie
    case "tv": type = .tv
    default: return nil
    }
    let resolvedTitle = (title ?? name ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
    guard !resolvedTitle.isEmpty, let posterPath, !posterPath.isEmpty else { return nil }
    let rawDate = releaseDate ?? firstAirDate
    let year = rawDate.flatMap { $0.count >= 4 ? String($0.prefix(4)) : nil }
    return MediaItem(
      id: id,
      type: type,
      title: resolvedTitle,
      posterPath: posterPath,
      backdropPath: backdropPath,
      overview: overview ?? "",
      rating: voteAverage.flatMap { $0 > 0 ? $0 : nil },
      year: year,
      adult: adult ?? false
    )
  }
}

struct TmdbCombinedCredits: Decodable {
  let cast: [TmdbPersonCredit]
}

struct TmdbPerson: Decodable {
  let id: Int
  let name: String
  let biography: String?
  let birthday: String?
  let placeOfBirth: String?
  let profilePath: String?
  let knownForDepartment: String?
  let combinedCredits: TmdbCombinedCredits?

  enum CodingKeys: String, CodingKey {
    case id, name, biography, birthday
    case placeOfBirth = "place_of_birth"
    case profilePath = "profile_path"
    case knownForDepartment = "known_for_department"
    case combinedCredits = "combined_credits"
  }

  func profileURL() -> URL? {
    TmdbImages.url(path: profilePath, size: "w342")
  }
}
