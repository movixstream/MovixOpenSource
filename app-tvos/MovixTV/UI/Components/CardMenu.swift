import SwiftUI

extension View {
    /// Appui long sur l'affiche d'un titre : lire tout de suite, listes, vu. `started` : titre « En cours », avec « Retirer ».
    @ViewBuilder
    func titleMenu(_ item: MediaItem, started: ContinueEntry? = nil) -> some View {
        if let started {
            modifier(ContinueMenu(entry: started, item: item, remove: "Retirer"))
        } else {
            modifier(TitleMenu(item: item))
        }
    }

    /// Appui long sur une carte « Reprendre » : fiche, Ma liste, retrait.
    func continueMenu(_ entry: ContinueEntry, item: MediaItem) -> some View {
        modifier(ContinueMenu(entry: entry, item: item))
    }
}

private struct TitleMenu: ViewModifier {
    let item: MediaItem
    @Environment(AppModel.self) private var model
    @Environment(Router.self) private var router

    func body(content: Content) -> some View {
        content.contextMenu {
            Button { play() } label: {
                Label(started ? "Reprendre" : "Regarder", systemImage: "play.fill")
            }
            ShelfButtons(item: item)
        }
    }

    /// D'après l'historique, comme la fiche : un titre retiré de « Reprendre » reste commencé.
    private var started: Bool {
        if item.type == .tv { return Library.resumeEpisode(model.store.values, tvId: item.id) != nil }
        guard let p = Library.progress(model.store.values, Library.movieProgressKey(item.id)) else { return false }
        return p.position > 0 && !Library.isFinished(p)
    }

    private func play() {
        Task {
            let request = item.type == .movie ? PlayRequest(type: .movie, tmdbId: item.id) : await model.episodeToPlay(item.id)
            router.launch(PlayTarget(request: request, title: item.title, backdropPath: item.backdropPath), model: model)
        }
    }
}

private struct ContinueMenu: ViewModifier {
    let entry: ContinueEntry
    let item: MediaItem
    var remove: LocalizedStringKey = "Retirer de « Reprendre »"
    @Environment(AppModel.self) private var model
    @Environment(Router.self) private var router

    func body(content: Content) -> some View {
        content.contextMenu {
            Button { router.open(item) } label: {
                Label("Voir la fiche", systemImage: "info.circle")
            }
            ShelfButtons(item: item, started: true)
            Button(role: .destructive) { model.hideFromContinue(entry) } label: {
                Label(remove, systemImage: "minus.circle")
            }
        }
    }
}

/// Ma liste, favoris, vu et listes perso.
private struct ShelfButtons: View {
    let item: MediaItem
    /// Titre en cours : il ne va plus dans « À voir ».
    var started = false
    @Environment(AppModel.self) private var model
    @Environment(Router.self) private var router

    var body: some View {
        let listed = model.isIn(.watchlist, item), favorite = model.isIn(.favorites, item), watched = model.isIn(.watched, item)
        if listed || (!started && model.canWatchlist(item)) {
            Button { toggle(.watchlist) } label: {
                Label(listed ? "Retirer de « À voir »" : "Ajouter à « À voir »", systemImage: listed ? "minus" : "plus")
            }
        }
        Button { toggle(.favorites) } label: {
            Label(favorite ? "Retirer des favoris" : "Ajouter aux favoris", systemImage: favorite ? "heart.slash" : "heart")
        }
        Button { toggle(.watched) } label: {
            Label(watched ? "Retirer de « Vu »" : "Marquer comme vu", systemImage: watched ? "eye.slash" : "eye")
        }
        Button { router.overlay = .lists(item.listItem) } label: { Label("Ajouter à une liste", systemImage: "bookmark") }
    }

    /// Sans affiche connue, la fiche est lue d'abord : le titre a son image dans la liste.
    private func toggle(_ shelf: Shelf) {
        Task {
            var target = item
            if target.posterPath == nil || target.title.isEmpty,
               let details = try? await model.catalog.details(type: item.type, id: item.id) {
                target = details.item
            }
            model.toggle(shelf, target)
        }
    }
}
