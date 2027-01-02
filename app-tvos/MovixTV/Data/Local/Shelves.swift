import Foundation

/// Listes de titres du site, une clé par type (`{id, type, title, poster_path, addedAt}`).
nonisolated enum Shelf: String, CaseIterable, Sendable {
    case watchlist, watched, favorites

    /// Les favoris n'ont pas la même forme de clé pour les films et les séries : c'est celle du site.
    func key(_ type: MediaType) -> String {
        switch (self, type) {
        case (.watchlist, _): Library.watchlistKey(type)
        case (.favorites, .movie): "favorite_movie"
        case (.favorites, .tv): "favorites_tv"
        case (.watched, _): "watched_\(type.path)"
        }
    }
}

/// Liste créée par la personne (`custom_lists`).
nonisolated struct CustomList: Sendable, Identifiable, Equatable {
    /// Longueur d'un nom, la même que sur le site.
    static let nameLimit = 100

    struct Item: Sendable, Hashable {
        var id: Int
        /// `movie`, `tv` ou `collection` (saga).
        var type: String
        var title: String
        var posterPath: String?

        var key: String { "\(type):\(id)" }
    }

    /// Nombre ou texte selon l'écran du site qui l'a créée : comparé en texte.
    var id: String
    var name: String
    var items: [Item]

    func contains(id: Int, type: String) -> Bool { items.contains { $0.id == id && $0.type == type } }
}

/// Épisode déjà diffusé ; `airedOn` nil : date inconnue d'une série terminée.
nonisolated struct AiredEpisode: Sendable, Equatable {
    var season: Int
    var episode: Int
    var airedOn: String?

    var name: String { "S\(season)E\(episode)" }
}

