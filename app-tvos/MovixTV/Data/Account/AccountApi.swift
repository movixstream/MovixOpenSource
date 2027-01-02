import Foundation

/// Liaison de la télé au compte (code à 5 caractères), profils et
/// synchronisation, comme `AccountApi.kt` d'Android TV. Contrat serveur :
/// `API/Mainapi/routes/tvLink.js`, `routes/profiles.js` et `/api/sync`.
/// Jamais d'`Origin` ni de `Referer` vers la Main API.
nonisolated struct AccountApi: Sendable {
    let hosts: ApiHostResolver
    private let session: URLSession

    init(session: URLSession, hosts: ApiHostResolver) {
        self.session = session
        self.hosts = hosts
    }

    func start(deviceName: String, clientId: String) async throws -> LinkStart {
        let data = try await send("POST", "api/tv/link/start", body: ["deviceName": deviceName, "clientId": clientId], token: nil)
        return try decode(LinkStart.self, data)
    }

    func poll(deviceCode: String) async throws -> LinkPoll {
        let data = try await send("POST", "api/tv/link/poll", body: ["deviceCode": deviceCode], token: nil)
        return try decode(LinkPoll.self, data)
    }

    /// Profils du compte (`GET /api/profiles`, le même appel que « Qui regarde ? » du site).
    func profiles(token: String) async throws -> AccountProfiles {
        let data = try await send("GET", "api/profiles", body: nil, token: token)
        return try decode(AccountProfiles.self, data)
    }

    /// Code parental du compte : `code` à créer ou à la place de l'actuel
    /// (`PUT`), `current` à retirer (`DELETE`) ou à essayer (`POST`).
    func parental(_ method: String, token: String, current: String?, code: String?) async throws {
        var body: [String: Any] = [:]
        body["code"] = code
        body["parentalCode"] = current
        _ = try await send(method, "api/profiles/parental" + (method == "POST" ? "/check" : ""), body: body, token: token)
    }

    /// Restriction d'âge d'un profil (mode enfant) ; rend le profil tel que le serveur l'a gardé.
    func updateProfileAge(token: String, profileId: String, age: Int, parentalCode: String? = nil) async throws -> LinkedProfile {
        try await updateProfile(token: token, profileId: profileId, edit: ProfileEdit(ageRestriction: age), parentalCode: parentalCode)
    }

    /// Nouveau profil (`POST /api/profiles`) ; 400 si le nom est refusé ou s'il y a déjà cinq profils.
    func createProfile(token: String, name: String, avatar: String, age: Int, parentalCode: String? = nil) async throws -> LinkedProfile {
        var body: [String: Any] = ["name": name, "avatar": avatar, "ageRestriction": age]
        body["parentalCode"] = parentalCode
        let data = try await send("POST", "api/profiles", body: body, token: token)
        return try savedProfile(data)
    }

    /// Modifie les champs de `edit` (`PUT /api/profiles/{id}`) ; 404 si le profil n'existe plus.
    func updateProfile(token: String, profileId: String, edit: ProfileEdit, parentalCode: String? = nil) async throws -> LinkedProfile {
        guard !edit.isEmpty else { throw AccountError.http(400) }
        var body = edit.body
        body["parentalCode"] = parentalCode
        let data = try await send("PUT", "api/profiles/\(Self.segment(profileId))", body: body, token: token)
        return try savedProfile(data)
    }

    /// Retire un titre de « Reprendre » du profil (`DELETE /api/history/continue/:type/:id`).
    func hideContinue(token: String, profileId: String, type: MediaType, id: Int) async throws {
        _ = try await send("DELETE", "api/history/continue/\(type.path)/\(id)?profileId=\(Self.segment(profileId))", body: nil, token: token)
    }

    /// Rangée « Reprendre » du profil, la plus récente d'abord. Lève une erreur
    /// si elle est incomplète (`complete: false`) : la télé garde alors la sienne.
    func continueWatching(token: String, profileId: String, language: String) async throws -> [ContinueEntry] {
        let data = try await send("GET", "api/history/continue?profileId=\(Self.segment(profileId))&language=\(language)", body: nil, token: token)
        let row = try decode(ServerContinueRow.self, data)
        guard row.complete == true else { throw AccountError.badResponse }
        return (row.items ?? []).compactMap { $0.value?.entry(language: language) }
    }

    /// Titres « En cours » du profil : le serveur tient la règle.
    func inProgress(token: String, profileId: String, language: String) async throws -> [ContinueEntry] {
        // Le plus que le serveur accepte par page.
        let size = 50
        var all: [ContinueEntry] = [], page = 1
        while true {
            let data = try await send("GET", "api/history/list?profileId=\(Self.segment(profileId))&status=in_progress&page=\(page)&pageSize=\(size)&language=\(language)", body: nil, token: token)
            let found = try decode(ServerContinueRow.self, data)
            let items = found.items ?? []
            all += items.compactMap { $0.value?.entry(language: language) }
            if items.isEmpty || page * size >= found.total ?? 0 { return all }
            page += 1
        }
    }

    /// « En cours » ou non d'après le compte ; `nil` : il ne connaît pas ce titre.
    func isInProgress(token: String, profileId: String, type: MediaType, id: Int) async throws -> Bool? {
        let data = try await send("GET", "api/history/title?profileId=\(Self.segment(profileId))&type=\(type.path)&id=\(id)", body: nil, token: token)
        return try decode(TitleAnswer.self, data).title.map { $0.status == "in_progress" && $0.retired != true }
    }

    /// Recommandations du profil ; le serveur les calcule au premier appel, puis les garde.
    func recommendations(token: String, profileId: String, language: String) async throws -> Recommendations {
        let data = try await send("GET", "api/recommendations/personalized?profileId=\(Self.segment(profileId))&language=\(language)", body: nil, token: token)
        let found = try decode(Recommendations.self, data)
        guard found.success == true else { throw AccountError.badResponse }
        return found
    }

    /// Supprime le profil, son historique et ses données (`DELETE /api/profiles/{id}`).
    func deleteProfile(token: String, profileId: String, parentalCode: String? = nil) async throws {
        _ = try await send("DELETE", "api/profiles/\(Self.segment(profileId))", body: parentalCode.map { ["parentalCode": $0] }, token: token)
    }

    private func savedProfile(_ data: Data) throws -> LinkedProfile {
        guard let profile = try decode(ProfileResponse.self, data).profile, !profile.id.isEmpty else { throw AccountError.badResponse }
        return profile
    }

    /// Données du profil : clés du site → valeurs en chaîne.
    func profileData(token: String, profileId: String) async throws -> [String: String] {
        let data = try await send("GET", "api/profiles/\(Self.segment(profileId))/data", body: nil, token: token)
        guard let root = try? JSONSerialization.jsonObject(with: data) as? [String: Any] else { throw AccountError.badResponse }
        // Une réponse sans données n'est pas un profil vide : la télé effacerait sa bibliothèque.
        guard let values = root["data"] as? [String: Any] else { throw AccountError.badResponse }
        return values.compactMapValues(Self.storedString)
    }

    /// Rend les titres que le serveur a retirés d'« À voir » : commencés ou vus.
    @discardableResult
    func sync(token: String, userType: String, userId: String, profileId: String, ops: [SyncOp]) async throws -> [TitleRef] {
        guard !ops.isEmpty else { return [] }
        let data = try await send("POST", "api/sync", body: [
            "userType": userType,
            "userId": userId,
            "profileId": profileId,
            "ops": ops.map(\.body),
        ], token: token)
        // L'envoi est fait : une réponse illisible ne doit pas le refaire.
        return ((try? decode(SyncAnswer.self, data))?.leftWatchlist ?? []).compactMap { title in
            MediaType(rawValue: title.mediaType).map { TitleRef(type: $0, id: title.tmdbId) }
        }
    }

    /// Nombres de votes d'un titre, visibles sans compte ; avec lui, son vote aussi.
    func votes(token: String?, profileId: String?, type: MediaType, id: Int) async throws -> MovixVotes {
        let query = profileId.map { "?profileId=\(Self.segment($0))" } ?? ""
        return try decode(MovixVotes.self, await send("GET", "api/likes/\(type.path)/\(id)\(query)", body: nil, token: token))
    }

    /// `nil` retire le vote. Un vote par compte et par titre : le serveur répond les nombres à jour.
    func vote(_ vote: MovixVotes.Vote?, token: String, profileId: String, type: MediaType, id: Int) async throws -> MovixVotes {
        let data = try await send("POST", "api/likes", body: [
            "contentType": type.path,
            "contentId": String(id),
            "voteType": vote.map { $0.rawValue as Any } ?? NSNull(),
            "profileId": profileId,
        ], token: token)
        return try decode(MovixVotes.self, data)
    }

    /// Supprime la session de la télé côté serveur (« Se déconnecter ») ; une erreur est ignorée.
    func deleteSession(token: String, sessionId: String) async {
        _ = try? await send("POST", "api/sessions/delete", body: ["sessionId": sessionId], token: token)
    }

    // MARK: Transport

    /// `service` : autre service du site, sur son propre sous-domaine.
    func send(_ method: String, _ path: String, body: [String: Any]?, token: String?, service: String? = nil) async throws -> Data {
        let payload = try body.map { try JSONSerialization.data(withJSONObject: $0) }
        let host = await hosts.current()
        do {
            return try await perform(method, path, payload: payload, token: token, host: Self.sibling(of: host, service: service))
        } catch let error as URLError where Self.isUnreachable(error) {
            // Domaine bloqué ou disparu : un autre domaine, un seul essai de plus.
            let next = await hosts.refresh(failed: host)
            guard next != host else { throw error }
            return try await perform(method, path, payload: payload, token: token, host: Self.sibling(of: next, service: service))
        }
    }

    /// « api.exemple.org » donne « service.exemple.org ».
    static func sibling(of host: String, service: String?) -> String {
        guard let service, host.hasPrefix("api.") else { return host }
        return service + host.dropFirst("api".count)
    }

    private func perform(_ method: String, _ path: String, payload: Data?, token: String?, host: String) async throws -> Data {
        guard let url = URL(string: "https://\(host)/\(path)") else { throw URLError(.badURL) }
        var request = URLRequest(url: url, cachePolicy: .reloadIgnoringLocalCacheData)
        request.httpMethod = method
        request.setValue("application/json", forHTTPHeaderField: "Accept")
        if let payload {
            request.httpBody = payload
            request.setValue("application/json; charset=utf-8", forHTTPHeaderField: "Content-Type")
        }
        if let token { request.setValue("Bearer \(token)", forHTTPHeaderField: "Authorization") }
        let (data, code) = try await SameHostRedirects.data(for: request, session: session)
        if code == 401 && token != nil { throw AccountError.sessionRevoked }
        guard (200..<300).contains(code) else { throw Self.refusal(data, status: code) }
        return data
    }

    /// Le serveur explique ses refus au sujet du code parental.
    private static func refusal(_ data: Data, status: Int) -> AccountError {
        let root = (try? JSONSerialization.jsonObject(with: data)) as? [String: Any]
        if status == 400, root?["message"] as? String == "This WatchParty is full." { return .partyFull }
        guard let reason = root?["code"] as? String, reason.hasPrefix("PARENTAL_CODE_") else { return .http(status) }
        return .parental(reason)
    }

    func decode<T: Decodable>(_ type: T.Type, _ data: Data) throws -> T {
        do {
            return try JSONDecoder().decode(type, from: data)
        } catch {
            throw AccountError.badResponse
        }
    }

    /// Erreurs qui disent que le domaine ne répond plus (DNS, connexion, TLS) ou renvoie ailleurs.
    static func isUnreachable(_ error: URLError) -> Bool {
        switch error.code {
        case .cannotFindHost, .dnsLookupFailed, .cannotConnectToHost, .secureConnectionFailed,
             .serverCertificateUntrusted, .serverCertificateHasBadDate, .serverCertificateNotYetValid,
             .serverCertificateHasUnknownRoot, .clientCertificateRejected, .clientCertificateRequired,
             .redirectToNonExistentLocation:
            return true
        default:
            return false
        }
    }

    /// Identifiant de profil sûr dans un chemin.
    static func segment(_ raw: String) -> String {
        raw.addingPercentEncoding(withAllowedCharacters: .urlPathAllowed.subtracting(CharacterSet(charactersIn: "/"))) ?? raw
    }

    /// Le site range des chaînes ; on accepte aussi un nombre, un booléen, un objet ou un tableau.
    private static func storedString(_ value: Any) -> String? {
        switch value {
        case let s as String:
            return s
        case let n as NSNumber:
            if CFGetTypeID(n) == CFBooleanGetTypeID() { return n.boolValue ? "true" : "false" }
            return n.stringValue
        case is NSNull:
            return nil
        default:
            guard JSONSerialization.isValidJSONObject(value),
                  let data = try? JSONSerialization.data(withJSONObject: value, options: [.withoutEscapingSlashes]) else { return nil }
            return String(decoding: data, as: UTF8.self)
        }
    }
}

