import Foundation
import os

/// Flux HLS MiamMiam (VoltaFlux) rendu par le serveur. L'URL doit être ouverte
/// par le lecteur dans la minute, se verrouille sur son réseau et ne vaut que
/// pour cet épisode : jamais mise en cache, jamais ouverte par un autre client.
nonisolated struct VoltaFluxStream: Sendable, Equatable {
    var url: String
    var quality: String?
    var label: String?
    var expiresAt: Date?
}

/// URL des flux MiamMiam pour l'appli télé : route ouverte de la Main API,
/// sans captcha ni compte (seule une limite par IP côté serveur). Repris de
/// `VoltaFluxClient.kt` d'Android TV.
nonisolated struct VoltaFluxClient: Sendable {
    static let path = "api/voltaflux/tv/resolve"

    let api: MovixApi

    /// URL neuve du flux d'un film (`season` nil) ou d'un épisode, pour la télé
    /// `deviceId` (`AccountManager.clientId()`), ou `nil` si le serveur refuse
    /// ou ne répond pas.
    func resolve(tmdbId: Int, season: Int?, episode: Int?, deviceId: String) async -> VoltaFluxStream? {
        var body: [String: Any] = ["kind": season == nil ? "movie" : "tv", "tmdbId": tmdbId, "deviceId": Self.cleanDeviceId(deviceId)]
        if let season {
            body["season"] = season
            if let episode { body["episode"] = episode }
        }
        let log = Logger(subsystem: "com.movix.tvos", category: "voltaflux")
        do {
            let payload = try JSONSerialization.data(withJSONObject: body)
            let (data, code) = try await api.request("POST", Self.path, json: payload)
            let root = (try? JSONSerialization.jsonObject(with: data)) as? [String: Any]
            guard (200..<300).contains(code) else {
                // 429 : `reessayer` donne l'attente en secondes.
                log.warning("refus \(code) \(root?["error"] as? String ?? "", privacy: .public)")
                return nil
            }
            return Self.stream(root)
        } catch {
            log.warning("resolve : \(String(describing: type(of: error)), privacy: .public)")
            return nil
        }
    }

    /// `{ url, quality, label, expire_le }` ; `nil` sans URL http(s).
    static func stream(_ root: [String: Any]?) -> VoltaFluxStream? {
        guard let url = root?["url"] as? String, url.hasPrefix("http") else { return nil }
        let expires = (root?["expire_le"] as? NSNumber).map { Date(timeIntervalSince1970: $0.doubleValue / 1000) }
        return VoltaFluxStream(url: url, quality: root?["quality"] as? String, label: root?["label"] as? String, expiresAt: expires)
    }

    /// Le serveur n'accepte que `A-Za-z0-9_.:-`, 64 caractères au plus.
    static func cleanDeviceId(_ raw: String) -> String {
        String(raw.filter { $0.isASCII && ($0.isLetter || $0.isNumber || "_.:-".contains($0)) }.prefix(64))
    }
}
