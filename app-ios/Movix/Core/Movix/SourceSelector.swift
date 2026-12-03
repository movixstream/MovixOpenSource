import Foundation

/// Tri et sélection des sources jouables (port de `app-tv/.../SourceSelector.kt`).
enum SourceSelector {
  private static let langRanks: [Lang: [Lang: Int]] = [
    .vf: [.vf: 0, .vostfr: 1, .unknown: 2, .vo: 3],
    .vostfr: [.vostfr: 0, .vo: 1, .unknown: 2, .vf: 3],
    .vo: [.vo: 0, .vostfr: 1, .unknown: 2, .vf: 3],
  ]

  private static let providerOrder: [Provider] = [
    .vodix, .fstream, .swiftflux, .wiflIX, .viper, .j1f, .omega, .links,
    .swiftflow, .vox, .anime, .purstream, .kisskh, .coflix,
  ]

  private static let hostOrder: [String] = [
    "voe", "vidmoly", "vidzy", "uqload", "sibnet", "veev", "doodstream", "lulustream", "vidara",
    "seekstreaming", "smoothpre", "minochinos", "darkibox", "supervideo", "dropload", "oneupload", "fsvid",
  ]

  private static func categoryRank(_ source: PlaybackSource) -> Int {
    if source.provider == .purstream { return 2 }
    if source.provider == .kisskh { return 4 }
    if source.provider == .links && source.embedUrl == nil { return 3 }
    return source.kind == .hls ? 0 : 1
  }

  private static func rank<T: Equatable>(in list: [T], value: T?) -> Int {
    guard let value, let idx = list.firstIndex(of: value) else { return list.count }
    return idx
  }

  static func playable(_ all: [PlaybackSource], prefer: Lang = .vf) -> [PlaybackSource] {
    let langs = langRanks[prefer] ?? langRanks[.vf]!
    let sorted = all.filter { $0.playable }.sorted { a, b in
      let la = langs[a.language] ?? 9
      let lb = langs[b.language] ?? 9
      if la != lb { return la < lb }

      let ta = a.langTag != nil ? 1 : 0
      let tb = b.langTag != nil ? 1 : 0
      if ta != tb { return ta < tb }

      let ca = categoryRank(a)
      let cb = categoryRank(b)
      if ca != cb { return ca < cb }

      let pa = rank(in: providerOrder, value: a.provider)
      let pb = rank(in: providerOrder, value: b.provider)
      if pa != pb { return pa < pb }

      let ha = rank(in: hostOrder, value: a.host)
      let hb = rank(in: hostOrder, value: b.host)
      if ha != hb { return ha < hb }

      return a.label < b.label
    }

    var seenStream = Set<String>()
    var seenEmbed = Set<String>()
    return sorted.filter { source in
      guard let streamUrl = source.streamUrl, seenStream.insert(streamUrl).inserted else {
        return false
      }
      if let embed = source.embedUrl {
        return seenEmbed.insert(embed).inserted
      }
      return true
    }
  }
}
