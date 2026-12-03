import CryptoKit
import Foundation

/// Source Vodix : résolution du défi PoW SHA-256 + échange manifeste HLS + sous-titres
/// (port de `app-tv/.../VodixSources.kt`).
final class VodixSources: @unchecked Sendable {
  static let maxSources = 8
  private static let siteOrigin = "https://movix.luxe"
  static let playHeaders: [String: String] = [
    "Referer": "\(siteOrigin)/",
    "User-Agent": MediaHeaders.signedUserAgent,
  ]
  private static let gateHeaders: [String: String] = [
    "Origin": siteOrigin,
    "User-Agent": MediaHeaders.signedUserAgent,
  ]

  struct Listed: Sendable {
    let code: String
    let quality: String?
    let language: String?
    let label: String?
  }

  private let api: MovixApiClient
  private let session: URLSession

  init(api: MovixApiClient, session: URLSession = .shared) {
    self.api = api
    self.session = session
  }

  func load(req: PlayRequest) async -> [PlaybackSource] {
    let path = req.isTv
      ? "api/vodix/tv/\(req.tmdbId)/\(req.season ?? 1)/\(req.episode ?? 1)"
      : "api/vodix/movie/\(req.tmdbId)"
    guard let body = try? await api.getSource(path: path, query: [:], vipKey: nil, resolve: false),
          !body.pending,
          let json = try? JSONSerialization.jsonObject(with: body.data),
          let parsed = Self.parseList(json) else {
      return []
    }

    let candidates = Array(parsed.sources.prefix(Self.maxSources))
    return await withTaskGroup(of: PlaybackSource?.self) { group in
      for item in candidates {
        group.addTask { [weak self] in
          try? await self?.open(base: parsed.base, item: item)
        }
      }
      var out = [PlaybackSource]()
      for await source in group {
        if let source { out.append(source) }
      }
      return out
    }
  }

  private func open(base: URL, item: Listed) async throws -> PlaybackSource {
    let manifestURL = try await fetchManifest(base: base, code: item.code)
    let subs = await fetchSubtitles(manifest: manifestURL, language: item.language)
    return PlaybackSource(
      provider: .vodix,
      label: Self.label(for: item),
      language: Self.language(item.language),
      quality: item.quality,
      host: "vodix",
      streamUrl: manifestURL.absoluteString,
      kind: .hls,
      subtitles: subs,
      headers: Self.playHeaders,
      langTag: Self.langTag(item.language),
      shownLang: Self.shownLang(item.language)
    )
  }

  private func fetchManifest(base: URL, code: String) async throws -> URL {
    guard let gateURL = Self.sameOrigin(base: base, path: "/e/\(code)/challenge") else {
      throw URLError(.badURL)
    }
    let gate = try await fetchJSON(url: gateURL, headers: Self.gateHeaders)
    guard let challenge = gate["challenge"] as? String,
          let exchangePath = gate["url"] as? String,
          let exchangeURL = Self.sameOrigin(base: base, path: exchangePath) else {
      throw URLError(.cannotParseResponse)
    }
    let bits = (gate["bits"] as? Int) ?? 0
    let nonce = await Task.detached(priority: .userInitiated) {
      Self.solveProofOfWork(challenge: challenge, bits: bits)
    }.value

    var request = URLRequest(url: exchangeURL)
    request.httpMethod = "POST"
    request.setValue("application/json", forHTTPHeaderField: "Content-Type")
    for (k, v) in Self.gateHeaders { request.setValue(v, forHTTPHeaderField: k) }
    request.httpBody = try JSONSerialization.data(withJSONObject: [
      "challenge": challenge,
      "nonce": nonce,
    ])

    let (data, response) = try await session.data(for: request)
    guard let http = response as? HTTPURLResponse, (200..<300).contains(http.statusCode),
          let answer = try JSONSerialization.jsonObject(with: data) as? [String: Any],
          let streamPath = answer["url"] as? String,
          let resolved = Self.sameOrigin(base: base, path: streamPath) else {
      throw URLError(.badServerResponse)
    }
    return resolved
  }

