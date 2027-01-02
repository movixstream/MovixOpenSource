import Foundation

/// Erreurs des appels à la Main API.
nonisolated enum AccountError: Error, Equatable {
    /// 401 avec un jeton : la session de la télé a été supprimée depuis le site.
    case sessionRevoked
    case http(Int)
    /// Refus au sujet du code parental : `code` de la réponse.
    case parental(String)
    case badResponse
    /// Salon complet : le serveur répond 400, comme pour une demande mal écrite.
    case partyFull
}

/// Réponse de `POST /api/tv/link/start`.
nonisolated struct LinkStart: Decodable, Sendable, Equatable {
    let deviceCode: String
    let userCode: String
    let verificationUrl: String
    let expiresIn: Int
    let interval: Int

    init(deviceCode: String, userCode: String, verificationUrl: String, expiresIn: Int = 600, interval: Int = 5) {
        self.deviceCode = deviceCode
        self.userCode = userCode
        self.verificationUrl = verificationUrl
        self.expiresIn = expiresIn
        self.interval = interval
    }

    init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        deviceCode = try c.decode(String.self, forKey: .deviceCode)
        userCode = try c.decode(String.self, forKey: .userCode)
        verificationUrl = try c.decode(String.self, forKey: .verificationUrl)
        expiresIn = (try? c.decodeIfPresent(Int.self, forKey: .expiresIn)) ?? 600
        interval = (try? c.decodeIfPresent(Int.self, forKey: .interval)) ?? 5
    }

    private enum CodingKeys: String, CodingKey {
        case deviceCode, userCode, verificationUrl, expiresIn, interval
    }
}

/// Profil du compte (`GET /api/profiles`). `ageRestriction` : `nil` ou 0 =
/// aucune, sinon 7, 12, 16 ou 18. Une valeur illisible ne fait pas échouer la
/// réponse et ne vaut jamais « aucune » : elle prend la plus stricte du site.
nonisolated struct LinkedProfile: Codable, Sendable, Hashable, Identifiable {
    let id: String
    var name: String
    var avatar: String?
    var ageRestriction: Int?

    /// Restriction d'une valeur illisible (ni nombre, ni nombre écrit).
    static let unreadableLimit = 7

    init(id: String, name: String, avatar: String? = nil, ageRestriction: Int? = nil) {
        self.id = id
        self.name = name
        self.avatar = avatar
        self.ageRestriction = ageRestriction
    }

    init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        id = try c.decode(LenientString.self, forKey: .id).value
        name = (try? c.decodeIfPresent(String.self, forKey: .name)) ?? ""
        avatar = try? c.decodeIfPresent(String.self, forKey: .avatar)
        ageRestriction = Self.decodeAge(c)
    }

    private static func decodeAge(_ c: KeyedDecodingContainer<CodingKeys>) -> Int? {
        guard c.contains(.ageRestriction), (try? c.decodeNil(forKey: .ageRestriction)) == false else { return nil }
        if let n = try? c.decode(Double.self, forKey: .ageRestriction) {
            return n.isFinite ? Int(n) : unreadableLimit
        }
        if let s = try? c.decode(String.self, forKey: .ageRestriction),
           let n = Double(s.trimmingCharacters(in: .whitespaces)), n.isFinite {
            return Int(n)
        }
        return unreadableLimit
    }

    private enum CodingKeys: String, CodingKey {
        case id, name, avatar, ageRestriction
    }
}

/// Réponse de `POST /api/tv/link/poll` : `pending`, `slow_down`, `expired` ou `approved`.
nonisolated struct LinkPoll: Decodable, Sendable {
    let status: String
    var token: String?
    var userType: String?
    var userId: String?
    var profileId: String?
    var profile: LinkedProfile?

    init(status: String, token: String? = nil, userType: String? = nil, userId: String? = nil,
         profileId: String? = nil, profile: LinkedProfile? = nil) {
        self.status = status
        self.token = token
        self.userType = userType
        self.userId = userId
        self.profileId = profileId
        self.profile = profile
    }

    init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        status = try c.decode(String.self, forKey: .status)
        token = try? c.decodeIfPresent(String.self, forKey: .token)
        userType = try? c.decodeIfPresent(String.self, forKey: .userType)
        userId = (try? c.decodeIfPresent(LenientString.self, forKey: .userId))?.value
        profileId = (try? c.decodeIfPresent(LenientString.self, forKey: .profileId))?.value
        profile = try? c.decodeIfPresent(LinkedProfile.self, forKey: .profile)
    }

    private enum CodingKeys: String, CodingKey {
        case status, token, userType, userId, profileId, profile
    }
}

