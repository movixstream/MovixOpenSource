import Foundation

/// Analyse d'URL pour le polyfill `URL` : parties au format WHATWG
/// (`protocol` avec « : », `search` avec « ? », port vide s'il est par
/// défaut). http(s) passe par `URLComponents` ; les autres schémas (blob:,
/// data:, about:) sont rendus « opaques ». `nil` si l'URL est invalide.
/// Port de `UrlParts.kt` d'Android TV.
nonisolated enum UrlParts {
    private static let defaultPorts = ["http": 80, "https": 443]

    /// JSON des parties de `href`, résolue contre `base` si elle est relative.
    static func parse(_ href: String, base: String?) -> String? {
        let input = href.trimmingCharacters(in: .whitespacesAndNewlines)
        let scheme = schemeOf(input)
        let url: URL?
        if let scheme, scheme == "http" || scheme == "https" {
            url = URL(string: input)
        } else if let scheme {
            return opaque(scheme, String(input.dropFirst(scheme.count + 1)))
        } else if let base, let baseURL = httpURL(base.trimmingCharacters(in: .whitespacesAndNewlines)) {
            url = URL(string: input, relativeTo: baseURL)?.absoluteURL
        } else {
            url = nil
        }
        guard let url, let parts = URLComponents(url: url, resolvingAgainstBaseURL: true),
              let scheme = parts.scheme?.lowercased(), defaultPorts[scheme] != nil,
              let host = parts.percentEncodedHost, !host.isEmpty else { return nil }
        let port = parts.port.flatMap { $0 == defaultPorts[scheme] ? nil : String($0) } ?? ""
        let path = removeDotSegments(parts.percentEncodedPath)
        return json([
            "protocol": scheme + ":",
            "username": parts.percentEncodedUser ?? "",
            "password": parts.percentEncodedPassword ?? "",
            "hostname": host.lowercased(),
            "port": port,
            "pathname": path.isEmpty ? "/" : path,
            "search": parts.percentEncodedQuery.map { "?" + $0 } ?? "",
            "hash": parts.percentEncodedFragment.map { "#" + $0 } ?? "",
        ])
    }

    private static func httpURL(_ text: String) -> URL? {
        guard let scheme = schemeOf(text), scheme == "http" || scheme == "https" else { return nil }
        return URL(string: text)
    }

    /// Schéma en minuscules (`^[a-zA-Z][a-zA-Z0-9+.-]*:`), sinon `nil`.
    private static func schemeOf(_ input: String) -> String? {
        guard let colon = input.firstIndex(of: ":") else { return nil }
        let scheme = input[..<colon]
        guard let first = scheme.first, first.isASCII, first.isLetter,
              scheme.allSatisfy({ $0.isASCII && ($0.isLetter || $0.isNumber || "+.-".contains($0)) }) else { return nil }
        return scheme.lowercased()
    }

    /// `/a/./b/../c` → `/a/c`, comme le parseur d'OkHttp et des navigateurs.
    private static func removeDotSegments(_ path: String) -> String {
        guard path.contains("/.") else { return path }
        var out: [Substring] = []
        let segments = path.split(separator: "/", omittingEmptySubsequences: false)
        for (index, segment) in segments.enumerated() {
            let last = index == segments.count - 1
            switch segment {
            case ".", "%2e", "%2E":
                if last { out.append("") }
            case "..", ".%2e", "%2e.", "%2e%2e", ".%2E", "%2E.", "%2E%2E":
                if out.count > 1 { out.removeLast() }
                if last { out.append("") }
            default:
                out.append(segment)
            }
        }
        return out.joined(separator: "/")
    }

    private static func opaque(_ scheme: String, _ rest: String) -> String {
        let hashAt = rest.firstIndex(of: "#")
        let beforeHash = hashAt.map { String(rest[..<$0]) } ?? rest
        let queryAt = beforeHash.firstIndex(of: "?")
        return json([
            "protocol": scheme + ":",
            "username": "",
            "password": "",
            "hostname": "",
            "port": "",
            "pathname": queryAt.map { String(beforeHash[..<$0]) } ?? beforeHash,
            "search": queryAt.map { String(beforeHash[$0...]) } ?? "",
            "hash": hashAt.map { String(rest[$0...]) } ?? "",
            "opaque": true,
        ])
    }

    private static func json(_ object: [String: Any]) -> String {
        let data = (try? JSONSerialization.data(withJSONObject: object, options: [.sortedKeys, .withoutEscapingSlashes])) ?? Data("{}".utf8)
        return String(decoding: data, as: UTF8.self)
    }
}
