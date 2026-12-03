import Foundation

/// Résout dynamiquement le domaine actif de la Main API Movix :
/// `rentry.co/movix` -> `address.json` -> premier `api.<domaine>` qui répond en HTTPS.
actor ApiHostResolver {
  static let canonicalHost = "api.movix.men"
  static let rentryURL = URL(string: "https://rentry.co/movix")!
  static let resolverHosts = ["movix.online"]
  static let fallbackDomains = [
    "movix.miami",
    "movix.dog",
    "movix.luxe",
    "movix.college",
    "movix.men",
    "movix.fun",
    "movix.cash",
  ]

  private static let cachedHostKey = "movix.api.cachedHost"
  private static let cachedSiteKey = "movix.site.cachedUrl"

  private let session: URLSession
  private let defaults: UserDefaults
  private var currentHost: String?
  private var currentSiteURL: URL?

  init(
    session: URLSession = ApiHostResolver.makeProbeSession(),
    defaults: UserDefaults = .standard
  ) {
    self.session = session
    self.defaults = defaults
    self.currentHost = defaults.string(forKey: Self.cachedHostKey)
    if let raw = defaults.string(forKey: Self.cachedSiteKey) {
      self.currentSiteURL = URL(string: raw)
    }
  }

  private static func makeProbeSession() -> URLSession {
    let config = URLSessionConfiguration.ephemeral
    config.timeoutIntervalForRequest = 5
    config.timeoutIntervalForResource = 8
    config.requestCachePolicy = .reloadIgnoringLocalCacheData
    return URLSession(configuration: config)
  }

  func currentBaseURL() async -> URL {
    let host: String
    if let existing = currentHost, !existing.isEmpty {
      host = existing
    } else {
      host = await resolve(excluding: nil)
    }
    return URL(string: "https://\(host)")!
  }

  func currentSiteOrigin() -> String {
    currentSiteURL?.absoluteString ?? "https://movix.luxe/"
  }

  func activeHostSnapshot() -> String {
    currentHost ?? Self.canonicalHost
  }

  func refresh(failedHost: String?) async -> URL {
    if let existing = currentHost, let failedHost, existing != failedHost {
      return URL(string: "https://\(existing)")!
    }
    let resolved = await resolve(excluding: failedHost)
    return URL(string: "https://\(resolved)")!
  }

  private func resolve(excluding excludedHost: String?) async -> String {
    let domains = await fetchActiveDomains()
    var ordered = [String]()
    var seen = Set<String>()
    for d in domains + Self.fallbackDomains {
      let clean = d.lowercased()
      if seen.insert(clean).inserted {
        ordered.append(clean)
      }
    }

    if let firstDomain = ordered.first {
      let site = URL(string: "https://\(firstDomain)/")
      currentSiteURL = site
      defaults.set(site?.absoluteString, forKey: Self.cachedSiteKey)
    }

    for domain in ordered {
      let candidate = "api.\(domain)"
      if candidate == excludedHost { continue }
      if await answers(apiHost: candidate) {
        currentHost = candidate
        defaults.set(candidate, forKey: Self.cachedHostKey)
        return candidate
      }
    }

    currentHost = Self.canonicalHost
    defaults.set(Self.canonicalHost, forKey: Self.cachedHostKey)
    return Self.canonicalHost
  }

  private func fetchActiveDomains() async -> [String] {
    var mirrors = [String]()
    if let rentryHost = await fetchRentryHost() {
      mirrors.append(rentryHost)
    }
    for resolver in Self.resolverHosts where !mirrors.contains(resolver) {
      mirrors.append(resolver)
    }

    for mirror in mirrors {
      guard let url = URL(string: "https://\(mirror)/address.json?_=\(Int(Date().timeIntervalSince1970 * 1000))"),
            let data = await fetchData(url: url),
            let domains = Self.parseAddressJson(data),
            !domains.isEmpty
      else { continue }
      return domains
    }
    return []
  }

  private func fetchRentryHost() async -> String? {
    guard let url = URL(string: "\(Self.rentryURL.absoluteString)?_=\(Int(Date().timeIntervalSince1970 * 1000))"),
          let data = await fetchData(url: url),
          let text = String(data: data, encoding: .utf8)
    else { return nil }
    return Self.parseRentry(text)
  }

  private func fetchData(url: URL) async -> Data? {
    var request = URLRequest(url: url)
    request.cachePolicy = .reloadIgnoringLocalCacheData
    request.setValue("no-cache", forHTTPHeaderField: "Cache-Control")
    do {
      let (data, response) = try await session.data(for: request)
      guard let http = response as? HTTPURLResponse, (200..<300).contains(http.statusCode) else {
        return nil
      }
      return data
    } catch {
      return nil
    }
  }

  private func answers(apiHost: String) async -> Bool {
    guard let url = URL(string: "https://\(apiHost)/") else { return false }
    var request = URLRequest(url: url)
    request.httpMethod = "HEAD"
    request.cachePolicy = .reloadIgnoringLocalCacheData
    do {
      _ = try await session.data(for: request)
      return true
    } catch {
      return false
    }
  }

  // MARK: - Pure Parsers (testables)

  static func isValidHostname(_ host: String) -> Bool {
    let clean = host.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
    guard !clean.isEmpty, clean != "rentry.co", !clean.hasSuffix(".rentry.co") else {
      return false
    }
    let pattern = #"^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$"#
    return clean.range(of: pattern, options: .regularExpression) != nil
  }

  static func parseRentry(_ text: String) -> String? {
    if let data = text.data(using: .utf8),
       let json = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
       let mirrors = json["mirrors"] as? [Any] {
      for item in mirrors {
        if let raw = item as? String {
          let host = raw.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
          if isValidHostname(host) { return host }
        }
      }
      return nil
    }

    let scope: String
    if let articleRange = text.range(of: #"<article\b[^>]*>([\s\S]*?)</article>"#, options: [.regularExpression, .caseInsensitive]) {
      scope = String(text[articleRange])
    } else {
      scope = text
    }

    guard let regex = try? NSRegularExpression(pattern: #"href=["']https?://([^/"'\s?#]+)"#, options: .caseInsensitive) else {
      return nil
    }
    let nsRange = NSRange(scope.startIndex..<scope.endIndex, in: scope)
    for match in regex.matches(in: scope, range: nsRange) {
      guard match.numberOfRanges > 1,
            let hostRange = Range(match.range(at: 1), in: scope) else { continue }
      let host = String(scope[hostRange]).trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
      if isValidHostname(host) { return host }
    }
    return nil
  }

  static func parseAddressJson(_ data: Data) -> [String]? {
    guard let root = try? JSONSerialization.jsonObject(with: data) as? [String: Any] else {
      return nil
    }
    var urls = [String]()
    if let primary = root["primary"] as? [String: Any], let raw = primary["url"] as? String {
      urls.append(raw)
    }
    if let active = root["active"] as? [[String: Any]] {
      for entry in active {
        if let raw = entry["url"] as? String {
          urls.append(raw)
        }
      }
    }
    var domains = [String]()
    var seen = Set<String>()
    for raw in urls {
      guard let host = URL(string: raw)?.host?.lowercased() else { continue }
      let clean = host.hasPrefix("www.") ? String(host.dropFirst(4)) : host
      if !clean.isEmpty, seen.insert(clean).inserted {
        domains.append(clean)
      }
    }
    return domains.isEmpty ? nil : domains
  }
}