/// Compte relié à la télé : jeton de session Movix et profil qui regarde.
/// Gardé dans le Trousseau (le jeton est un secret).
nonisolated struct Account: Codable, Sendable, Equatable {
    var token: String
    var userType: String
    var userId: String
    var profileId: String
    var profileName: String
    var avatar: String?
    var sessionId: String?
    /// Restriction d'âge du profil (0 = aucune, 7, 12, 16, 18) ; `nil` : pas encore connue.
    var ageRestriction: Int?

    /// `sessionId` de la charge utile du JWT (sans vérifier la signature : seul le serveur le fait).
    static func sessionId(ofToken token: String) -> String? {
        let parts = token.split(separator: ".")
        guard parts.count >= 2 else { return nil }
        var payload = String(parts[1]).replacingOccurrences(of: "-", with: "+").replacingOccurrences(of: "_", with: "/")
        while payload.count % 4 != 0 { payload += "=" }
        guard let data = Data(base64Encoded: payload),
              let object = try? JSONSerialization.jsonObject(with: data) as? [String: Any] else { return nil }
        switch object["sessionId"] {
        case let s as String: return s
        case let n as NSNumber: return n.stringValue
        default: return nil
        }
    }
}

/// Opération de `/api/sync` (`applySyncOperation` du serveur).
nonisolated struct SyncOp: Sendable, Equatable {
    enum Change: Sendable, Equatable {
        /// Valeur entière (chaîne).
        case set(String)
        case remove
        /// Élément ou delta en JSON : seul le changement part.
        case arrayAdd(String), arrayRemove(String), objPatch(String)
    }

    let key: String
    let change: Change

    init(key: String, change: Change) {
        self.key = key
        self.change = change
    }

    /// `set` d'une valeur, ou `remove` (`value` nil).
    init(key: String, value: String?) {
        self.init(key: key, change: value.map(Change.set) ?? .remove)
    }

    /// Corps JSON attendu par le serveur.
    var body: [String: Any] {
        func json(_ raw: String) -> Any {
            (try? JSONSerialization.jsonObject(with: Data(raw.utf8), options: .fragmentsAllowed)) ?? NSNull()
        }
        return switch change {
        case .set(let value): ["op": "set", "key": key, "value": value]
        case .remove: ["op": "remove", "key": key]
        case .arrayAdd(let item): ["op": "arrayAdd", "key": key, "value": json(item)]
        case .arrayRemove(let item): ["op": "arrayRemove", "key": key, "value": json(item)]
        case .objPatch(let delta): ["op": "objPatch", "key": key, "delta": json(delta)]
        }
    }
}

/// Chaîne, ou nombre rendu en chaîne (identifiants parfois numériques).
nonisolated struct LenientString: Decodable, Sendable {
    let value: String

    init(from decoder: Decoder) throws {
        let c = try decoder.singleValueContainer()
        if let s = try? c.decode(String.self) {
            value = s
        } else if let n = try? c.decode(Int.self) {
            value = String(n)
        } else {
            throw DecodingError.dataCorruptedError(in: c, debugDescription: "ni chaîne ni nombre")
        }
    }
}

/// Votes des membres sur un titre (`likesRoutes.js`).
nonisolated struct MovixVotes: Decodable, Equatable, Sendable {
    enum Vote: String, Decodable, Sendable { case like, dislike }

    var likes: Int
    var dislikes: Int
    /// Vote du compte, le même pour tous ses profils.
    var mine: Vote?

    private enum CodingKeys: String, CodingKey { case likes, dislikes, mine = "userVote" }

    /// Calcul du site (`calculateLikeDislikeRating`) : rien sous 50 votes d'un même côté, puis coupé à un chiffre, jamais arrondi vers le haut.
    var rating: Double? {
        guard max(likes, dislikes) >= 50 else { return nil }
        return Double(likes * 100 / (likes + dislikes)) / 10
    }

    /// Après OK sur un bouton : son propre vote est retiré, l'autre change de côté.
    func voting(_ vote: Vote) -> MovixVotes {
        var after = self
        if mine == .like { after.likes = max(0, likes - 1) }
        if mine == .dislike { after.dislikes = max(0, dislikes - 1) }
        after.mine = mine == vote ? nil : vote
        if after.mine == .like { after.likes += 1 }
        if after.mine == .dislike { after.dislikes += 1 }
        return after
    }
}