  private func fetchSubtitles(manifest: URL, language: String?) async -> [SubtitleTrack] {
    async let a = fetchJSONArray(url: URL(string: "subtitles.json", relativeTo: manifest)?.absoluteURL)
    async let b = fetchJSONArray(url: URL(string: "external-subtitles", relativeTo: manifest)?.absoluteURL)
    let lists = await [a, b].compactMap { $0 }
    return Self.parseSubtitles(manifest: manifest, lists: lists, language: language)
  }

  private func fetchJSON(url: URL, headers: [String: String]) async throws -> [String: Any] {
    var request = URLRequest(url: url)
    for (k, v) in headers { request.setValue(v, forHTTPHeaderField: k) }
    let (data, response) = try await session.data(for: request)
    guard let http = response as? HTTPURLResponse, (200..<300).contains(http.statusCode),
          let obj = try JSONSerialization.jsonObject(with: data) as? [String: Any] else {
      throw URLError(.badServerResponse)
    }
    return obj
  }

  private func fetchJSONArray(url: URL?) async -> [[String: Any]]? {
    guard let url else { return nil }
    var request = URLRequest(url: url)
    for (k, v) in Self.playHeaders { request.setValue(v, forHTTPHeaderField: k) }
    guard let (data, response) = try? await session.data(for: request),
          let http = response as? HTTPURLResponse, (200..<300).contains(http.statusCode),
          let arr = try? JSONSerialization.jsonObject(with: data) as? [[String: Any]] else {
      return nil
    }
    return arr
  }

  // MARK: - Helpers statiques

  static func sameOrigin(base: URL, path: String) -> URL? {
    guard let resolved = URL(string: path, relativeTo: base)?.absoluteURL,
          resolved.scheme == base.scheme,
          resolved.host == base.host,
          resolved.port == base.port else {
      return nil
    }
    return resolved
  }

  static func parseList(_ root: Any?) -> (base: URL, sources: [Listed])? {
    guard let dict = root as? [String: Any],
          let baseRaw = dict["base"] as? String,
          let base = URL(string: baseRaw),
          let arr = dict["sources"] as? [[String: Any]] else {
      return nil
    }
    let items: [Listed] = arr.compactMap { entry in
      guard let code = (entry["code"] as? String)?.trimmingCharacters(in: .whitespacesAndNewlines),
            code.range(of: #"^[A-Za-z0-9_-]{4,64}$"#, options: .regularExpression) != nil else {
        return nil
      }
      return Listed(
        code: code,
        quality: (entry["quality"] as? String)?.trimmingCharacters(in: .whitespacesAndNewlines),
        language: (entry["language"] as? String)?.trimmingCharacters(in: .whitespacesAndNewlines),
        label: (entry["label"] as? String)?.trimmingCharacters(in: .whitespacesAndNewlines)
      )
    }
    guard !items.isEmpty else { return nil }
    let sorted = items.sorted { a, b in
      let ha = height(of: a.quality)
      let hb = height(of: b.quality)
      if ha != hb { return ha > hb }
      return rank(of: a.language) < rank(of: b.language)
    }
    return (base, sorted)
  }

  static func height(of quality: String?) -> Int {
    let text = (quality ?? "").lowercased()
    if text.contains("2160") || text.contains("4k") || text.contains("uhd") { return 2160 }
    if let match = text.range(of: #"(\d{3,4})p"#, options: .regularExpression) {
      let digits = text[match].dropLast()
      return Int(digits) ?? 0
    }
    return 0
  }

  private static let languageOrder = ["MULTI", "VFF", "TRUEFRENCH", "VF", "FRENCH", "VFQ", "VOSTFR", "VO"]

  private static func rank(of raw: String?) -> Int {
    guard let upper = raw?.uppercased(), let idx = languageOrder.firstIndex(of: upper) else {
      return languageOrder.count
    }
    return idx
  }

  static func label(for item: Listed) -> String {
    if let label = item.label, !label.isEmpty { return "Vodix \(label)" }
    return ["Vodix", item.quality, item.language].compactMap { $0 }.joined(separator: " ")
  }

