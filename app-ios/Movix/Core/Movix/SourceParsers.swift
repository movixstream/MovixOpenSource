import Foundation

/// Parseurs tolérants pour les réponses des routes de sources de la Main API
/// (port de `app-tv/.../SourceParsers.kt`).
enum SourceParsers {
  private static let knownHosts = [
    "voe", "vidmoly", "vidzy", "uqload", "sibnet", "veev", "doodstream", "dood", "lulustream", "lulu",
    "vidara", "seekstreaming", "smoothpre", "minochinos", "darkibox", "supervideo", "dropload", "oneupload", "fsvid",
  ]

  private static let fileHosts: Set<String> = ["uqload", "doodstream", "sibnet", "veev"]

  private static let hosterLabels: [String: String] = [
    "voe": "Voe", "vidmoly": "Vidmoly", "uqload": "Uqload", "sibnet": "Sibnet", "veev": "Veev",
    "doodstream": "DoodStream", "darkibox": "Darkibox", "dropload": "Dropload", "fsvid": "Fsvid",
    "lulustream": "LuluStream", "vidara": "Vidara", "seekstreaming": "SeekStreaming", "smoothpre": "SmoothPre",
    "minochinos": "Minochinos", "vidzy": "Vidzy", "supervideo": "Supervideo", "oneupload": "OneUpload",
  ]

  static func isPending(_ root: Any?) -> Bool {
    (root as? [String: Any])?["pending"] as? Bool == true
  }

  static func language(_ raw: String?) -> Lang {
    guard let s = raw?.trimmingCharacters(in: .whitespacesAndNewlines).lowercased(), !s.isEmpty else {
      return .unknown
    }
    if s.contains("vostfr") || s == "vost" { return .vostfr }
    if s.hasPrefix("vf") || s.contains("french") || s.contains("français") || s.contains("francais")
      || s == "fr" || s.contains("truefrench") {
      return .vf
    }
    if s.hasPrefix("vo") || s.contains("english") || s == "en" { return .vo }
    return .unknown
  }

  static func hoster(_ url: String?) -> String? {
    guard let url, let host = MediaHeaders.hostnameOf(url) else { return nil }
    guard let match = knownHosts.first(where: { host.contains($0) }) else { return nil }
    if match == "dood" { return "doodstream" }
    if match == "lulu" { return "lulustream" }
    return match
  }

  static func hosterLabel(_ id: String) -> String {
    if let known = hosterLabels[id.lowercased()] { return known }
    return id.prefix(1).uppercased() + id.dropFirst()
  }

  static func kind(for streamUrl: String, host: String?) -> StreamKind {
    let lower = streamUrl.lowercased()
    if lower.contains(".m3u8") || lower.contains("m3u8%") { return .hls }
    let beforeQuery = lower.split(separator: "?", maxSplits: 1).first.map(String.init) ?? lower
    if beforeQuery.hasSuffix(".mp4") || lower.contains(".mp4%") || lower.contains(".mp4&") { return .file }
    if let host, fileHosts.contains(host) { return .file }
    return .hls
  }

  // MARK: - Helpers JSON

  private static func str(_ value: Any?) -> String? {
    guard let raw = value as? String else { return nil }
    let trimmed = raw.trimmingCharacters(in: .whitespacesAndNewlines)
    return trimmed.isEmpty ? nil : trimmed
  }

  private static func bool(_ value: Any?) -> Bool {
    (value as? Bool) == true
  }

  private static func obj(_ value: Any?) -> [String: Any]? {
    value as? [String: Any]
  }

  private static func arr(_ value: Any?) -> [Any] {
    (value as? [Any]) ?? []
  }

  private static func hostLabel(_ host: String?, fallback: String?) -> String {
    if let host { return hosterLabel(host) }
    return fallback ?? "Lecteur"
  }

  private static func playerName(_ raw: String?, host: String?) -> String? {
    if host == "fsvid" || raw?.caseInsensitiveCompare("premium") == .orderedSame {
      return "Fsvid"
    }
    return raw
  }

