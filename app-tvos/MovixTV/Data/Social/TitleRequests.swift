import Foundation

/// Demande d'ajout d'un titre au catalogue (« Greenlight » du site, `wishboardRoutes.js`).
nonisolated struct TitleRequest: Sendable, Hashable, Identifiable {
    enum Status: String, Sendable, CaseIterable {
        case pending, searching, added, rejected
        case notFound = "not_found", tooRecent = "not_found_recent"
    }

    struct Step: Sendable, Hashable {
        let status: Status
        let reason: String?
        let date: Date?
    }

    let id: Int
    let tmdbId: Int
    let type: MediaType
    /// Saison demandée ; `nil` : le film, ou toute la série.
    let season: Int?
    let status: Status
    var votes: Int
    var voted: Bool
    /// Notes publiques de l'équipe.
    let notes: [String]
    let history: [Step]
}

nonisolated extension TitleRequest: Decodable {
    private enum CodingKeys: String, CodingKey {
        case id, status, notes, statusHistory
        case tmdbId = "tmdb_id", type = "media_type", season = "season_number", votes = "vote_count", voted = "has_voted"
    }

    private struct Note: Decodable, Sendable { let note: String }

    init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        id = try c.decode(Int.self, forKey: .id)
        tmdbId = try c.decode(Int.self, forKey: .tmdbId)
        guard let type = MediaType(rawValue: try c.decode(String.self, forKey: .type)) else {
            throw DecodingError.dataCorruptedError(forKey: .type, in: c, debugDescription: "type inconnu")
        }
        self.type = type
        // 0 : « toutes les saisons » côté site.
        season = ((try? c.decodeIfPresent(Int.self, forKey: .season)) ?? nil).flatMap { $0 > 0 ? $0 : nil }
        status = (try? c.decode(String.self, forKey: .status)).flatMap(Status.init) ?? .pending
        votes = (try? c.decode(Int.self, forKey: .votes)) ?? 0
        voted = (try? c.decode(Bool.self, forKey: .voted)) ?? false
        notes = ((try? c.decodeIfPresent([Lenient<Note>].self, forKey: .notes)) ?? [])?.compactMap(\.value?.note).filter { !$0.isEmpty } ?? []
        history = ((try? c.decodeIfPresent([Lenient<Step>].self, forKey: .statusHistory)) ?? [])?.compactMap(\.value) ?? []
    }
}

nonisolated extension TitleRequest.Step: Decodable {
    private enum CodingKeys: String, CodingKey { case status, reason, date = "changed_at" }

    init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        guard let status = TitleRequest.Status(rawValue: try c.decode(String.self, forKey: .status)) else {
            throw DecodingError.dataCorruptedError(forKey: .status, in: c, debugDescription: "état inconnu")
        }
        self.status = status
        reason = (try? c.decodeIfPresent(String.self, forKey: .reason)).flatMap { $0?.isEmpty == false ? $0 : nil }
        date = (try? c.decode(String.self, forKey: .date)).flatMap { try? Date.ISO8601FormatStyle(includingFractionalSeconds: true).parse($0) }
    }
}

nonisolated struct RequestPage: Decodable, Sendable {
    let items: [TitleRequest]
    let hasMore: Bool

    private enum CodingKeys: String, CodingKey { case requests, hasMore = "has_more" }

    init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        items = try c.decode([Lenient<TitleRequest>].self, forKey: .requests).compactMap(\.value)
        hasMore = (try? c.decode(Bool.self, forKey: .hasMore)) ?? false
    }
}

nonisolated struct RequestFilter: Hashable, Sendable {
    enum Sort: String, CaseIterable, Sendable { case votes = "votes_desc", recent = "date_desc" }

    var search = ""
    var type: MediaType?
    var status: TitleRequest.Status?
    var sort = Sort.votes
}

/// Voter demande la vérification anti-robot du site, absente ici.
extension AccountApi {
    enum OwnRequests: String, Sendable { case made = "requests", voted = "votes" }

    func requests(_ filter: RequestFilter, profileId: String?, page: Int) async throws -> RequestPage {
        var url = URLComponents()
        url.queryItems = [("page", "\(page)"), ("limit", "30"), ("sort", filter.sort.rawValue), ("search", filter.search),
                          ("media_type", filter.type?.rawValue ?? ""), ("status", filter.status?.rawValue ?? ""), ("profileId", profileId ?? "")]
            .filter { !$0.1.isEmpty }.map { URLQueryItem(name: $0.0, value: $0.1) }
        // « + » veut dire espace pour le serveur.
        let query = (url.percentEncodedQuery ?? "").replacingOccurrences(of: "+", with: "%2B")
        return try decode(RequestPage.self, await send("GET", "api/wishboard?" + query, body: nil, token: nil))
    }

    func ownRequests(_ kind: OwnRequests, token: String, profileId: String) async throws -> [TitleRequest] {
        let path = "api/wishboard/user/\(kind.rawValue)?profileId=\(Self.segment(profileId))"
        return try decode(RequestPage.self, await send("GET", path, body: nil, token: token)).items
    }
}
