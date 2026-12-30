import Foundation

/// Avis des spectateurs d'un titre, tel que le compte le site.
nonisolated struct Votes: Decodable, Equatable, Sendable {
    enum Mine: String, Sendable { case like, dislike }

    var likes = 0
    var dislikes = 0
    var mine: Mine?

    init(likes: Int = 0, dislikes: Int = 0, mine: Mine? = nil) {
        self.likes = likes
        self.dislikes = dislikes
        self.mine = mine
    }

    private enum CodingKeys: String, CodingKey { case likes, dislikes, userVote }

    init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        likes = try c.decode(Int.self, forKey: .likes)
        dislikes = try c.decode(Int.self, forKey: .dislikes)
        mine = (try? c.decodeIfPresent(String.self, forKey: .userVote)).flatMap(Mine.init)
    }
}

/// Commentaire d'un titre, ou réponse à un commentaire : le serveur leur donne presque la même forme.
nonisolated struct TitleComment: Decodable, Identifiable, Equatable, Sendable {
    let id: Int
    let profileId: String?
    let username: String
    let avatar: String?
    let content: String
    let spoiler: Bool
    let vip: Bool
    let admin: Bool
    let edited: Bool
    let createdAt: Date
    /// Auteur du message auquel une réponse répond.
    let replyTo: String?
    var replies: Int
    var reactions: Int
    var reacted: Bool

    private enum CodingKeys: String, CodingKey {
        case id, username, avatar, content, reactions, repliesCount, userReaction
        case profileId = "profile_id", spoiler = "is_spoiler", vip = "is_vip", admin = "is_admin"
        case edited = "is_edited", createdAt = "created_at", replyTo = "reply_to_username"
    }

    init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        func flag(_ key: CodingKeys) -> Bool {
            if let n = try? c.decode(Int.self, forKey: key) { return n != 0 }
            return (try? c.decode(Bool.self, forKey: key)) ?? false
        }
        id = try c.decode(Int.self, forKey: .id)
        content = try c.decode(String.self, forKey: .content)
        profileId = (try? c.decodeIfPresent(LenientString.self, forKey: .profileId))?.value
        username = (try? c.decodeIfPresent(String.self, forKey: .username)) ?? ""
        avatar = try? c.decodeIfPresent(String.self, forKey: .avatar)
        spoiler = flag(.spoiler)
        vip = flag(.vip)
        admin = flag(.admin)
        edited = flag(.edited)
        createdAt = Date(timeIntervalSince1970: ((try? c.decode(Double.self, forKey: .createdAt)) ?? 0) / 1000)
        replyTo = try? c.decodeIfPresent(String.self, forKey: .replyTo)
        replies = (try? c.decode(Int.self, forKey: .repliesCount)) ?? 0
        reactions = (try? c.decode(Int.self, forKey: .reactions)) ?? 0
        reacted = flag(.userReaction)
    }
}

/// Page de commentaires, ou de réponses.
nonisolated struct CommentPage: Decodable, Sendable {
    let items: [TitleComment]
    let total: Int
    let hasMore: Bool

    private enum CodingKeys: String, CodingKey { case comments, replies, total, hasMore }

    init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        let key: CodingKeys = c.contains(.comments) ? .comments : .replies
        // Un commentaire illisible n'empêche pas de lire les autres.
        items = try c.decode([Optional<LenientComment>].self, forKey: key).compactMap { $0?.value }
        total = (try? c.decode(Int.self, forKey: .total)) ?? items.count
        hasMore = (try? c.decode(Bool.self, forKey: .hasMore)) ?? false
    }

    private nonisolated struct LenientComment: Decodable {
        let value: TitleComment?
        init(from decoder: Decoder) throws { value = try? TitleComment(from: decoder) }
    }
}

/// Avis et commentaires (`likesRoutes.js`, `commentsRoutes.js`), en lecture seule : voter et
/// publier demandent la vérification anti-robot du site.
extension AccountApi {
    func votes(token: String?, type: MediaType, id: Int) async throws -> Votes {
        try decode(Votes.self, await send("GET", "api/likes/\(type.path)/\(id)", body: nil, token: token))
    }

    func comments(token: String?, profileId: String?, type: MediaType, id: Int, page: Int) async throws -> CommentPage {
        let path = "api/comments/\(type.path)/\(id)?page=\(page)&limit=20" + Self.profileQuery(profileId)
        return try decode(CommentPage.self, await send("GET", path, body: nil, token: token))
    }

    func replies(token: String?, profileId: String?, comment: Int, page: Int) async throws -> CommentPage {
        let path = "api/comments/\(comment)/replies?page=\(page)&limit=20" + Self.profileQuery(profileId)
        return try decode(CommentPage.self, await send("GET", path, body: nil, token: token))
    }

    private static func profileQuery(_ profileId: String?) -> String {
        profileId.map { "&profileId=\(segment($0))" } ?? ""
    }
}