  static func language(_ raw: String?) -> Lang {
    switch raw?.trimmingCharacters(in: .whitespacesAndNewlines).uppercased() {
    case nil, "": return .unknown
    case "MULTI", "VFF", "TRUEFRENCH", "VF", "FRENCH", "VFQ", "VFI": return .vf
    default: return SourceParsers.language(raw)
    }
  }

  static func shownLang(_ raw: String?) -> String? {
    let u = raw?.trimmingCharacters(in: .whitespacesAndNewlines).uppercased()
    return u == "MULTI" ? "MULTI" : nil
  }

  static func langTag(_ raw: String?) -> String? {
    let u = raw?.trimmingCharacters(in: .whitespacesAndNewlines).uppercased()
    return u == "VFQ" ? "VFQ" : nil
  }

  static func solveProofOfWork(challenge: String, bits: Int) -> String {
    let want = min(max(bits, 0), 32)
    if want == 0 { return "0" }
    let limit = UInt64(1) << (32 - want)
    var nonce: UInt64 = 0
    while true {
      let input = Data("\(challenge):\(nonce)".utf8)
      let digest = SHA256.hash(data: input)
      var iterator = digest.makeIterator()
      let b0 = UInt64(iterator.next() ?? 0)
      let b1 = UInt64(iterator.next() ?? 0)
      let b2 = UInt64(iterator.next() ?? 0)
      let b3 = UInt64(iterator.next() ?? 0)
      let head = (b0 << 24) | (b1 << 16) | (b2 << 8) | b3
      if head < limit { return String(nonce) }
      nonce += 1
    }
  }

  private static func parseSubtitles(manifest: URL, lists: [[[String: Any]]], language: String?) -> [SubtitleTrack] {
    var tracks = [(url: String, lang: String, forced: Bool, label: String)]()
    for list in lists {
      for entry in list {
        guard let raw = entry["url"] as? String,
              (entry["format"] as? String) != "bitmap",
              let resolved = URL(string: raw, relativeTo: manifest)?.absoluteURL,
              resolved.host == manifest.host else { continue }
        let rawLang = (entry["language"] as? String ?? "").lowercased()
        let lang: String
        switch rawLang {
        case "fre", "fra", "fr": lang = "fr"
        case "eng", "en": lang = "en"
        case "spa", "es": lang = "es"
        case "ita", "it": lang = "it"
        case "ger", "deu", "de": lang = "de"
        case "por", "pt": lang = "pt"
        case "ara", "ar": lang = "ar"
        case "jpn", "ja": lang = "ja"
        case "kor", "ko": lang = "ko"
        default: lang = rawLang.count >= 2 && rawLang.count <= 3 ? rawLang : "und"
        }
        let forced = (entry["forced"] as? Bool) == true
        let baseName = lang == "fr" ? "Français" : (lang == "en" ? "Anglais" : lang.uppercased())
        let label = forced ? "\(baseName) forcés" : baseName
        tracks.append((resolved.absoluteString, lang, forced, label))
      }
    }
    tracks.sort { a, b in
      let af = a.lang == "fr" ? 0 : 1
      let bf = b.lang == "fr" ? 0 : 1
      if af != bf { return af < bf }
      return (a.forced ? 1 : 0) < (b.forced ? 1 : 0)
    }
    let original = ["VO", "VOSTFR"].contains((language ?? "").trimmingCharacters(in: .whitespacesAndNewlines).uppercased())
    let defaultIdx = original
      ? (tracks.firstIndex(where: { $0.lang == "fr" && !$0.forced }) ?? tracks.firstIndex(where: { $0.lang == "fr" }))
      : tracks.firstIndex(where: { $0.lang == "fr" && $0.forced })

    return tracks.enumerated().map { idx, t in
      SubtitleTrack(
        url: t.url,
        label: t.label,
        lang: t.lang,
        format: "vtt",
        isDefault: idx == defaultIdx,
        headers: playHeaders
      )
    }
  }
}