  private static func parseSubtitles(_ value: Any?) -> [SubtitleTrack] {
    arr(value).compactMap { entry in
      guard let dict = obj(entry),
            let url = str(dict["url"]),
            url.hasPrefix("https://") else { return nil }
      let lang = str(dict["lang"]) ?? "und"
      return SubtitleTrack(
        url: url,
        label: str(dict["label"]) ?? lang.uppercased(),
        lang: lang,
        format: str(dict["format"]) ?? "vtt",
        isDefault: bool(dict["default"])
      )
    }
  }

  private static func makePlayer(
    provider: Provider,
    dict: [String: Any],
    lang: Lang,
    label: (String?) -> String,
    quality: String? = nil,
    urlKeys: [String] = ["url", "link", "decoded_url"]
  ) -> PlaybackSource? {
    let embed = urlKeys.compactMap { str(dict[$0]) }.first
    let m3u8 = str(dict["m3u8Url"])
    guard embed != nil || m3u8 != nil else { return nil }
    let host = hoster(embed)
    return PlaybackSource(
      provider: provider,
      label: label(host),
      language: lang,
      quality: quality,
      host: host,
      embedUrl: embed,
      streamUrl: m3u8,
      kind: m3u8.map { kind(for: $0, host: host) } ?? .hls,
      subtitles: parseSubtitles(dict["subtitles"])
    )
  }

  // MARK: - Parsers par route

  static func links(_ root: Any?) -> [PlaybackSource] {
    guard let rootDict = obj(root) else { return [] }
    let dataField = rootDict["data"]
    let dataObj: [String: Any]?
    if let first = arr(dataField).first {
      dataObj = obj(first)
    } else {
      dataObj = obj(dataField)
    }
    let linksList = arr(dataObj?["links"])
    let m3u8By = obj(rootDict["m3u8ByPlayer"])
    let subsBy = obj(rootDict["subtitlesByPlayer"])

    var n = 0
    return linksList.compactMap { entry in
      let directUrl = str(entry)
      let dict = obj(entry)
      guard let url = directUrl ?? str(dict?["url"]) else { return nil }
      let parsedLang = language(str(dict?["language"]))
      let lang: Lang = parsedLang == .unknown ? .vf : parsedLang
      let host = hoster(url)
      let beforeQuery = url.lowercased().split(separator: "?", maxSplits: 1).first.map(String.init) ?? ""
      if beforeQuery.hasSuffix(".mp4") {
        return PlaybackSource(
          provider: .links,
          label: str(dict?["label"]) ?? "Viblix",
          language: lang,
          host: host,
          streamUrl: url,
          kind: .file
        )
      }
      n += 1
      let domain = MediaHeaders.hostnameOf(url).map {
        $0.hasPrefix("www.") ? String($0.dropFirst(4)) : $0
      }
      let label: String
      if host == "seekstreaming" {
        label = "SeekStreaming \(n)"
      } else if let domain {
        label = "\(domain) · Lecteur Movix \(n)"
      } else {
        label = "Lecteur Movix \(n)"
      }
      let m3u8 = str(m3u8By?[url])
      return PlaybackSource(
        provider: .links,
        label: label,
        language: lang,
        host: host,
        embedUrl: url,
        streamUrl: m3u8,
        kind: m3u8.map { kind(for: $0, host: host) } ?? .hls,
        subtitles: parseSubtitles(subsBy?[url])
      )
    }
  }

  static func coflix(_ root: Any?) -> [PlaybackSource] {
    guard let rootDict = obj(root) else { return [] }
    let current = obj(rootDict["current_episode"])
    let currentLinks = arr(current?["player_links"])
    let players = currentLinks.isEmpty ? arr(rootDict["player_links"]) : currentLinks
    return players.enumerated().compactMap { idx, entry in
      guard let dict = obj(entry) else { return nil }
      let parsedLang = language(str(dict["language"]))
      let lang: Lang = parsedLang == .unknown ? .vf : parsedLang
      let name = str(dict["quality"])?.split(separator: "/", maxSplits: 1).first
        .map { String($0).trimmingCharacters(in: .whitespacesAndNewlines) }
        .flatMap { $0.isEmpty ? nil : $0 }
      return makePlayer(
        provider: .coflix,
        dict: dict,
        lang: lang,
        label: { h in playerName(name, host: h) ?? name ?? hostLabel(h, fallback: "Source \(idx + 1)") },
        urlKeys: ["decoded_url", "clone_url", "url"]
      )
    }
  }

