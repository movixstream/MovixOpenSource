import Foundation

struct WatchProgress: Codable, Hashable, Identifiable, Sendable {
  let key: String
  let item: MediaItem
  let season: Int?
  let episode: Int?
  let episodeTitle: String?
  let position: TimeInterval
  let duration: TimeInterval
  let updatedAt: Date

  var id: String { key }

  var fraction: Double {
    guard duration > 0 else { return 0 }
    return min(max(position / duration, 0), 1)
  }

  var remainingText: String? {
    guard duration > position, duration > 0 else { return nil }
    let mins = max(1, Int((duration - position) / 60))
    return "\(mins) min restantes"
  }
}

private struct PersistedLibrary: Codable {
  var watchlist: [MediaItem] = []
  var progress: [String: WatchProgress] = [:]
  var watchedEpisodes: [Int: [String]] = [:]
}

@MainActor
final class LocalLibraryStore: ObservableObject {
  private static let tmdbKeyStorage = "movix.settings.tmdbKey"
  private static let vipKeyStorage = "movix.settings.vipKey"
  private static let preferredLangStorage = "movix.settings.preferredLang"

  @Published private(set) var watchlist: [MediaItem] = []
  @Published private(set) var progressMap: [String: WatchProgress] = [:]
  @Published private(set) var watchedEpisodes: [Int: Set<String>] = [:]

  @Published var userTmdbKey: String {
    didSet {
      defaults.set(userTmdbKey, forKey: Self.tmdbKeyStorage)
    }
  }

  @Published var vipKey: String {
    didSet {
      defaults.set(vipKey, forKey: Self.vipKeyStorage)
    }
  }

  @Published var preferredLang: Lang {
    didSet {
      defaults.set(preferredLang.rawValue, forKey: Self.preferredLangStorage)
    }
  }

  private let defaults: UserDefaults
  private let fileURL: URL

  init(defaults: UserDefaults = .standard) {
    self.defaults = defaults
    self.userTmdbKey = defaults.string(forKey: Self.tmdbKeyStorage) ?? ""
    self.vipKey = defaults.string(forKey: Self.vipKeyStorage) ?? ""
    if let rawLang = defaults.string(forKey: Self.preferredLangStorage),
       let parsed = Lang(rawValue: rawLang) {
      self.preferredLang = parsed
    } else {
      self.preferredLang = .vf
    }

    let appSupport = FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask).first
      ?? FileManager.default.temporaryDirectory
    let dir = appSupport.appendingPathComponent("Movix", isDirectory: true)
    try? FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
    self.fileURL = dir.appendingPathComponent("library.json")

    loadFromDisk()
  }

  var effectiveTmdbKey: String? {
    Self.currentEffectiveTmdbKey(defaults: defaults)
  }

  nonisolated static func currentEffectiveTmdbKey(defaults: UserDefaults = .standard) -> String? {
    let user = (defaults.string(forKey: tmdbKeyStorage) ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
    if !user.isEmpty { return user }
    if let bundled = Bundle.main.object(forInfoDictionaryKey: "TMDBApiKey") as? String {
      let clean = bundled.trimmingCharacters(in: .whitespacesAndNewlines)
      if !clean.isEmpty, !clean.hasPrefix("$(") {
        return clean
      }
    }
    return nil
  }

  var effectiveVipKey: String? {
    let clean = vipKey.trimmingCharacters(in: .whitespacesAndNewlines)
    return clean.isEmpty ? nil : clean
  }

  var continueWatching: [WatchProgress] {
    var bestByMediaKey = [String: WatchProgress]()
    for entry in progressMap.values {
      if entry.duration > 0, entry.fraction >= 0.96 { continue }
      if entry.position < 5 { continue }
      let mediaKey = entry.item.key
      if let existing = bestByMediaKey[mediaKey] {
        if entry.updatedAt > existing.updatedAt {
          bestByMediaKey[mediaKey] = entry
        }
      } else {
        bestByMediaKey[mediaKey] = entry
      }
    }
    return bestByMediaKey.values.sorted { $0.updatedAt > $1.updatedAt }
  }

  func isInWatchlist(_ item: MediaItem) -> Bool {
    watchlist.contains { $0.key == item.key }
  }

  func toggleWatchlist(_ item: MediaItem) {
    if let idx = watchlist.firstIndex(where: { $0.key == item.key }) {
      watchlist.remove(at: idx)
    } else {
      watchlist.insert(item, at: 0)
    }
    saveToDisk()
  }

  func progress(for key: String) -> WatchProgress? {
    progressMap[key]
  }

  func latestProgress(for item: MediaItem) -> WatchProgress? {
    progressMap.values
      .filter { $0.item.key == item.key }
      .max(by: { $0.updatedAt < $1.updatedAt })
  }

  func saveProgress(
    req: PlayRequest,
    item: MediaItem,
    position: TimeInterval,
    duration: TimeInterval
  ) {
    guard position.isFinite, position >= 1 else { return }
    let safeDuration = duration.isFinite && duration > 0 ? duration : 0
    let entry = WatchProgress(
      key: req.progressKey,
      item: item,
      season: req.season,
      episode: req.episode,
      episodeTitle: req.episodeTitle,
      position: position,
      duration: safeDuration,
      updatedAt: Date()
    )
    progressMap[req.progressKey] = entry

    if req.isTv, let s = req.season, let e = req.episode, safeDuration > 0, (position / safeDuration) >= 0.90 {
      var set = watchedEpisodes[req.tmdbId] ?? []
      set.insert("S\(s)E\(e)")
      watchedEpisodes[req.tmdbId] = set
    }
    saveToDisk()
  }

  func isEpisodeWatched(tvId: Int, season: Int, episode: Int) -> Bool {
    watchedEpisodes[tvId]?.contains("S\(season)E\(episode)") == true
  }

  func clearProgress(for key: String) {
    progressMap.removeValue(forKey: key)
    saveToDisk()
  }

  private func loadFromDisk() {
    guard let data = try? Data(contentsOf: fileURL),
          let decoded = try? JSONDecoder().decode(PersistedLibrary.self, from: data) else {
      return
    }
    watchlist = decoded.watchlist
    progressMap = decoded.progress
    watchedEpisodes = decoded.watchedEpisodes.mapValues { Set($0) }
  }

  private func saveToDisk() {
    let payload = PersistedLibrary(
      watchlist: watchlist,
      progress: progressMap,
      watchedEpisodes: watchedEpisodes.mapValues { Array($0) }
    )
    guard let data = try? JSONEncoder().encode(payload) else { return }
    try? data.write(to: fileURL, options: .atomic)
  }
}
