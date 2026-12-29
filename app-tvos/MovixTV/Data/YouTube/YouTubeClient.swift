import AVFoundation
import Foundation
import os

/// Flux d'une vidéo YouTube : manifeste HLS, et User-Agent du client qui l'a
/// obtenu (à renvoyer au CDN).
nonisolated struct YouTubeStreams: Sendable, Equatable {
    let hls: URL
    let userAgent: String

    /// Élément AVPlayer : le User-Agent part sur chaque requête (manifestes, segments).
    func playerItem() -> AVPlayerItem {
        AVPlayerItem(asset: AVURLAsset(url: hls, options: [AVURLAssetHTTPUserAgentKey: userAgent]))
    }
}

/// Bandes-annonces lues dans le lecteur de l'appli, jamais dans une page web,
/// comme sur Android TV.
///
/// API interne « player » avec l'identité VISIONOS (Apple Vision Pro) et un
/// `visitorData` frais demandé à `visitor_id` (sans lui, YouTube répond
/// « confirmez que vous n'êtes pas un robot »). Elle rend un manifeste HLS
/// jusqu'en 1080p H.264, sans jeton PO ni signature à déchiffrer.
///
/// Pas de secours en fichiers MP4 séparés (client ANDROID_VR d'Android TV) :
/// le CDN refuse (403) les plages ouvertes qu'AVPlayer demande.
///
/// Les URL sont liées à l'IP : l'appel se fait depuis la télé. Si YouTube
/// change l'identité acceptée, mettre à jour `visionOS` d'après yt-dlp ou
/// NewPipeExtractor (et `YouTubeClient.kt` côté Android).
nonisolated final class YouTubeClient: Sendable {
    static let shared = YouTubeClient()

    struct Client: Sendable {
        let name: String
        let id: Int
        let version: String
        let userAgent: String
        let extra: [String: String]
    }

    /// Identité de NewPipeExtractor 0.26.5, aussi dans yt-dlp et JDownloader.
    static let visionOS = Client(
        name: "VISIONOS", id: 101, version: "1.04",
        userAgent: "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.0 Safari/605.1.15",
        extra: ["deviceMake": "Apple", "deviceModel": "RealityDevice17,1", "osName": "visionOS", "osVersion": "26.6.0.23O770"]
    )

    /// Flux gardés : les URL valent environ six heures.
    static let cacheLifetime: TimeInterval = 3600

    private struct State {
        var visitorData: String?
        var cache: [String: (streams: YouTubeStreams, at: Date)] = [:]
    }

    private let session: URLSession
    private let clients: [Client]
    private let state = OSAllocatedUnfairLock(initialState: State())
    private let log = Logger(subsystem: "com.movix.tvos", category: "youtube")

    init(session: URLSession? = nil, clients: [Client] = [YouTubeClient.visionOS]) {
        self.session = session ?? {
            let config = URLSessionConfiguration.ephemeral
            config.timeoutIntervalForRequest = 10
            return URLSession(configuration: config)
        }()
        self.clients = clients
    }

    /// Manifeste HLS de la vidéo `videoId`, ou `nil` (refusée, hors ligne).
    func streams(videoId: String) async -> YouTubeStreams? {
        if let hit = state.withLock({ $0.cache[videoId] }), Date().timeIntervalSince(hit.at) < Self.cacheLifetime {
            return hit.streams
        }
        for client in clients {
            // Un visitorData périmé donne « pas un robot » : un second essai avec un neuf.
            for attempt in 1...2 {
                if Task.isCancelled { return nil }
                var visitor = state.withLock { $0.visitorData }
                if visitor == nil {
                    let fresh = await fetchVisitorData(client)
                    state.withLock { $0.visitorData = fresh }
                    visitor = fresh
                }
                do {
                    let data = try await post("player?prettyPrint=false&id=\(videoId)", client: client, visitor: visitor,
                                              body: Self.playerBody(client: client, videoId: videoId, visitor: visitor, cpn: Self.randomCpn()))
                    if let url = Self.hlsURL(playerResponse: data) {
                        let found = YouTubeStreams(hls: url, userAgent: client.userAgent)
                        state.withLock { $0.cache[videoId] = (found, Date()) }
                        return found
                    }
                    log.info("\(client.name, privacy: .public) refusé pour \(videoId, privacy: .public) (essai \(attempt)) : \(Self.refusal(playerResponse: data) ?? "?", privacy: .public)")
                } catch {
                    if Task.isCancelled { return nil }
                    log.warning("\(client.name, privacy: .public) : \(error.localizedDescription, privacy: .public)")
                }
                state.withLock { $0.visitorData = nil }
            }
        }
        return nil
    }

    /// Vignette d'une vidéo (480×360).
    static func thumbnail(_ videoId: String) -> URL? {
        URL(string: "https://i.ytimg.com/vi/\(videoId)/hqdefault.jpg")
    }

    // MARK: Requêtes

    /// `visitorData` neuf (identifiant de visiteur anonyme), comme NewPipe avant chaque lecture.
    private func fetchVisitorData(_ client: Client) async -> String? {
        let body = try? JSONSerialization.data(withJSONObject: ["context": Self.context(client, visitor: nil)])
        guard let body, let data = try? await post("visitor_id?prettyPrint=false", client: client, visitor: nil, body: body) else {
            log.warning("visitor_id injoignable")
            return nil
        }
        return Self.visitorData(response: data)
    }

    private func post(_ path: String, client: Client, visitor: String?, body: Data) async throws -> Data {
        guard let url = URL(string: "https://youtubei.googleapis.com/youtubei/v1/" + path) else { throw URLError(.badURL) }
        var request = URLRequest(url: url)
        request.httpMethod = "POST"
        request.httpBody = body
        request.setValue("application/json", forHTTPHeaderField: "Content-Type")
        request.setValue(client.userAgent, forHTTPHeaderField: "User-Agent")
        request.setValue(String(client.id), forHTTPHeaderField: "X-YouTube-Client-Name")
        request.setValue(client.version, forHTTPHeaderField: "X-YouTube-Client-Version")
        request.setValue("2", forHTTPHeaderField: "X-Goog-Api-Format-Version")
        if let visitor { request.setValue(visitor, forHTTPHeaderField: "X-Goog-Visitor-Id") }
        let (data, response) = try await session.data(for: request)
        let code = (response as? HTTPURLResponse)?.statusCode ?? 0
        guard (200..<300).contains(code) else { throw URLError(.badServerResponse) }
        return data
    }

    // MARK: Corps et réponses (exposés pour les tests)

    static func context(_ client: Client, visitor: String?) -> [String: Any] {
        var fields: [String: Any] = ["clientName": client.name, "clientVersion": client.version, "hl": "fr", "gl": "FR"]
        if let visitor { fields["visitorData"] = visitor }
        for (key, value) in client.extra { fields[key] = value }
        return ["client": fields]
    }

    static func playerBody(client: Client, videoId: String, visitor: String?, cpn: String) -> Data {
        let body: [String: Any] = [
            "videoId": videoId,
            "context": context(client, visitor: visitor),
            "cpn": cpn,
            "contentCheckOk": true,
            "racyCheckOk": true,
        ]
        return (try? JSONSerialization.data(withJSONObject: body, options: [.sortedKeys])) ?? Data()
    }

    static func visitorData(response: Data) -> String? {
        let root = try? JSONSerialization.jsonObject(with: response) as? [String: Any]
        let value = (root?["responseContext"] as? [String: Any])?["visitorData"] as? String
        return value?.isEmpty == false ? value : nil
    }

    /// Manifeste HLS d'une réponse « player » lisible (`playabilityStatus` OK).
    static func hlsURL(playerResponse: Data) -> URL? {
        guard let root = try? JSONSerialization.jsonObject(with: playerResponse) as? [String: Any],
              (root["playabilityStatus"] as? [String: Any])?["status"] as? String == "OK",
              let link = (root["streamingData"] as? [String: Any])?["hlsManifestUrl"] as? String,
              let url = URL(string: link), url.scheme == "https"
        else { return nil }
        return url
    }

    /// Raison d'un refus, pour le journal.
    static func refusal(playerResponse: Data) -> String? {
        let root = try? JSONSerialization.jsonObject(with: playerResponse) as? [String: Any]
        let status = root?["playabilityStatus"] as? [String: Any]
        guard let code = status?["status"] as? String else { return nil }
        if let reason = status?["reason"] as? String { return "\(code) — \(reason)" }
        return code == "OK" ? "OK sans HLS" : code
    }

    static func randomCpn() -> String {
        let chars = Array("ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_")
        return String((0..<16).map { _ in chars.randomElement()! })
    }
}
