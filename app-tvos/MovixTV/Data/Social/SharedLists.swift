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
    /// Date de partage, en millisecondes.
    var sharedAt = 0.0
}

nonisolated extension SharedList: Decodable {
    private enum CodingKeys: String, CodingKey { case shareCode, listName, username, avatar, items, likesCount, sharedAt }

    private struct Entry: Decodable, Sendable {
        let id: Int
        let type: String
        let title: Lenient<String>?
        let name: Lenient<String>?
        let poster_path: Lenient<String>?
    }

    // Contenu écrit par d'autres membres : seules les affiches de TMDB et les avatars de Movix sont chargés.
    private static func poster(_ path: String?) -> String? {
        path.flatMap { $0.wholeMatch(of: #/\/[A-Za-z0-9_-]+\.(jpg|jpeg|png|webp|svg)/#) == nil ? nil : $0 }
    }

    private static func avatar(_ path: String?) -> String? {
        path.flatMap { $0.contains("..") || $0.contains("\u{FFFD}") || $0.wholeMatch(of: #/\/avatars\/[^"\\<>?\#]+\.(png|jpg|jpeg|webp|gif|svg)/#.ignoresCase()) == nil ? nil : $0 }
    }

    init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        code = try c.decode(String.self, forKey: .shareCode)
        name = (try? c.decodeIfPresent(String.self, forKey: .listName)) ?? ""
        author = (try? c.decodeIfPresent(String.self, forKey: .username)) ?? ""
        avatar = Self.avatar(try? c.decodeIfPresent(String.self, forKey: .avatar))
        items = ((try? c.decodeIfPresent([Lenient<Entry>].self, forKey: .items)) ?? []).compactMap(\.value).filter { ["movie", "tv", "collection"].contains($0.type) }.map { entry in
            let title = entry.title?.value ?? ""
            return CustomList.Item(id: entry.id, type: entry.type, title: title.isEmpty ? entry.name?.value ?? "" : title, posterPath: Self.poster(entry.poster_path?.value))
        }
        likes = (try? c.decode(Int.self, forKey: .likesCount)) ?? 0
        sharedAt = (try? c.decode(Double.self, forKey: .sharedAt)) ?? 0
    }

    /// Un caractère coupé en deux, écrit par un membre, rendrait toute la réponse illisible.
    static func repaired(_ json: Data) -> Data {
        let broken = #/(?<kept>\\\\|\\u[dD][89abAB][0-9a-fA-F]{2}\\u[dD][c-fC-F][0-9a-fA-F]{2})|\\u[dD][89a-fA-F][0-9a-fA-F]{2}/#
        return Data(String(decoding: json, as: UTF8.self).replacing(broken) { $0.kept.map(String.init) ?? "\\uFFFD" }.utf8)
    }

    /// La liste publiée en dernier d'abord ; ni liste vide, ni liste en double.
    static func catalog(_ lists: [SharedList]) -> [SharedList] {
        var seen = Set<String>()
        let kept = lists.filter { !$0.items.isEmpty && seen.insert($0.code).inserted }
        return kept.enumerated().sorted { ($1.element.sharedAt, $0.offset) < ($0.element.sharedAt, $1.offset) }.map(\.element)
    }

    /// Par nom de liste, membre, code ou titre contenu.
    static func search(_ lists: [SharedList], _ query: String) -> [SharedList] {
        let wanted = key(query)
        guard !wanted.isEmpty else { return lists }
        return lists.filter { list in ([list.name, list.author, list.code] + list.items.map(\.title)).contains { key($0).contains(wanted) } }
    }

    /// Sans accents ni majuscules, rien de plus : comme sur le site.
    private static func key(_ text: String) -> String {
        text.trimmingCharacters(in: .whitespacesAndNewlines).folding(options: [.diacriticInsensitive, .caseInsensitive], locale: Locale(identifier: "en_US_POSIX"))
    }

    /// Sagas de la liste, dans leur propre rangée ; leurs films sont filtrés par âge à l'ouverture.
    var sagas: [Saga] {
        var seen = Set<Int>()
        return items.filter { $0.type == "collection" && seen.insert($0.id).inserted }.map { Saga(id: $0.id, name: $0.title, posterPath: $0.posterPath) }
    }

    /// Films et séries de la liste.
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
    /// Listes publiées par les membres.
    func sharedLists() async throws -> [SharedList] {
        struct Answer: Decodable { let lists: [Lenient<SharedList>] }
        return SharedList.catalog(try decode(Answer.self, SharedList.repaired(await send("GET", "api/shared-lists/catalog?limit=60", body: nil, token: nil))).lists
            .compactMap(\.value))
    }

    func sharedList(code: String) async throws -> SharedList {
        try decode(SharedList.self, SharedList.repaired(await send("GET", "api/shared-lists/list/\(Self.segment(code))", body: nil, token: nil)))
    }
}
