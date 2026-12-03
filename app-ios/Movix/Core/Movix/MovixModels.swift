import Foundation

enum Provider: String, CaseIterable, Hashable, Sendable {
  case links = "LINKS"
  case coflix = "COFLIX"
  case omega = "OMEGA"
  case purstream = "PURSTREAM"
  case fstream = "FSTREAM"
  case wiflIX = "WIFLIX"
  case j1f = "J1F"
  case swiftflow = "SWIFTFLOW"
  case swiftflux = "SWIFTFLUX"
  case viper = "VIPER"
  case kisskh = "KISSKH"
  case vox = "VOX"
  case anime = "ANIME"
  case vodix = "VODIX"

  var label: String {
    switch self {
    case .links: return "Movix"
    case .coflix: return "Multi"
    case .omega: return "Omega"
    case .purstream: return "Bravo"
    case .fstream: return "FStream"
    case .wiflIX: return "Lynx"
    case .j1f: return "1J1F"
    case .swiftflow: return "SwiftFlow"
    case .swiftflux: return "SwiftFlux"
    case .viper: return "Viper"
    case .kisskh: return "KissKH"
    case .vox: return "Vox"
    case .anime: return "Anime"
    case .vodix: return "Vodix"
    }
  }
}

enum Lang: String, CaseIterable, Codable, Hashable, Sendable {
  case vf = "VF"
  case vostfr = "VOSTFR"
  case vo = "VO"
  case unknown = "UNKNOWN"

  var label: String? {
    switch self {
    case .vf: return "VF"
    case .vostfr: return "VOSTFR"
    case .vo: return "VO"
    case .unknown: return nil
    }
  }
}

enum StreamKind: String, Hashable, Sendable {
  case hls = "HLS"
  case file = "FILE"
}

struct SubtitleTrack: Identifiable, Hashable, Sendable {
  let url: String
  let label: String
  let lang: String
  let format: String
  let isDefault: Bool
  let source: String?
  let headers: [String: String]

  var id: String { "\(url)|\(lang)" }

  init(
    url: String,
    label: String,
    lang: String,
    format: String,
    isDefault: Bool = false,
    source: String? = nil,
    headers: [String: String] = [:]
  ) {
    self.url = url
    self.label = label
    self.lang = lang
    self.format = format
    self.isDefault = isDefault
    self.source = source
    self.headers = headers
  }
}

struct PlaybackSource: Identifiable, Hashable, Sendable {
  let provider: Provider
  let label: String
  let language: Lang
  let quality: String?
  let host: String?
  let embedUrl: String?
  let streamUrl: String?
  let kind: StreamKind
  let subtitles: [SubtitleTrack]
  let headers: [String: String]
  let langTag: String?
  let shownLang: String?

  var langLabel: String? {
    langTag ?? shownLang ?? language.label
  }

  var playable: Bool {
    streamUrl != nil
  }

  var id: String {
    "\(provider.rawValue)|\(streamUrl ?? embedUrl ?? label)|\(label)"
  }

  init(
    provider: Provider,
    label: String,
    language: Lang,
    quality: String? = nil,
    host: String? = nil,
    embedUrl: String? = nil,
    streamUrl: String? = nil,
    kind: StreamKind = .hls,
    subtitles: [SubtitleTrack] = [],
    headers: [String: String] = [:],
    langTag: String? = nil,
    shownLang: String? = nil
  ) {
    self.provider = provider
    self.label = label
    self.language = language
    self.quality = quality
    self.host = host
    self.embedUrl = embedUrl
    self.streamUrl = streamUrl
    self.kind = kind
    self.subtitles = subtitles
    self.headers = headers
    self.langTag = langTag
    self.shownLang = shownLang
  }
}

struct PlayRequest: Hashable, Sendable {
  let type: MediaType
  let tmdbId: Int
  let title: String
  let posterPath: String?
  let backdropPath: String?
  let season: Int?
  let episode: Int?
  let episodeTitle: String?
  let imdbId: String?
  let isAnimation: Bool

  var isTv: Bool { type == .tv }

  var progressKey: String {
    if isTv {
      return "progress_tv_\(tmdbId)_s\(season ?? 1)_e\(episode ?? 1)"
    }
    return "progress_\(tmdbId)"
  }
}

struct VipCheck: Decodable, Sendable {
  let vip: Bool
  let expiresAt: String?
  let reason: String?

  init(from decoder: Decoder) throws {
    let c = try decoder.container(keyedBy: CodingKeys.self)
    vip = (try? c.decode(Bool.self, forKey: .vip)) ?? false
    expiresAt = try? c.decodeIfPresent(String.self, forKey: .expiresAt)
    reason = try? c.decodeIfPresent(String.self, forKey: .reason)
  }