// Mêmes règles que `watchMarks.ts` et `AddToListMenu.tsx` du site. Chaque
// fonction rend les valeurs à écrire (`nil` : clé à retirer).
nonisolated extension Library {
    static let customListsKey = "custom_lists"

    // MARK: Étagères

    static func entries(_ values: [String: String], _ shelf: Shelf, _ type: MediaType) -> [WatchlistEntry] {
        array(values[shelf.key(type)]).compactMap { element in
            guard let id = idOf(element) else { return nil }
            let entry = element as? [String: Any] ?? [:]
            return WatchlistEntry(id: id, type: type.path, title: entry["title"] as? String ?? entry["name"] as? String ?? "",
                                  poster_path: (entry["poster_path"] as? String).flatMap { $0.isEmpty ? nil : $0 },
                                  addedAt: entry["addedAt"] as? String ?? "")
        }
    }

    static func ids(_ raw: String?) -> Set<Int> { Set(array(raw).compactMap(idOf)) }

    /// Ajout en tête, ou retrait s'il y est déjà.
    static func toggle(_ values: [String: String], _ shelf: Shelf, _ item: MediaItem, now: String = now()) -> [String: String?] {
        if shelf == .watched {
            return ids(values[shelf.key(item.type)]).contains(item.id) ? unmark(values, item) : mark(values, item, now: now)
        }
        let key = shelf.key(item.type)
        var current = array(values[key])
        if current.contains(where: { idOf($0) == item.id }) {
            current.removeAll { idOf($0) == item.id }
        } else {
            current.insert(entry(id: item.id, type: item.type.path, title: item.title, poster: item.posterPath, now: now), at: 0)
        }
        return [key: text(current)]
    }

    // MARK: Déjà vu

    /// Titre vu ; rien s'il l'est déjà.
    static func mark(_ values: [String: String], _ item: MediaItem, now: String = now()) -> [String: String?] {
        let key = Shelf.watched.key(item.type)
        let current = array(values[key])
        guard !current.contains(where: { idOf($0) == item.id }) else { return [:] }
        return [key: text([entry(id: item.id, type: item.type.path, title: item.title, poster: item.posterPath ?? "", now: now)] + current)]
    }

    /// Retire un film, ou une série avec tous ses épisodes.
    static func unmark(_ values: [String: String], _ item: MediaItem) -> [String: String?] {
        let key = Shelf.watched.key(item.type)
        var changes: [String: String?] = [:]
        let current = array(values[key])
        if current.contains(where: { idOf($0) == item.id }) {
            changes[key] = text(current.filter { idOf($0) != item.id })
        }
        let episodes = watchedEpisodesKey(item.id)
        if item.type == .tv, values[episodes] != nil { changes.updateValue(nil, forKey: episodes) }
        return changes
    }

    /// Épisodes vus. Un nom déjà là, de n'importe quelle casse, n'est pas réécrit.
    static func markEpisodes(_ values: [String: String], tvId: Int, _ names: [String]) -> [String: String?] {
        let key = watchedEpisodesKey(tvId)
        let seen = watchedEpisodes(values, tvId)
        let missing = names.filter { !seen.contains($0) }
        guard !missing.isEmpty else { return [:] }
        var map = json(values[key]) as? [String: Any] ?? [:]
        for name in missing { map[name] = true }
        return [key: text(map)]
    }

    /// Épisodes plus vus : la série n'est plus vue en entier non plus.
    static func unmarkEpisodes(_ values: [String: String], tvId: Int, _ names: [String]) -> [String: String?] {
        let key = watchedEpisodesKey(tvId)
        var changes: [String: String?] = [:]
        let map = json(values[key]) as? [String: Any] ?? [:]
        let kept = map.filter { !names.contains($0.key.uppercased()) }
        if kept.count != map.count { changes[key] = text(kept) }
        let series = array(values[Shelf.watched.key(.tv)])
        if series.contains(where: { idOf($0) == tvId }) {
            changes[Shelf.watched.key(.tv)] = text(series.filter { idOf($0) != tvId })
        }
        return changes
    }

    /// Remet d'accord une série et ses épisodes : sa marque couvre les épisodes
    /// diffusés jusqu'à sa date, un épisode plus récent la retire ; sans
    /// marque, une série dont tout est vu la reçoit.
    static func settle(_ values: [String: String], _ show: MediaItem, aired: [AiredEpisode], now: String = now()) -> [String: String?] {
        guard !aired.isEmpty else { return [:] }
        let key = Shelf.watched.key(.tv)
        let list = array(values[key])
        guard let marked = list.first(where: { idOf($0) == show.id }) as? [String: Any] else {
            let complete = markEpisodes(values, tvId: show.id, aired.map(\.name)).isEmpty
            return complete ? mark(values, show, now: now) : [:]
        }
        let day = (marked["addedAt"] as? String).map { String($0.prefix(10)) }
        let covered = aired.filter { episode in
            guard let on = episode.airedOn, let day else { return true }
            return on <= day
        }
        var changes = markEpisodes(values, tvId: show.id, covered.map(\.name))
        let next = values.merging(changes.compactMapValues { $0 }) { $1 }
        if !markEpisodes(next, tvId: show.id, aired.map(\.name)).isEmpty {
            changes[key] = text(list.filter { idOf($0) != show.id })
        }
        return changes
    }

    // MARK: « À voir »

    // Un titre a un seul état à la fois. Mêmes cas que le site : `tests/fixtures/quitte-a-voir.json`.

    static func isWatched(_ values: [String: String], _ type: MediaType, _ id: Int) -> Bool {
        ids(values[Shelf.watched.key(type)]).contains(id)
    }

    /// Un film, ou une série avec ses épisodes, quitte « À voir ».
    static func leaveWatchlist(_ values: [String: String], _ type: MediaType, _ id: Int) -> [String: String?] {
        var changes: [String: String?] = [:]
        for key in type == .movie ? ["watchlist_movie"] : ["watchlist_tv", "watchlist_tv_episodes"] {
            let list = array(values[key]), kept = list.filter { idOf($0) != id }
            if kept.count != list.count { changes[key] = text(kept) }
        }
        // Sans ces clés d'épisodes, la série reviendrait dans la liste du site.
        let episodes = "watchlist_episodes_tv_\(id)"
        if type == .tv, values[episodes] != nil { changes.updateValue(nil, forKey: episodes) }
        return changes
    }

    /// Titres que le serveur dit sortis d'« À voir ».
    static func leftWatchlist(_ values: [String: String], _ titles: [TitleRef]) -> [String: String?] {
        var now = values, changes: [String: String?] = [:]
        for title in titles {
            for (key, value) in leaveWatchlist(now, title.type, title.id) {
                changes.updateValue(value, forKey: key)
                now[key] = value
            }
        }
        return changes
    }

    /// Sans compte, c'est la télé qui retire d'« À voir » les titres commencés depuis leur ajout, ou vus.
    static func settleWatchlist(_ values: [String: String]) -> [String: String?] {
        let titles = MediaType.allCases.flatMap { type in
            array(values[watchlistKey(type)]).compactMap { entry -> TitleRef? in
                guard let id = idOf(entry) else { return nil }
                let added = ((entry as? [String: Any])?["addedAt"] as? String).flatMap(ContinueHidden.date) ?? .distantPast
                return isWatched(values, type, id) || played(values, type, id).contains { $0 > added } ? TitleRef(type: type, id: id) : nil
            }
        }
        return leftWatchlist(values, titles)
    }

    /// Au moins 5 % vus sur cette télé.
    static func isStarted(_ values: [String: String], _ type: MediaType, _ id: Int) -> Bool { !played(values, type, id).isEmpty }

    /// Un titre en cours ou vu ne s'ajoute pas à « À voir » ; il peut toujours en sortir. `inProgress` : ce qu'en dit le compte.
    static func canWatchlist(_ values: [String: String], _ item: MediaItem, inProgress: Bool? = nil) -> Bool {
        isInWatchlist(values, item) || !(isWatched(values, item.type, item.id) || inProgress ?? isStarted(values, item.type, item.id))
    }

    /// Dates des lectures d'au moins 5 %.
    private static func played(_ values: [String: String], _ type: MediaType, _ id: Int) -> [Date] {
        let keys = type == .movie ? [movieProgressKey(id)] : values.keys.filter { $0.hasPrefix("progress_tv_\(id)_s") }
        return keys.compactMap { progress(values, $0) }
            .filter { $0.duration >= minDuration && $0.position / $0.duration >= 0.05 }
            .map { ContinueHidden.date($0.timestamp) ?? .distantFuture }
    }

    // MARK: Listes perso

    static func customLists(_ values: [String: String]) -> [CustomList] {
        array(values[customListsKey]).compactMap { element in
            guard let list = element as? [String: Any], let id = listId(list), let name = list["name"] as? String else { return nil }
            let items = (list["items"] as? [Any] ?? []).compactMap { raw -> CustomList.Item? in
                guard let item = raw as? [String: Any], let id = idOf(item), let type = item["type"] as? String,
                      ["movie", "tv", "collection"].contains(type) else { return nil }
                return CustomList.Item(id: id, type: type, title: item["title"] as? String ?? "",
                                       posterPath: (item["poster_path"] as? String).flatMap { $0.isEmpty ? nil : $0 })
            }
            return CustomList(id: id, name: name, items: items)
        }
    }

    /// Ajoute l'élément en tête de la liste, ou l'en retire.
    static func toggleListItem(_ values: [String: String], list id: String, _ item: CustomList.Item, now: String = now()) -> [String: String?] {
        editList(values, id) { list in
            var items = list["items"] as? [Any] ?? []
            let isItem = { (raw: Any) in idOf(raw) == item.id && (raw as? [String: Any])?["type"] as? String == item.type }
            if items.contains(where: isItem) {
                items.removeAll(where: isItem)
            } else {
                items.insert(entry(id: item.id, type: item.type, title: item.title, poster: item.posterPath ?? "", now: now), at: 0)
            }
            list["items"] = items
        }
    }

    /// Nouvelle liste en fin de `custom_lists` ; `nil` si le nom est vide.
    static func createList(_ values: [String: String], name: String, items: [CustomList.Item] = [], date: Date = Date()) -> [String: String?]? {
        let name = name.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !name.isEmpty else { return nil }
        let created = iso(date)
        let items = items.map { entry(id: $0.id, type: $0.type, title: $0.title, poster: $0.posterPath ?? "", now: created) }
        let list: [String: Any] = ["id": String(Int(date.timeIntervalSince1970 * 1000)), "name": name, "items": items, "createdAt": created]
        return [customListsKey: text(array(values[customListsKey]) + [list])]
    }

    static func renameList(_ values: [String: String], _ id: String, name: String) -> [String: String?] {
        let name = name.trimmingCharacters(in: .whitespacesAndNewlines)
        return name.isEmpty ? [:] : editList(values, id) { $0["name"] = name }
    }

    static func deleteList(_ values: [String: String], _ id: String) -> [String: String?] {
        [customListsKey: text(array(values[customListsKey]).filter { ($0 as? [String: Any]).flatMap(listId) != id })]
    }

    private static func editList(_ values: [String: String], _ id: String, _ edit: (inout [String: Any]) -> Void) -> [String: String?] {
        var lists = array(values[customListsKey])
        guard let index = lists.firstIndex(where: { ($0 as? [String: Any]).flatMap(listId) == id }),
              var list = lists[index] as? [String: Any] else { return [:] }
        edit(&list)
        lists[index] = list
        return [customListsKey: text(lists)]
    }

    private static func listId(_ list: [String: Any]) -> String? {
        list["id"] as? String ?? (list["id"] as? NSNumber)?.stringValue
    }

    // MARK: Commun

    static func array(_ raw: String?) -> [Any] { json(raw) as? [Any] ?? [] }

    static func entry(id: Int, type: String, title: String, poster: String?, now: String) -> [String: Any] {
        var entry: [String: Any] = ["id": id, "type": type, "title": title, "addedAt": now]
        entry["poster_path"] = poster
        return entry
    }
}

/// Identifiants d'une liste, relus seulement quand sa valeur change : chaque
/// carte affichée les demande.
final class ShelfIndex {
    private var cache: [String: (raw: String, ids: Set<Int>)] = [:]

    func ids(_ key: String, in store: LocalStore) -> Set<Int> {
        guard let raw = store[key] else { return [] }
        if let hit = cache[key], hit.raw == raw { return hit.ids }
        let ids = Library.ids(raw)
        cache[key] = (raw, ids)
        return ids
    }
}
