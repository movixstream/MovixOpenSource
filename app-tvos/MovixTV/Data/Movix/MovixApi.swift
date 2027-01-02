import Foundation

/// Réponse d'une route de source : le corps, ou « en préparation » (202).
nonisolated struct SourceBody: Sendable, Equatable {
    let body: String
    let pending: Bool
}

/// Réponse HTTP de la Main API qui n'est ni un succès ni une absence connue (404, 502).
nonisolated enum MovixApiError: Error, Equatable {
    case http(Int)
    case badResponse
}

/// Réponse de `GET /api/check-vip`.
nonisolated struct VipCheck: Sendable, Equatable {
    var vip: Bool
    /// Date ISO, ou `nil` (clé à vie) selon la base.
    var expiresAt: String?
    var reason: String?

    init(vip: Bool, expiresAt: String? = nil, reason: String? = nil) {
        self.vip = vip
        self.expiresAt = expiresAt
        self.reason = reason
    }

    init(json data: Data) throws {
        guard let root = try? JSONSerialization.jsonObject(with: data) as? [String: Any] else { throw MovixApiError.badResponse }
        vip = (root["vip"] as? Bool) ?? false
        expiresAt = Self.text(root["expiresAt"])
        reason = root["reason"] as? String
    }

    private static func text(_ value: Any?) -> String? {
        switch value {
        case let s as String: s
        case let n as NSNumber: n.stringValue
        default: nil
        }
    }
}

/// Client de la Main API Movix pour la lecture, comme `MovixApi.kt` d'Android
/// TV. **Jamais d'en-tête `Origin` ni `Referer`** : `middleware/security.js`
/// répond alors 404 ou une fausse réponse. URLSession n'en pose aucun.
nonisolated struct MovixApi: Sendable {
    let hosts: ApiHostResolver
    private let session: URLSession

    /// Une route de sources peut chercher son catalogue pendant de longues secondes.
    static let sourceTimeout: TimeInterval = 35
    static let defaultTimeout: TimeInterval = 20

    init(session: URLSession, hosts: ApiHostResolver) {
        self.session = session
        self.hosts = hosts
    }

    /// Lève une erreur sur panne réseau ou réponse non 2xx : l'appelant garde alors l'état connu.
    func checkVip(key: String) async throws -> VipCheck {
        let (data, code) = try await request("GET", "api/check-vip", headers: ["x-access-key": key])
        guard (200..<300).contains(code) else { throw MovixApiError.http(code) }
        return try VipCheck(json: data)
    }

    /// Route de saisie du site : corrige une lettre confondue (« l » pour « I ») et rend la clé exacte, sinon `nil`.
    /// Cinq essais par quart d'heure : seulement pour une clé tapée.
    func exactVipKey(typed: String) async -> String? {
        guard let body = try? JSONSerialization.data(withJSONObject: ["code": typed]),
              let (data, code) = try? await request("POST", "api/verify-access-code", json: body), (200..<300).contains(code),
              let root = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
              let key = (root["data"] as? [String: Any])?["key"] as? String, !key.isEmpty else { return nil }
        return key
    }

    /// Réponse d'une route de source : `nil` si la source est absente (404,
    /// 502, 204), `pending` si le serveur prépare encore la réponse (202). Les
    /// autres erreurs remontent.
    ///
    /// Jamais de `?resolve=1` : les lecteurs s'extraient sur la télé. `vipKey`
    /// part en `x-access-key` sur les seules routes qui s'en servent (Bravo et
    /// KissKH : le serveur rend alors une adresse qui passe par son relais).
    func getSource(path: String, query: [String: String] = [:], vipKey: String? = nil) async throws -> SourceBody? {
        var headers: [String: String] = [:]
        if let vipKey { headers["x-access-key"] = vipKey }
        let (data, code) = try await request("GET", path, query: query, headers: headers, timeout: Self.sourceTimeout)
        switch code {
        case 404, 502, 204: return nil
        case 202: return SourceBody(body: "", pending: true)
        case 200..<300: return SourceBody(body: String(decoding: data, as: UTF8.self), pending: false)
        default: throw MovixApiError.http(code)
        }
    }

    /// Segments (intro, générique) d'un titre, ou `nil` s'il n'y en a pas.
    func segments(type: String, tmdbId: Int, durationSec: Int, season: Int?, episode: Int?) async -> String? {
        var query = ["duration": String(durationSec)]
        if let season { query["season"] = String(season) }
        if let episode { query["episode"] = String(episode) }
        guard let (data, code) = try? await request("GET", "api/segments/\(type)/\(tmdbId)", query: query),
              (200..<300).contains(code) else { return nil }
        return String(decoding: data, as: UTF8.self)
    }

    // MARK: Transport

    /// Appel de la Main API sur le domaine actuel ; rejoué une fois sur un autre
    /// domaine si celui-ci ne répond plus (DNS, connexion, TLS) ou renvoie ailleurs. Rend le corps
    /// et le code HTTP, quel qu'il soit.
    func request(
        _ method: String,
        _ path: String,
        query: [String: String] = [:],
        headers: [String: String] = [:],
        json body: Data? = nil,
        timeout: TimeInterval = MovixApi.defaultTimeout
    ) async throws -> (Data, Int) {
        let host = await hosts.current()
        do {
            return try await perform(method, path, query: query, headers: headers, body: body, timeout: timeout, host: host)
        } catch let error as URLError where AccountApi.isUnreachable(error) {
            let next = await hosts.refresh(failed: host)
            guard next != host else { throw error }
            return try await perform(method, path, query: query, headers: headers, body: body, timeout: timeout, host: next)
        }
    }

    private func perform(
        _ method: String, _ path: String, query: [String: String], headers: [String: String],
        body: Data?, timeout: TimeInterval, host: String
    ) async throws -> (Data, Int) {
        guard var components = URLComponents(string: "https://\(host)/\(path.drop { $0 == "/" })") else { throw URLError(.badURL) }
        if !query.isEmpty {
            components.queryItems = query.sorted { $0.key < $1.key }.map { URLQueryItem(name: $0.key, value: $0.value) }
        }
        guard let url = components.url else { throw URLError(.badURL) }
        var request = URLRequest(url: url, cachePolicy: .reloadIgnoringLocalCacheData, timeoutInterval: timeout)
        request.httpMethod = method
        request.setValue("application/json", forHTTPHeaderField: "Accept")
        for (name, value) in headers { request.setValue(value, forHTTPHeaderField: name) }
        if let body {
            request.httpBody = body
            request.setValue("application/json; charset=utf-8", forHTTPHeaderField: "Content-Type")
        }
        return try await SameHostRedirects.data(for: request, session: session)
    }
}