/// Réponse de `GET /api/profiles` ; `parentalCode` : le compte a un code parental.
nonisolated struct AccountProfiles: Decodable, Sendable {
    let profiles: [LinkedProfile]
    let parentalCode: Bool

    init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        // Un profil illisible n'empêche pas de lire les autres.
        profiles = (try? c.decodeIfPresent([Lenient<LinkedProfile>].self, forKey: .profiles))?.compactMap(\.value).filter { !$0.id.isEmpty } ?? []
        parentalCode = (try? c.decodeIfPresent(Bool.self, forKey: .parentalCode)) ?? false
    }

    private enum CodingKeys: String, CodingKey { case profiles, parentalCode }
}

private nonisolated struct ProfileResponse: Decodable {
    let profile: LinkedProfile?
}

private nonisolated struct SyncAnswer: Decodable {
    struct Title: Decodable { var mediaType: String; var tmdbId: Int }
    var leftWatchlist: [Title]?
}

private nonisolated struct TitleAnswer: Decodable {
    struct Title: Decodable { var status: String?; var retired: Bool? }
    var title: Title?
}

/// Réponse de `GET /api/history/continue` et `/list`, fiche TMDB comprise (`HistoryApi.kt`).
private nonisolated struct ServerContinueRow: Decodable {
    var items: [Lenient<Item>]?
    var complete: Bool?
    var total: Int?

    nonisolated struct Item: Decodable, Sendable {
        var mediaType: String
        var tmdbId: Int
        var season: Int?
        var episode: Int?
        var position: Double?
        var duration: Double?
        var lastWatchedAt: String?
        var title: String?
        var overview: String?
        var posterPath: String?
        var backdropPath: String?
        var year: Int?
        var rating: Double?
        var episodeName: String?
        var episodeOverview: String?
        var animeMode: Bool?
        var newSeason: Bool?

        /// `nil` : type inconnu ou titre absent de TMDB.
        func entry(language: String) -> ContinueEntry? {
            guard let type = MediaType(rawValue: mediaType), let title, !title.isEmpty else { return nil }
            let season = type == .tv ? season ?? 1 : nil
            let episode = type == .tv ? episode ?? 1 : nil
            let key = type == .tv ? Library.episodeProgressKey(tmdbId, season: season ?? 1, episode: episode ?? 1) : Library.movieProgressKey(tmdbId)
            return ContinueEntry(
                key: key, id: tmdbId, type: type, season: season, episode: episode,
                progress: Progress(position: position ?? 0, duration: duration ?? 0, timestamp: lastWatchedAt ?? ""),
                meta: WatchMeta(title: title, backdropPath: backdropPath ?? posterPath, episodeName: episodeName,
                                overview: episodeOverview.flatMap { $0.isEmpty ? nil : $0 } ?? overview,
                                rating: rating, year: year.map(String.init), language: language),
                animeMode: animeMode, posterPath: posterPath, newSeason: newSeason ?? false)
        }
    }
}
