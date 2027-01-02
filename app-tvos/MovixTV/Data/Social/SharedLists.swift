import Foundation

/// Liste perso partagée par un membre (`sharedListsRoutes.js`).
nonisolated struct SharedList: Sendable, Hashable, Identifiable {
    var id: String { code }
    let code: String
    let name: String
    let author: String
    let avatar: String?
    let items: [CustomList.Item]
    var likes = 0
}

nonisolated extension SharedList: Decodable {
    private enum CodingKeys: String, CodingKey { case shareCode, listName, username, avatar, items, likesCount }

    private struct Entry: Decodable, Sendable {
        let id: Int
        let type: String
        let title: String?
        let name: String?
        let poster_path: String?
    }

    init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        code = try c.decode(String.self, forKey: .shareCode)
        name = (try? c.decodeIfPresent(String.self, forKey: .listName)) ?? ""
        author = (try? c.decodeIfPresent(String.self, forKey: .username)) ?? ""
        avatar = try? c.decodeIfPresent(String.self, forKey: .avatar)
        items = ((try? c.decodeIfPresent([Lenient<Entry>].self, forKey: .items)) ?? []).compactMap(\.value).map {
            CustomList.Item(id: $0.id, type: $0.type, title: $0.title ?? $0.name ?? "", posterPath: $0.poster_path)
        }
        likes = (try? c.decode(Int.self, forKey: .likesCount)) ?? 0
    }

    /// Films et séries de la liste ; les sagas n'ont pas de fiche ici.
    var titles: [MediaItem] {
        var seen = Set<String>()
        return items.compactMap { item in
            guard let type = MediaType(rawValue: item.type), seen.insert(item.key).inserted else { return nil }
            return MediaItem(id: item.id, type: type, title: item.title, posterPath: item.posterPath, backdropPath: nil, overview: "", rating: nil, year: nil)
        }
    }

    /// Code dans ce que l'on colle : le code seul, ou l'adresse `…/list/<code>`.
    static func code(in text: String) -> String? {
        let text = text.trimmingCharacters(in: .whitespacesAndNewlines)
        let raw = text.contains("/") ? text.firstMatch(of: #//list/([A-Za-z0-9_-]+)/#).map { String($0.1) } : text
        guard let raw, (4...32).contains(raw.count), raw.wholeMatch(of: #/[A-Za-z0-9_-]+/#) != nil else { return nil }
        return raw
    }
}

/// Partager une liste demande la vérification anti-robot du site, absente ici : on lit seulement.
extension AccountApi {
    /// Listes publiées par les membres, les plus récentes d'abord.
    func sharedLists() async throws -> [SharedList] {
        struct Answer: Decodable { let lists: [Lenient<SharedList>] }
        return try decode(Answer.self, await send("GET", "api/shared-lists/catalog?limit=60", body: nil, token: nil)).lists
            .compactMap(\.value).filter { !$0.items.isEmpty }
    }

    func sharedList(code: String) async throws -> SharedList {
        try decode(SharedList.self, await send("GET", "api/shared-lists/list/\(Self.segment(code))", body: nil, token: nil))
    }
}
