import Foundation

/// Sous-titres rendus par un extracteur (Uqload).
nonisolated struct ExtractedSubtitle: Sendable, Equatable {
    var url: String
    var label: String
    var lang: String
    var format: String
    var isDefault: Bool
}

/// Résultat d'une extraction. `url` : flux à lire, avec `headers` à poser sur
/// chaque requête du lecteur. `isHls` : `nil` si le type est inconnu.
nonisolated struct Extraction: Sendable, Equatable {
    var embedUrl: String
    var url: String?
    var headers: [String: String] = [:]
    var isHls: Bool?
    var subtitles: [ExtractedSubtitle] = []
    var error: String?
    var elapsed: Duration = .zero

    var ok: Bool { url != nil }
}

/// Requête émise par `GM_xmlhttpRequest`.
nonisolated struct BridgeRequest: Sendable {
    var method: String
    var url: String
    var headers: [String: String]
    var body: Data?
    var timeout: Duration
}

/// Réponse rendue au userscript. `headers` : en-têtes bruts, dans l'ordre reçu.
nonisolated struct BridgeResponse: Sendable {
    var status: Int
    var statusText: String
    var headers: [(name: String, value: String)]
    var finalUrl: String
    var body: Data

    var contentType: String? {
        headers.first { $0.name.caseInsensitiveCompare("content-type") == .orderedSame }?.value
    }
}

/// Réseau de l'extraction : URLSession dans l'appli, un faux dans les tests.
nonisolated protocol HttpBridge: Sendable {
    func execute(_ request: BridgeRequest) async throws -> BridgeResponse
}

/// Pont URLSession, comme `OkHttpBridge` d'Android : suit les redirections
/// (comme Tampermonkey), garde les en-têtes de la requête d'un saut à
/// l'autre et rend l'URL finale. Cookies en mémoire, propres à l'extraction.
nonisolated final class URLSessionBridge: HttpBridge {
    typealias DefaultHeaders = @Sendable (_ url: String, _ headers: [String: String]) -> [String: String]

    private let session: URLSession
    private let defaultHeaders: DefaultHeaders

    init(session: URLSession = URLSessionBridge.makeSession(), defaultHeaders: @escaping DefaultHeaders = { _, h in h }) {
        self.session = session
        self.defaultHeaders = defaultHeaders
    }

    /// Session éphémère : cookies et cache en mémoire, jamais partagés avec le reste de l'appli.
    static func makeSession() -> URLSession {
        let config = URLSessionConfiguration.ephemeral
        config.httpCookieAcceptPolicy = .always
        config.httpShouldSetCookies = true
        config.requestCachePolicy = .reloadIgnoringLocalCacheData
        config.timeoutIntervalForRequest = 30
        config.httpMaximumConnectionsPerHost = 6
        return URLSession(configuration: config, delegate: PublicRedirects(), delegateQueue: nil)
    }

    /// En-têtes de l'appli : identité Chrome signée et règles par hôte du lecteur.
    static let movixHeaders: DefaultHeaders = { url, headers in
        var base = headers
        if !headers.keys.contains(where: { $0.caseInsensitiveCompare("User-Agent") == .orderedSame }) {
            base["User-Agent"] = ProxyHeaders.signedUserAgent
        }
        return ProxyHeaders.apply(url, base)
    }

    func execute(_ request: BridgeRequest) async throws -> BridgeResponse {
        guard let url = URL(string: request.url), let scheme = url.scheme?.lowercased(), scheme == "http" || scheme == "https",
              !LocalNetwork.contains(url) else {
            throw URLError(.badURL)
        }
        var req = URLRequest(url: url)
        let method = request.method.uppercased()
        req.httpMethod = method
        let seconds = Double(request.timeout.components.seconds) + Double(request.timeout.components.attoseconds) / 1e18
        req.timeoutInterval = min(max(seconds, 1), 120)
        for (name, value) in defaultHeaders(request.url, request.headers) {
            req.setValue(value, forHTTPHeaderField: name)
        }
        if ["POST", "PUT", "PATCH", "DELETE"].contains(method) || request.body != nil {
            req.httpBody = request.body ?? Data()
        }
        let (data, response) = try await session.data(for: req)
        guard let http = response as? HTTPURLResponse else { throw URLError(.badServerResponse) }
        let headers = http.allHeaderFields.map { (name: String(describing: $0.key), value: String(describing: $0.value)) }
        return BridgeResponse(
            status: http.statusCode,
            statusText: Self.reason(http.statusCode),
            headers: headers,
            finalUrl: http.url?.absoluteString ?? request.url,
            body: data
        )
    }

    /// Phrase d'état HTTP comme la rend un navigateur (`HTTPURLResponse` n'en donne pas).
    static func reason(_ code: Int) -> String {
        switch code {
        case 200: "OK"
        case 201: "Created"
        case 202: "Accepted"
        case 204: "No Content"
        case 206: "Partial Content"
        case 301: "Moved Permanently"
        case 302: "Found"
        case 303: "See Other"
        case 304: "Not Modified"
        case 307: "Temporary Redirect"
        case 308: "Permanent Redirect"
        case 400: "Bad Request"
        case 401: "Unauthorized"
        case 403: "Forbidden"
        case 404: "Not Found"
        case 405: "Method Not Allowed"
        case 410: "Gone"
        case 429: "Too Many Requests"
        case 500: "Internal Server Error"
        case 502: "Bad Gateway"
        case 503: "Service Unavailable"
        case 504: "Gateway Timeout"
        default: ""
        }
    }
}