  static func omega(_ root: Any?) -> [PlaybackSource] {
    guard let rootDict = obj(root) else { return [] }
    return arr(rootDict["player_links"]).enumerated().compactMap { idx, entry in
      guard let dict = obj(entry) else { return nil }
      let rawPlayer = str(dict["player"]).map { $0.prefix(1).uppercased() + $0.dropFirst() }
      return makePlayer(
        provider: .omega,
        dict: dict,
        lang: .vf,
        label: { h in rawPlayer ?? hostLabel(h, fallback: "Lecteur \(idx + 1)") },
        quality: bool(dict["is_hd"]) ? "HD" : nil,
        urlKeys: ["link", "url"]
      )
    }
  }

  static func purstream(_ root: Any?) -> [PlaybackSource] {
    guard let rootDict = obj(root) else { return [] }
    return arr(rootDict["sources"]).compactMap { entry in
      guard let dict = obj(entry), let url = str(dict["url"]) else { return nil }
      let rawName = str(dict["name"]) ?? "Bravo"
      let cleaned = rawName
        .replacingOccurrences(of: #"^pur\s*\|\s*"#, with: "", options: [.regularExpression, .caseInsensitive])
        .replacingOccurrences(of: " | ", with: " - ")
      let parsedLang = language(cleaned)
      let format = (str(dict["format"]) ?? "").lowercased()
      return PlaybackSource(
        provider: .purstream,
        label: cleaned,
        language: parsedLang == .unknown ? .vf : parsedLang,
        streamUrl: url,
        kind: format.contains("mp4") ? .file : kind(for: url, host: nil)
      )
    }
  }

  static func fstream(_ root: Any?, episode: Int?) -> [PlaybackSource] {
    guard let rootDict = obj(root) else { return [] }
    let groups: [String: Any]?
    if let episode {
      groups = obj(obj(obj(rootDict["episodes"])?[String(episode)])?["languages"])
    } else {
      groups = obj(rootDict["players"])
    }
    guard let groups else { return [] }
    let order = episode != nil ? ["VF", "VOSTFR", "VOENG", "Default"] : ["VFQ", "VFF", "VOSTFR", "Default"]
    let keys = order.filter { groups[$0] != nil } + groups.keys.filter { !order.contains($0) }.sorted()

    return keys.flatMap { cat in
      let lang: Lang = cat == "Default" ? .vf : language(cat)
      return arr(groups[cat]).compactMap { entry -> PlaybackSource? in
        guard let dict = obj(entry) else { return nil }
        let quality = str(dict["quality"])
        return makePlayer(
          provider: .fstream,
          dict: dict,
          lang: lang,
          label: { h in
            let base = "\(cat) - \(playerName(str(dict["player"]), host: h) ?? hostLabel(h, fallback: nil))"
            return [base, quality].compactMap { $0 }.joined(separator: " ")
          },
          quality: quality
        )
      }
    }
  }

  static func vfVostfr(provider: Provider, root: Any?, episode: Int?) -> [PlaybackSource] {
    guard let rootDict = obj(root) else { return [] }
    let container: [String: Any]?
    if let episode {
      container = obj(obj(rootDict["episodes"])?[String(episode)])
    } else {
      container = obj(rootDict["players"])
    }
    guard let container else { return [] }

    let pairs: [(String, Lang)] = [("vf", .vf), ("vostfr", .vostfr)]
    return pairs.flatMap { key, lang in
      arr(container[key]).compactMap { entry -> PlaybackSource? in
        guard let dict = obj(entry) else { return nil }
        let rawName = playerName(str(dict["label"]) ?? str(dict["name"]), host: nil)
        let quality = str(dict["label"]).flatMap { $0.contains("p") ? $0 : nil }
        return makePlayer(
          provider: provider,
          dict: dict,
          lang: lang,
          label: { h in
            let suffix = playerName(rawName, host: h) ?? hostLabel(h, fallback: nil)
            return "\(provider.label) \(lang.label ?? "") - \(suffix)"
          },
          quality: quality
        )
      }
    }
  }

  static func viper(_ root: Any?, isTv: Bool = false) -> [PlaybackSource] {
    guard let linksObj = obj(obj(root)?["links"]) else { return [] }
    let pairs: [(String, Lang)] = [("vf", .vf), ("vostfr", .vostfr)]
    return pairs.flatMap { key, lang in
      arr(linksObj[key]).enumerated().compactMap { idx, entry -> PlaybackSource? in
        guard let dict = obj(entry) else { return nil }
        return makePlayer(
          provider: .viper,
          dict: dict,
          lang: lang,
          label: { h in
            let server = str(dict["server"]) ?? hostLabel(h, fallback: nil)
            return isTv ? server : "Viper \(lang.label ?? "") - \(server) \(idx + 1)"
          },
          quality: "HD"
        )
      }
    }
  }

  static func kisskh(_ root: Any?) -> [PlaybackSource] {
    guard let rootDict = obj(root) else { return [] }
    let subs: [SubtitleTrack] = arr(rootDict["subtitles"]).compactMap { entry in
      guard let dict = obj(entry),
            str(obj(dict["cipher"])?["mode"]) == "none",
            let url = str(dict["proxyUrl"]) ?? str(dict["sourceUrl"]) else { return nil }
      let lang = str(dict["lang"]) ?? "und"
      return SubtitleTrack(
        url: url,
        label: str(dict["label"]) ?? lang,
        lang: lang,
        format: str(dict["format"]) ?? "srt"
      )
    }
    return arr(rootDict["sources"]).compactMap { entry in
      guard let dict = obj(entry), let url = str(dict["url"]) else { return nil }
      let isMp4 = str(dict["type"]) == "mp4"
      return PlaybackSource(
        provider: .kisskh,
        label: "KissKH",
        language: .vostfr,
        streamUrl: url,
        kind: isMp4 ? .file : .hls,
        subtitles: subs
      )
    }
  }

  static func vox(_ root: Any?) -> [PlaybackSource] {
    guard let rootDict = obj(root) else { return [] }
    return arr(rootDict["data"]).compactMap { entry in
      guard let dict = obj(entry) else { return nil }
      return makePlayer(
        provider: .vox,
        dict: dict,
        lang: .vostfr,
        label: { h in str(dict["name"]) ?? hostLabel(h, fallback: nil) },
        urlKeys: ["link", "url"]
      )
    }
  }

  static func animeLanguage(_ raw: String) -> Lang {
    let s = raw.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
    if s.hasPrefix("vostfr") { return .vostfr }
    if s.hasPrefix("vf") || s == "vqc" { return .vf }
    return .vo
  }

  static func animeSources(links: [AnimeLinks], m3u8ByPlayer: [String: String]) -> [PlaybackSource] {
    var seenEmbeds = Set<String>()
    var results = [PlaybackSource]()
    for linkGroup in links {
      let lang = animeLanguage(linkGroup.language)
      let upper = linkGroup.language.trimmingCharacters(in: .whitespacesAndNewlines).uppercased()
      let tag = (!upper.isEmpty && upper != lang.label) ? upper : nil
      for url in linkGroup.players where url.hasPrefix("http") {
        guard seenEmbeds.insert(url).inserted else { continue }
        let host = hoster(url)
        let hostName = host.map(hosterLabel)
          ?? MediaHeaders.hostnameOf(url).map { $0.hasPrefix("www.") ? String($0.dropFirst(4)) : $0 }
          ?? "Lecteur"
        let m3u8 = m3u8ByPlayer[url].flatMap { $0.hasPrefix("http") ? $0 : nil }
        let label = [hostName, tag ?? lang.label].compactMap { $0 }.joined(separator: " ")
        results.append(
          PlaybackSource(
            provider: .anime,
            label: label,
            language: lang,
            host: host,
            embedUrl: url,
            streamUrl: m3u8,
            kind: m3u8.map { kind(for: $0, host: host) } ?? .hls,
            langTag: tag
          )
        )
      }
    }
    return results
  }
}
