import Foundation

// Favoris, déjà vu et listes perso, aux formats du site.
extension AppModel {
    func isIn(_ shelf: Shelf, _ item: MediaItem) -> Bool {
        shelfIndex.ids(shelf.key(item.type), in: store).contains(item.id)
    }

    func toggle(_ shelf: Shelf, _ item: MediaItem) {
        store.setAll(Library.toggle(store.values, shelf, item))
        // Série cochée : tous ses épisodes diffusés le sont aussi.
        if shelf == .watched, item.type == .tv, isIn(.watched, item) { settle(item) }
    }

    /// Titres d'une étagère, le dernier ajouté d'abord.
    func entries(_ shelf: Shelf) -> [WatchlistEntry] {
        (Library.entries(store.values, shelf, .movie) + Library.entries(store.values, shelf, .tv))
            .sorted { $0.addedAt > $1.addedAt }
    }

    // MARK: Épisodes vus

    func setWatched(_ watched: Bool, show: MediaItem, season: Int, episodes: [Int]) {
        let names = episodes.map { "S\(season)E\($0)" }
        store.setAll(watched ? Library.markEpisodes(store.values, tvId: show.id, names)
                             : Library.unmarkEpisodes(store.values, tvId: show.id, names))
        if watched { settle(show) }
    }

    /// Série et épisodes remis d'accord dès que TMDB a donné les épisodes diffusés.
    func settle(_ show: MediaItem) {
        guard show.type == .tv else { return }
        Task {
            guard let aired = try? await catalog.airedEpisodes(tvId: show.id) else { return }
            store.setAll(Library.settle(store.values, show, aired: aired))
        }
    }

    // MARK: Listes perso

    var customLists: [CustomList] { Library.customLists(store.values) }

    func toggle(_ item: CustomList.Item, inList id: String) {
        store.setAll(Library.toggleListItem(store.values, list: id, item))
    }

    func createList(_ name: String, with items: [CustomList.Item] = []) {
        if let changes = Library.createList(store.values, name: name, items: items) { store.setAll(changes) }
    }

    func renameList(_ id: String, _ name: String) { store.setAll(Library.renameList(store.values, id, name: name)) }

    func deleteList(_ id: String) { store.setAll(Library.deleteList(store.values, id)) }
}

extension MediaItem {
    var listItem: CustomList.Item { CustomList.Item(id: id, type: type.path, title: title, posterPath: posterPath) }
}
