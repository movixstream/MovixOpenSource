import Foundation
import os

/// Fichier MP4 SwiftFlux rendu par le serveur. L'URL expire : jamais mise en cache.
nonisolated struct SwiftFluxFile: Sendable, Equatable {
    var url: String
    var quality: String?
    var label: String?
    var language: String?
}

/// URL des fichiers SwiftFlux pour l'appli télé : route ouverte de la Main API,
/// sans captcha ni compte (seule une limite par IP côté serveur). Repris de
/// `SwiftFluxClient.kt` d'Android TV.
nonisolated struct SwiftFluxClient: Sendable {
    static let path = "api/swiftflow/tv/mp4/resolve"

    let api: MovixApi

    /// URL du fichier `index` d'un film (`season` nil) ou d'un épisode, ou
    /// `nil` si le serveur refuse ou ne répond pas.
    func resolve(tmdbId: Int, season: Int?, episode: Int?, index: Int) async -> SwiftFluxFile? {
        var body: [String: Any] = ["kind": season == nil ? "movie" : "tv", "tmdbId": tmdbId, "index": index]
        if let season { body["season"] = season }
        if let episode { body["episode"] = episode }
        let log = Logger(subsystem: "com.movix.tvos", category: "swiftflux")
        do {
            let payload = try JSONSerialization.data(withJSONObject: body)
            let (data, code) = try await api.request("POST", Self.path, json: payload)
            let root = (try? JSONSerialization.jsonObject(with: data)) as? [String: Any]
            guard (200..<300).contains(code) else {
                log.warning("refus \(code) \(root?["error"] as? String ?? "", privacy: .public)")
                return nil
            }
            return Self.file(root)
        } catch {
            log.warning("resolve : \(String(describing: type(of: error)), privacy: .public)")
            return nil
        }
    }

    /// `{ url, quality, label, language }` ; `nil` sans URL http(s).
    static func file(_ root: [String: Any]?) -> SwiftFluxFile? {
        guard let url = root?["url"] as? String, url.hasPrefix("http") else { return nil }
        return SwiftFluxFile(url: url, quality: root?["quality"] as? String, label: root?["label"] as? String,
                             language: root?["language"] as? String)
    }
}
