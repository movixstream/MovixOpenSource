import SwiftUI

extension View {
    /// Appui long sur l'affiche d'un titre : lire tout de suite, Ma liste.
    func titleMenu(_ item: MediaItem) -> some View {
        modifier(TitleMenu(item: item))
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
            let resume = model.continueWatching.first { $0.type == item.type && $0.id == item.id }
            Button { play(resume) } label: {
                Label(resume == nil ? "Lire" : "Reprendre", systemImage: "play.fill")
            }
            WatchlistMenuButton(item: item)
        }
    }

    /// Film : lu depuis la reprise ou le début. Série : l'épisode à reprendre, sinon S1 É1.
    private func play(_ resume: ContinueEntry?) {
        let request = item.type == .movie
            ? PlayRequest(type: .movie, tmdbId: item.id)
            : PlayRequest(type: .tv, tmdbId: item.id, season: resume?.season ?? 1, episode: resume?.episode ?? 1)
        router.play(PlayTarget(request: request, title: item.title, backdropPath: item.backdropPath,
                               episodeTitle: resume?.meta?.episodeName))
    }
}

private struct ContinueMenu: ViewModifier {
    let entry: ContinueEntry
    let item: MediaItem
    @Environment(AppModel.self) private var model
    @Environment(Router.self) private var router

    func body(content: Content) -> some View {
        content.contextMenu {
            Button { router.open(item) } label: {
                Label("Voir la fiche", systemImage: "info.circle")
            }
            WatchlistMenuButton(item: item)
            Button(role: .destructive) { model.hideFromContinue(entry) } label: {
                Label("Retirer de « Reprendre »", systemImage: "eye.slash")
            }
        }
    }
}

/// Ajoute à Ma liste ou en retire ; sans affiche connue, la fiche est lue d'abord
/// pour que Ma liste ait son image, comme depuis la fiche.
private struct WatchlistMenuButton: View {
    let item: MediaItem
    @Environment(AppModel.self) private var model

    var body: some View {
        let inList = model.isInWatchlist(item)
        Button {
            Task {
                var target = item
                if target.posterPath == nil || target.title.isEmpty,
                   let details = try? await model.catalog.details(type: item.type, id: item.id) {
                    target = details.item
                }
                model.toggleWatchlist(target)
            }
        } label: {
            Label(inList ? "Retirer de ma liste" : "Ajouter à ma liste", systemImage: inList ? "minus" : "plus")
        }
    }
}
