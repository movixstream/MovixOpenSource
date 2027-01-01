import SwiftUI

/// Boutons de la fiche rangés après « Ma liste » : favori, déjà vu, listes perso.
struct TitleActions: View {
    let item: MediaItem
    @Environment(AppModel.self) private var model
    @Environment(Router.self) private var router

    var body: some View {
        let favorite = model.isIn(.favorites, item), watched = model.isIn(.watched, item)
        let listed = model.customLists.contains { $0.contains(id: item.id, type: item.type.path) }
        IconAction(title: favorite ? "Retirer des favoris" : "Favori", icon: favorite ? "heart.fill" : "heart") {
            model.toggle(.favorites, item)
        }
        IconAction(title: watched ? "Retirer de « Vu »" : "Marquer comme vu", icon: watched ? "eye.fill" : "eye") {
            model.toggle(.watched, item)
        }
        IconAction(title: "Listes", icon: listed ? "bookmark.fill" : "bookmark") {
            router.overlay = .lists(item.listItem)
        }
    }
}

/// Pastille ronde qui montre son libellé quand elle a le focus.
struct IconAction: View {
    let title: LocalizedStringKey
    let icon: String
    let action: () -> Void

    var body: some View {
        Button(action: action) {
            IconActionLabel(title: title, icon: icon)
        }
        .buttonStyle(PillButtonStyle(round: true))
        .accessibilityLabel(Text(title))
    }
}

private struct IconActionLabel: View {
    let title: LocalizedStringKey
    let icon: String
    @Environment(\.isFocused) private var focused

    var body: some View {
        HStack(spacing: 14) {
            Image(systemName: icon)
            if focused { Text(title).lineLimit(1).fixedSize() }
        }
        .animation(.easeOut(duration: 0.15), value: focused)
    }
}

extension View {
    /// Appui long sur un épisode : le marquer vu, ou toute sa saison.
    func episodeMenu(show: MediaItem, season: Int, episode: Episode, watched: Bool, episodes: [Episode], ended: Bool) -> some View {
        modifier(EpisodeMenu(show: show, season: season, episode: episode, watched: watched, episodes: episodes, ended: ended))
    }
}

private struct EpisodeMenu: ViewModifier {
    let show: MediaItem
    let season: Int
    let episode: Episode
    let watched: Bool
    let episodes: [Episode]
    /// Série terminée : un épisode sans date y est sorti, comme pour `Catalog.airedEpisodes`.
    let ended: Bool
    @Environment(AppModel.self) private var model

    func body(content: Content) -> some View {
        content.contextMenu {
            let isAired = aired.contains(episode)
            // Sans date, rien à annoncer : ni alerte, ni « vu ».
            if !isAired, episode.airDate != nil {
                let alerted = model.hasAlert(show, season: season, episode: episode.number)
                Button { model.toggleAlert(show, season: season, episode: episode) } label: {
                    Label(alerted ? "Ne plus me prévenir" : "Me prévenir de la sortie", systemImage: alerted ? "bell.slash" : "bell")
                }
            }
            if isAired || watched {
                Button { set(!watched, [episode]) } label: {
                    Label(watched ? "Retirer de « Vu »" : "Marquer comme vu", systemImage: watched ? "eye.slash" : "eye")
                }
            }
            let before = aired.filter { $0.number < episode.number }
            if isAired, !before.isEmpty {
                Button { set(true, before + [episode]) } label: {
                    Label("Marquer vu jusqu'ici", systemImage: "checkmark.circle")
                }
            }
            Button { set(true, aired) } label: { Label("Marquer la saison comme vue", systemImage: "checkmark.circle.fill") }
            Button { set(false, episodes) } label: { Label("Marquer la saison comme non vue", systemImage: "circle") }
        }
    }

    /// Un épisode à venir ne peut pas être vu.
    private var aired: [Episode] {
        let today = RowSpec.isoDay(Date())
        return episodes.filter { $0.airDate.map { $0 <= today } ?? ended }
    }

    private func set(_ watched: Bool, _ list: [Episode]) {
        model.setWatched(watched, show: show, season: season, episodes: list.map(\.number))
    }
}
