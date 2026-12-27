#if DEBUG
import Foundation

/// Développement seulement : `SIMCTL_CHILD_MOVIX_FAKE_ACCOUNT=1` remplace la
/// Main API par un faux compte à trois profils, pour voir la liaison, « Qui
/// regarde ? » et la synchro sans toucher au vrai serveur. La liaison est
/// acceptée au troisième appel de `/poll`.
nonisolated final class DebugFakeAccount: URLProtocol, @unchecked Sendable {
    static let host = "api.movix.fake"

    static var enabled: Bool { ProcessInfo.processInfo.environment["MOVIX_FAKE_ACCOUNT"] == "1" }

    /// À appeler dans la configuration de la session de l'appli.
    static func install(into config: URLSessionConfiguration) {
        guard enabled else { return }
        config.protocolClasses = [DebugFakeAccount.self] + (config.protocolClasses ?? [])
    }

    private static let lock = NSLock()
    nonisolated(unsafe) private static var polls = 0

    override class func canInit(with request: URLRequest) -> Bool {
        request.url?.host() == host
    }

    override class func canonicalRequest(for request: URLRequest) -> URLRequest { request }

    override func startLoading() {
        let url = request.url!
        let (code, body) = Self.response(method: request.httpMethod ?? "GET", path: url.path())
        client?.urlProtocol(self, didReceive: HTTPURLResponse(url: url, statusCode: code, httpVersion: nil, headerFields: ["Content-Type": "application/json"])!,
                            cacheStoragePolicy: .notAllowed)
        client?.urlProtocol(self, didLoad: Data(body.utf8))
        client?.urlProtocolDidFinishLoading(self)
    }

    override func stopLoading() {}

    private static let profiles = """
    [{"id":"p1","name":"Camille","avatar":"/avatars/pixar/pixar_avatar_1.png"},
     {"id":"p2","name":"Léa","avatar":"/avatars/mickey/mickey_avatar_1.png","ageRestriction":12},
     {"id":"p3","name":"Invité","avatar":"/avatars/pixar/pixar_avatar_2.png","ageRestriction":7}]
    """

    /// Faux JWT : seule la charge utile (avec `sessionId`) compte pour l'appli.
    private static var token: String {
        let payload = Data(#"{"sessionId":"fake-session","userId":"42"}"#.utf8).base64EncodedString()
            .replacingOccurrences(of: "+", with: "-").replacingOccurrences(of: "/", with: "_").replacingOccurrences(of: "=", with: "")
        return "eyJhbGciOiJIUzI1NiJ9.\(payload).signature"
    }

    private static func response(method: String, path: String) -> (Int, String) {
        switch path {
        case "/api/tv/link/start":
            lock.withLock { polls = 0 }
            return (200, #"{"deviceCode":"\#(String(repeating: "a", count: 43))","userCode":"K7M2Q","verificationUrl":"https://movix.fake/tv?code=K7M2Q","expiresIn":600,"interval":3}"#)
        case "/api/tv/link/poll":
            let count = lock.withLock { polls += 1; return polls }
            guard count > 2 else { return (200, #"{"status":"pending"}"#) }
            return (200, #"{"status":"approved","token":"\#(token)","userType":"oauth","userId":"42","profileId":"p1","profile":{"id":"p1","name":"Camille","avatar":"/avatars/pixar/pixar_avatar_1.png"}}"#)
        case "/api/profiles":
            return (200, #"{"success":true,"profiles":\#(profiles)}"#)
        case "/api/sync", "/api/sessions/delete":
            return (200, #"{"success":true}"#)
        default:
            if path.hasPrefix("/api/profiles/"), path.hasSuffix("/data") {
                // Ma liste au format du site : une chaîne JSON par clé.
                let watchlist = #"[{"addedAt":"2026-12-20T10:00:00.000Z","id":693134,"poster_path":"/1pdfLvkbY9ohJlCjQH2CZjjYVvJ.jpg","title":"Dune : Deuxième partie","type":"movie"},{"addedAt":"2026-12-18T21:30:00.000Z","id":872585,"poster_path":"/8Gxv8gSFCU0XGDykEGv7zR1n2ua.jpg","title":"Oppenheimer","type":"movie"}]"#
                let escaped = watchlist.replacingOccurrences(of: "\"", with: "\\\"")
                return (200, #"{"success":true,"data":{"watchlist_movie":"\#(escaped)"}}"#)
            }
            return (404, #"{"error":"not_found"}"#)
        }
    }
}
#endif
