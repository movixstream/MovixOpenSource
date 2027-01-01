import Foundation

// Favoris, déjà vu et listes perso, aux formats du site.
extension AppModel {
    func isIn(_ shelf: Shelf, _ item: MediaItem) -> Bool {
        shelfIndex.ids(shelf.key(item.type), in: store).contains(item.id)
    }

    func toggle(_ shelf: Shelf, _ item: MediaItem) {
        guard shelf == .watched, item.type == .tv, !isIn(.watched, item) else {
            return store.setAll(Library.toggle(store.values, shelf, item))
        }
        // Série cochée : tous ses épisodes diffusés le sont aussi. TMDB muet : rien n'est marqué, plutôt que la série seule.
        let profile = accounts.account?.profileId
        Task {
            guard let aired = try? await catalog.airedEpisodes(tvId: item.id),
                  accounts.account?.profileId == profile, !isIn(.watched, item) else { return }
            store.setAll(Library.toggle(store.values, .watched, item))
            store.setAll(Library.settle(store.values, item, aired: aired))
        }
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
        let profile = accounts.account?.profileId
        Task {
            // Profil changé pendant l'attente : l'autre profil n'a rien coché.
            guard let aired = try? await catalog.airedEpisodes(tvId: show.id),
                  accounts.account?.profileId == profile else { return }
            store.setAll(Library.settle(store.values, show, aired: aired))
        }
    }

    // MARK: Listes perso

    var customLists: [CustomList] { Library.customLists(store.values) }

    func toggle(_ item: CustomList.Item, inList id: String) {
        store.setAll(Library.toggleListItem(store.values, list: id, item))
    }

    /// Faux : une liste sans nom n'est pas créée.
    @discardableResult
    func createList(_ name: String, with items: [CustomList.Item] = []) -> Bool {
        guard let changes = Library.createList(store.values, name: name, items: items) else { return false }
        store.setAll(changes)
        return true
    }

    func renameList(_ id: String, _ name: String) { store.setAll(Library.renameList(store.values, id, name: name)) }

    func deleteList(_ id: String) { store.setAll(Library.deleteList(store.values, id)) }
}

extension MediaItem {
    var listItem: CustomList.Item { CustomList.Item(id: id, type: type.path, title: title, posterPath: posterPath) }
}
