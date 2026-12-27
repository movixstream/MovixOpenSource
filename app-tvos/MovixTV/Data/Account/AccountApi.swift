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
    func profiles(token: String) async throws -> [LinkedProfile] {
        let data = try await send("GET", "api/profiles", body: nil, token: token)
        return try decode(ProfilesResponse.self, data).profiles.filter { !$0.id.isEmpty }
    }

    /// Restriction d'âge d'un profil (mode enfant) ; rend le profil tel que le serveur l'a gardé.
    func updateProfileAge(token: String, profileId: String, age: Int) async throws -> LinkedProfile {
        try await updateProfile(token: token, profileId: profileId, edit: ProfileEdit(ageRestriction: age))
    }

    /// Nouveau profil (`POST /api/profiles`) ; 400 si le nom est refusé ou s'il y a déjà cinq profils.
    func createProfile(token: String, name: String, avatar: String, age: Int) async throws -> LinkedProfile {
        let data = try await send("POST", "api/profiles", body: ["name": name, "avatar": avatar, "ageRestriction": age], token: token)
        return try savedProfile(data)
    }

    /// Modifie les champs de `edit` (`PUT /api/profiles/{id}`) ; 404 si le profil n'existe plus.
    func updateProfile(token: String, profileId: String, edit: ProfileEdit) async throws -> LinkedProfile {
        guard !edit.isEmpty else { throw AccountError.http(400) }
        let data = try await send("PUT", "api/profiles/\(Self.segment(profileId))", body: edit.body, token: token)
        return try savedProfile(data)
    }

    /// Retire un titre de « Reprendre » du profil (`DELETE /api/history/continue/:type/:id`).
    func hideContinue(token: String, profileId: String, type: MediaType, id: Int) async throws {
        _ = try await send("DELETE", "api/history/continue/\(type.path)/\(id)?profileId=\(Self.segment(profileId))", body: nil, token: token)
    }

    /// Supprime le profil, son historique et ses données (`DELETE /api/profiles/{id}`).
    func deleteProfile(token: String, profileId: String) async throws {
        _ = try await send("DELETE", "api/profiles/\(Self.segment(profileId))", body: nil, token: token)
    }

    private func savedProfile(_ data: Data) throws -> LinkedProfile {
        guard let profile = try decode(ProfileResponse.self, data).profile, !profile.id.isEmpty else { throw AccountError.badResponse }
        return profile
    }

    /// Données du profil : clés du site → valeurs en chaîne.
    func profileData(token: String, profileId: String) async throws -> [String: String] {
        let data = try await send("GET", "api/profiles/\(Self.segment(profileId))/data", body: nil, token: token)
        guard let root = try? JSONSerialization.jsonObject(with: data) as? [String: Any] else { throw AccountError.badResponse }
        guard let values = root["data"] as? [String: Any] else { return [:] }
        return values.compactMapValues(Self.storedString)
    }

    func sync(token: String, userType: String, userId: String, profileId: String, ops: [SyncOp]) async throws {
        guard !ops.isEmpty else { return }
        let list: [[String: Any]] = ops.map { op in
            var entry: [String: Any] = ["op": op.value == nil ? "remove" : "set", "key": op.key]
            if let value = op.value { entry["value"] = value }
            return entry
        }
        _ = try await send("POST", "api/sync", body: [
            "userType": userType,
            "userId": userId,
            "profileId": profileId,
            "ops": list,
        ], token: token)
    }

    /// Supprime la session de la télé côté serveur (« Se déconnecter ») ; une erreur est ignorée.
    func deleteSession(token: String, sessionId: String) async {
        _ = try? await send("POST", "api/sessions/delete", body: ["sessionId": sessionId], token: token)
    }

    // MARK: Transport

    private func send(_ method: String, _ path: String, body: [String: Any]?, token: String?) async throws -> Data {
        let payload = try body.map { try JSONSerialization.data(withJSONObject: $0) }
        let host = await hosts.current()
        do {
            return try await perform(method, path, payload: payload, token: token, host: host)
        } catch let error as URLError where Self.isUnreachable(error) {
            // Domaine bloqué ou disparu : un autre domaine, un seul essai de plus.
            let next = await hosts.refresh(failed: host)
            guard next != host else { throw error }
            return try await perform(method, path, payload: payload, token: token, host: next)
        }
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
        let (data, response) = try await session.data(for: request)
        let code = (response as? HTTPURLResponse)?.statusCode ?? 0
        if code == 401 && token != nil { throw AccountError.sessionRevoked }
        guard (200..<300).contains(code) else { throw AccountError.http(code) }
        return data
    }

    private func decode<T: Decodable>(_ type: T.Type, _ data: Data) throws -> T {
        do {
            return try JSONDecoder().decode(type, from: data)
        } catch {
            throw AccountError.badResponse
        }
    }

    /// Erreurs qui disent que le domaine ne répond plus (DNS, connexion, TLS).
    static func isUnreachable(_ error: URLError) -> Bool {
        switch error.code {
        case .cannotFindHost, .dnsLookupFailed, .cannotConnectToHost, .secureConnectionFailed,
             .serverCertificateUntrusted, .serverCertificateHasBadDate, .serverCertificateNotYetValid,
             .serverCertificateHasUnknownRoot, .clientCertificateRejected, .clientCertificateRequired:
            return true
        default:
            return false
        }
    }

    /// Identifiant de profil sûr dans un chemin.
    private static func segment(_ raw: String) -> String {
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

nonisolated private struct ProfilesResponse: Decodable {
    let profiles: [LinkedProfile]

    init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        // Un profil illisible n'empêche pas de lire les autres.
        profiles = (try? c.decodeIfPresent([Lenient<LinkedProfile>].self, forKey: .profiles))?.compactMap(\.value) ?? []
    }

    private enum CodingKeys: String, CodingKey { case profiles }
}

private nonisolated struct ProfileResponse: Decodable {
    let profile: LinkedProfile?
}