  private enum CodingKeys: String, CodingKey {
    case vip, expiresAt, reason
  }
}

// MARK: - Anime-sama DTOs

struct AnimeLinks: Decodable, Sendable {
  let language: String
  let players: [String]
  let pending: Int

  init(from decoder: Decoder) throws {
    let c = try decoder.container(keyedBy: CodingKeys.self)
    language = (try? c.decode(String.self, forKey: .language)) ?? ""
    players = (try? c.decode([String].self, forKey: .players)) ?? []
    pending = (try? c.decode(Int.self, forKey: .pending)) ?? 0
  }

  private enum CodingKeys: String, CodingKey {
    case language, players, pending
  }
}

struct AnimeEpisode: Decodable, Sendable {
  let name: String
  let index: Int
  let links: [AnimeLinks]

  enum CodingKeys: String, CodingKey {
    case name, index
    case links = "streaming_links"
  }

  init(from decoder: Decoder) throws {
    let c = try decoder.container(keyedBy: CodingKeys.self)
    name = (try? c.decode(String.self, forKey: .name)) ?? ""
    index = (try? c.decode(Int.self, forKey: .index)) ?? 0
    links = (try? c.decode([AnimeLinks].self, forKey: .links)) ?? []
  }
}

struct AnimeSeason: Decodable, Sendable {
  let name: String
  let path: String
  let episodes: [AnimeEpisode]

  init(from decoder: Decoder) throws {
    let c = try decoder.container(keyedBy: CodingKeys.self)
    name = (try? c.decode(String.self, forKey: .name)) ?? ""
    path = (try? c.decode(String.self, forKey: .path)) ?? ""
    episodes = (try? c.decode([AnimeEpisode].self, forKey: .episodes)) ?? []
  }

  private enum CodingKeys: String, CodingKey {
    case name, path, episodes
  }
}

struct AnimeWork: Decodable, Sendable {
  let name: String
  let slug: String?
  let seasons: [AnimeSeason]

  init(from decoder: Decoder) throws {
    let c = try decoder.container(keyedBy: CodingKeys.self)
    name = (try? c.decode(String.self, forKey: .name)) ?? ""
    slug = try? c.decodeIfPresent(String.self, forKey: .slug)
    seasons = (try? c.decode([AnimeSeason].self, forKey: .seasons)) ?? []
  }

  private enum CodingKeys: String, CodingKey {
    case name, slug, seasons
  }
}

struct AnimeEpisodeLinks: Decodable, Sendable {
  let links: [AnimeLinks]
  let m3u8ByPlayer: [String: String]

  enum CodingKeys: String, CodingKey {
    case links = "streaming_links"
    case m3u8ByPlayer
  }

  init(from decoder: Decoder) throws {
    let c = try decoder.container(keyedBy: CodingKeys.self)
    links = (try? c.decode([AnimeLinks].self, forKey: .links)) ?? []
    m3u8ByPlayer = (try? c.decode([String: String].self, forKey: .m3u8ByPlayer)) ?? [:]
  }
}

struct AnimeTmdbRef: Decodable, Sendable {
  let type: String
  let id: Int
}

struct AnimeCatalogueItem: Decodable, Sendable {
  let slug: String
  let name: String
  let posterPath: String?
  let tmdb: AnimeTmdbRef?
  let year: Int?

  func toMediaItem() -> MediaItem? {
    guard let tmdb, tmdb.id > 0, let posterPath, !posterPath.isEmpty else { return nil }
    let mediaType: MediaType = tmdb.type == "movie" ? .movie : .tv
    return MediaItem(
      id: tmdb.id,
      type: mediaType,
      title: name,
      posterPath: posterPath,
      backdropPath: nil,
      overview: "",
      rating: nil,
      year: year.map(String.init),
      adult: false
    )
  }
}

struct AnimeCataloguePage: Decodable, Sendable {
  let page: Int
  let totalPages: Int
  let items: [AnimeCatalogueItem]

  init(from decoder: Decoder) throws {
    let c = try decoder.container(keyedBy: CodingKeys.self)
    page = (try? c.decode(Int.self, forKey: .page)) ?? 1
    totalPages = (try? c.decode(Int.self, forKey: .totalPages)) ?? 1
    items = (try? c.decode([AnimeCatalogueItem].self, forKey: .items)) ?? []
  }

  private enum CodingKeys: String, CodingKey {
    case page, totalPages, items
  }
}
