#if DEBUG
import Foundation

/// Développement seulement : `SIMCTL_CHILD_MOVIX_FAKE_ACCOUNT=1` remplace la
/// Main API par un faux compte à trois profils, pour voir la liaison, « Qui
/// regarde ? », la gestion des profils et la synchro sans toucher au vrai
/// serveur. La liaison est acceptée au troisième appel de `/poll`. Les profils
/// créés, modifiés ou supprimés le restent jusqu'à la fin du lancement ; un nom
/// « refus » est refusé (400), pour voir l'erreur.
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
        request.url?.host()?.hasSuffix(".movix.fake") == true
    }

    override class func canonicalRequest(for request: URLRequest) -> URLRequest { request }

    override func startLoading() {
        let url = request.url!
        let (code, body) = Self.response(method: request.httpMethod ?? "GET", path: url.path(), body: Self.body(of: request))
        client?.urlProtocol(self, didReceive: HTTPURLResponse(url: url, statusCode: code, httpVersion: nil, headerFields: ["Content-Type": "application/json"])!,
                            cacheStoragePolicy: .notAllowed)
        client?.urlProtocol(self, didLoad: Data(body.utf8))
        client?.urlProtocolDidFinishLoading(self)
    }

    override func stopLoading() {}

    /// Profils du faux compte, modifiables.
    nonisolated(unsafe) private static var profiles: [[String: Any]] = [
        ["id": "p1", "name": "Camille", "avatar": "/avatars/pixar/pixar_avatar_1.png"],
        ["id": "p2", "name": "Léa", "avatar": "/avatars/mickey/mickey_avatar_1.png", "ageRestriction": 12],
        ["id": "p3", "name": "Invité", "avatar": "/avatars/pixar/pixar_avatar_2.png", "ageRestriction": 7],
    ]
    nonisolated(unsafe) private static var created = 0
    /// Code parental du compte (`utils/parentalCode.js`).
    nonisolated(unsafe) private static var parentalCode: String?

    private static func json(_ value: Any) -> String {
        String(decoding: (try? JSONSerialization.data(withJSONObject: value)) ?? Data("{}".utf8), as: UTF8.self)
    }

    /// URLSession remet souvent le corps en flux au protocole.
    private static func body(of request: URLRequest) -> [String: Any] {
        var data = request.httpBody ?? Data()
        if data.isEmpty, let stream = request.httpBodyStream {
            stream.open()
            defer { stream.close() }
            var buffer = [UInt8](repeating: 0, count: 4096)
            while stream.hasBytesAvailable {
                let read = stream.read(&buffer, maxLength: buffer.count)
                guard read > 0 else { break }
                data.append(buffer, count: read)
            }
        }
        return (try? JSONSerialization.jsonObject(with: data)) as? [String: Any] ?? [:]
    }

    /// Création, modification et suppression, aux règles du serveur
    /// (`routes/profiles.js`) : nom de 1 à 32 caractères, avatar `/avatars/…`,
    /// cinq profils au plus, âges 0, 7, 12, 16 et 18.
    private static func profileRoute(method: String, id: String?, body: [String: Any]) -> (Int, String) {
        lock.withLock {
            func age(_ raw: Any?) -> Int {
                let value = (raw as? NSNumber)?.intValue ?? 0
                return [0, 7, 12, 16, 18].contains(value) ? value : 0
            }
            func validName(_ raw: Any?) -> String? {
                guard let name = (raw as? String)?.trimmingCharacters(in: .whitespaces),
                      (1...32).contains(name.utf16.count), name != "refus" else { return nil }
                return name
            }
            /// Refus du serveur si le compte a un code et que ce n'est pas celui donné.
            func refusal() -> (Int, String)? {
                guard let code = parentalCode, body["parentalCode"] as? String != code else { return nil }
                return (403, #"{"success":false,"code":"\#(body["parentalCode"] == nil ? "PARENTAL_CODE_REQUIRED" : "PARENTAL_CODE_WRONG")"}"#)
            }
            func loosens(_ id: String) -> Bool {
                guard body.keys.contains("ageRestriction") else { return false }
                return ParentalRules.loosens(from: age(profiles.first { $0["id"] as? String == id }?["ageRestriction"]), to: age(body["ageRestriction"]))
            }
            let guarded = switch (method, id) {
            case ("GET", _): false
            case ("PUT", let id?) where id != "parental": loosens(id)
            default: true
            }
            if guarded, let refusal = refusal() { return refusal }
            switch (method, id) {
            case ("PUT", "parental"?):
                parentalCode = body["code"] as? String
                return (200, #"{"success":true}"#)
            case ("DELETE", "parental"?):
                parentalCode = nil
                return (200, #"{"success":true}"#)
            case ("POST", "parental/check"?):
                return (200, #"{"success":true}"#)
            case ("GET", nil):
                return (200, json(["success": true, "profiles": profiles, "parentalCode": parentalCode != nil]))
            case ("POST", nil):
                guard let name = validName(body["name"]), let avatar = body["avatar"] as? String, avatar.hasPrefix("/avatars/") else {
                    return (400, #"{"error":"Invalid profile"}"#)
                }
                guard profiles.count < 5 else { return (400, #"{"error":"Maximum 5 profiles allowed"}"#) }
                created += 1
                let profile: [String: Any] = ["id": "new\(created)", "name": name, "avatar": avatar, "ageRestriction": age(body["ageRestriction"])]
                profiles.append(profile)
                return (200, json(["success": true, "profile": profile]))
            case ("PUT", let id?):
                guard let index = profiles.firstIndex(where: { $0["id"] as? String == id }) else { return (404, #"{"error":"Profile not found"}"#) }
                if body["name"] != nil {
                    guard let name = validName(body["name"]) else { return (400, #"{"error":"Invalid name"}"#) }
                    profiles[index]["name"] = name
                }
                if let avatar = body["avatar"] as? String {
                    guard avatar.hasPrefix("/avatars/") else { return (400, #"{"error":"Invalid avatar URL"}"#) }
                    profiles[index]["avatar"] = avatar
                }
                if body.keys.contains("ageRestriction") { profiles[index]["ageRestriction"] = age(body["ageRestriction"]) }
                return (200, json(["success": true, "profile": profiles[index]]))
            case ("DELETE", let id?):
                guard profiles.contains(where: { $0["id"] as? String == id }) else { return (404, #"{"error":"Profile not found"}"#) }
                profiles.removeAll { $0["id"] as? String == id }
                return (200, #"{"success":true,"newDefaultProfile":null}"#)
            default:
                return (404, #"{"error":"not_found"}"#)
            }
        }
    }

    /// Demandes de titres : une seule.
    private static var requests: [[String: Any]] { [
        ["id": 1, "tmdb_id": 693134, "media_type": "movie", "status": "added", "vote_count": 8221, "has_voted": true,
         "notes": [["id": 1, "note": "Disponible en VF et en VOSTFR."]],
         "statusHistory": [["status": "pending", "changed_at": "2026-02-24T22:10:31.000Z"], ["status": "searching", "changed_at": "2026-03-11T18:29:29.000Z"],
                           ["status": "added", "reason": "Dispo !", "changed_at": "2026-03-11T18:42:00.000Z"]]],
    ] }

    /// Faux JWT : seule la charge utile (avec `sessionId`) compte pour l'appli.
    private static var token: String {
        let payload = Data(#"{"sessionId":"fake-session","userId":"42"}"#.utf8).base64EncodedString()
            .replacingOccurrences(of: "+", with: "-").replacingOccurrences(of: "/", with: "_").replacingOccurrences(of: "=", with: "")
        return "eyJhbGciOiJIUzI1NiJ9.\(payload).signature"
    }

    private static func response(method: String, path: String, body: [String: Any]) -> (Int, String) {
        switch path {
        case "/api/tv/link/start":
            lock.withLock { polls = 0 }
            return (200, #"{"deviceCode":"\#(String(repeating: "a", count: 43))","userCode":"K7M2Q","verificationUrl":"https://movix.fake/tv?code=K7M2Q","expiresIn":600,"interval":3}"#)
        case "/api/tv/link/poll":
            let count = lock.withLock { polls += 1; return polls }
            guard count > 2 else { return (200, #"{"status":"pending"}"#) }
            return (200, #"{"status":"approved","token":"\#(token)","userType":"oauth","userId":"42","profileId":"p1","profile":{"id":"p1","name":"Camille","avatar":"/avatars/pixar/pixar_avatar_1.png"}}"#)
        case "/api/shared-lists/catalog":
            let films = [(693134, "Dune : Deuxième partie", "/1pdfLvkbY9ohJlCjQH2CZjjYVvJ.jpg"), (872585, "Oppenheimer", "/8Gxv8gSFCU0XGDykEGv7zR1n2ua.jpg")]
            let items = films.map { ["id": $0.0, "type": "movie", "title": $0.1, "poster_path": $0.2] as [String: Any] }
            return (200, json(["lists": [("AAAA1111", "Soirée ciné", "Léa"), ("BBBB2222", "À rattraper", "Camille")].map {
                ["shareCode": $0.0, "listName": $0.1, "username": $0.2, "likesCount": 3, "items": items] as [String: Any]
            }]))
        case let path where path.hasPrefix("/api/wrapped/generate/"):
            let year = Int(path.split(separator: "/").last ?? "") ?? 0
            guard year > 2024 else { return (200, #"{"success":true,"wrapped":null,"progress":{"completionPercent":35}}"#) }
            let titles = [(94997, "House of the Dragon", "tv", 1260), (693134, "Dune : Deuxième partie", "movie", 498), (209867, "Frieren", "anime", 420), (872585, "Oppenheimer", "movie", 181)]
            let months = [310, 120, 640, 90, 0, 220, 410, 530, 180, 260, 720, 940]
            return (200, json(["success": true, "wrapped": [
                "year": year, "stats": ["totalMinutes": months.reduce(0, +), "uniqueTitles": 64, "totalActiveDays": 121, "longestStreak": 9, "percentile": 82],
                "persona": ["title": "Le Voyageur", "emoji": "🚀", "subtitle": "Tu vis mieux dans d'autres mondes"],
                "topContent": titles.map { ["tmdbId": $0.0, "title": $0.1, "type": $0.2, "minutes": $0.3] },
                "topGenres": [["name": "Science-Fiction", "percent": 41], ["name": "Drame", "percent": 27], ["name": "Animation", "percent": 12]],
                "monthlyGraph": months.enumerated().map { ["month": $0.offset + 1, "minutes": $0.element] },
            ] as [String: Any]]))
        case let path where path.hasPrefix("/api/likes/"):
            return (200, #"{"likes":103,"dislikes":3,"userVote":null}"#)
        case let path where path.hasPrefix("/api/comments/"):
            let message: [String: Any] = ["id": 7, "username": "Léa", "content": "La fin m'a scotché.", "created_at": 1_771_615_839_615, "reactions": 8]
            guard path.hasSuffix("/replies") else { return (200, json(["comments": [message.merging(["repliesCount": 1]) { $1 }], "total": 1, "hasMore": false])) }
            return (200, json(["replies": [message.merging(["id": 8, "username": "Camille", "content": "Pareil !"]) { $1 }], "total": 1, "hasMore": false]))
        case "/api/wishboard", "/api/wishboard/user/requests", "/api/wishboard/user/votes":
            return (200, json(["requests": requests, "has_more": false]))
        case "/api/profiles":
            return profileRoute(method: method, id: nil, body: body)
        case "/api/watchparty/public":
            return (200, json(["success": true, "rooms": [
                ["id": "r1", "code": "AB2CD3", "title": "Dune : Deuxième partie", "participantCount": 3, "maxParticipants": 10],
                ["id": "r2", "code": "EF4GH5", "title": "Frieren", "participantCount": 2, "maxParticipants": 2, "seasonNumber": 1, "episodeNumber": 4],
            ]]))
        case "/api/sync", "/api/sessions/delete":
            return (200, #"{"success":true}"#)
        default:
            if path.hasPrefix("/api/profiles/"), path.hasSuffix("/data") {
                // Ma liste au format du site : une chaîne JSON par clé.
                let watchlist = #"[{"addedAt":"2026-12-20T10:00:00.000Z","id":693134,"poster_path":"/1pdfLvkbY9ohJlCjQH2CZjjYVvJ.jpg","title":"Dune : Deuxième partie","type":"movie"},{"addedAt":"2026-12-18T21:30:00.000Z","id":872585,"poster_path":"/8Gxv8gSFCU0XGDykEGv7zR1n2ua.jpg","title":"Oppenheimer","type":"movie"}]"#
                let escaped = watchlist.replacingOccurrences(of: "\"", with: "\\\"")
                return (200, #"{"success":true,"data":{"watchlist_movie":"\#(escaped)"}}"#)
            }
            if path.hasPrefix("/api/profiles/") {
                let id = String(path.dropFirst("/api/profiles/".count))
                if !id.isEmpty, !id.contains("/") || id == "parental/check" { return profileRoute(method: method, id: id.removingPercentEncoding ?? id, body: body) }
            }
            return (404, #"{"error":"not_found"}"#)
        }
    }
}
#endif
