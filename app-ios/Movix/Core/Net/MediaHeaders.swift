import Foundation

/// Règles d'en-têtes de lecture par hôte (port de `app-tv/.../MediaHeaders.kt`).
enum MediaHeaders {
  static let signedUserAgent =
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/142.0.0.0 Safari/537.36"
  static let secChUa = "\"Chromium\";v=\"142\", \"Not=A?Brand\";v=\"24\", \"Google Chrome\";v=\"142\""
  static let secChUaMobile = "?0"
  static let secChUaPlatform = "\"Windows\""
  static let acceptLanguage = "fr-FR,fr;q=0.9,en-US;q=0.8,en;q=0.7"
  static let extractionUserAgent = "Mozilla/5.0 Chrome/143.0.0.0"

  private static let providerOrigins: [([String], String)] = [
    ([
      "lulustream.com", "luluvdo.com", "luluvdoo.com", "luluvid.com", "lulu.st",
      "streamhihi.com", "cdn1.site", "d00ds.site", "732eg54de642sa.sbs", ".tnmr.org",
    ], "https://lulustream.com"),
    (["veev.to", "veev.pro", "poophq.com", "doods.to", ".veevcdn.co"], "https://veev.to"),
    (["vidara.to", "vidara.so", ".s1q2105.com", ".97bf1.com"], "https://vidara.to"),
  ]

  static func hostnameOf(_ rawURL: String) -> String? {
    let trimmed = rawURL.trimmingCharacters(in: .whitespacesAndNewlines)
    guard let components = URLComponents(string: trimmed),
          let host = components.host?.lowercased(),
          !host.isEmpty else {
      return nil
    }
    return host.hasSuffix(".") ? String(host.dropLast()) : host
  }

  private static func matchesHost(_ host: String, suffix: String) -> Bool {
    if suffix.hasPrefix(".") {
      return host.hasSuffix(suffix)
    }
    return host == suffix || host.hasSuffix(".\(suffix)")
  }

  private static func providerOrigin(for host: String) -> String? {
    for (hosts, origin) in providerOrigins where hosts.contains(where: { matchesHost(host, suffix: $0) }) {
      return origin
    }
    return nil
  }

  static func apply(url: String, input: [String: String]) -> [String: String] {
    var headers = input
    guard let host = hostnameOf(url) else { return headers }

    let isFsvid = host == "fsvid.lol" || host.hasSuffix(".fsvid.lol")
    let isVidzy = host == "vidzy.org" || host.hasSuffix(".vidzy.org")
      || host == "vidzy.cc" || host.hasSuffix(".vidzy.cc")
    let originMatch = providerOrigin(for: host)

    guard isFsvid || isVidzy || originMatch != nil else { return headers }

    if isFsvid {
      let origin = host == "fsvid.lol" ? "https://fs13.lol" : "https://fsvid.lol"
      setCanonical(&headers, name: "Origin", value: origin)
      setCanonical(&headers, name: "Referer", value: "\(origin)/")
    } else if isVidzy {
      if getIgnoreCase(headers, name: "Referer") == nil {
        setCanonical(&headers, name: "Referer", value: "https://vidzy.org/")
      }
    } else if let originMatch {
      setCanonical(&headers, name: "Origin", value: originMatch)
      setCanonical(&headers, name: "Referer", value: "\(originMatch)/")
    }

    if originMatch != nil {
      setCanonical(&headers, name: "User-Agent", value: extractionUserAgent)
      setCanonical(&headers, name: "Accept-Language", value: acceptLanguage)
    } else {
      setCanonical(&headers, name: "Accept-Language", value: acceptLanguage)
      setCanonical(&headers, name: "Sec-Ch-Ua", value: secChUa)
      setCanonical(&headers, name: "Sec-Ch-Ua-Mobile", value: secChUaMobile)
      setCanonical(&headers, name: "Sec-Ch-Ua-Platform", value: secChUaPlatform)
      setCanonical(&headers, name: "User-Agent", value: signedUserAgent)
    }

    return headers
  }

  private static func getIgnoreCase(_ headers: [String: String], name: String) -> String? {
    let lower = name.lowercased()
    return headers.first(where: { $0.key.lowercased() == lower })?.value
  }

  private static func setCanonical(_ headers: inout [String: String], name: String, value: String) {
    let lower = name.lowercased()
    for key in Array(headers.keys) where key.lowercased() == lower {
      headers.removeValue(forKey: key)
    }
    headers[name] = value
  }
}
