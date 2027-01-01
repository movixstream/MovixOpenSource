import Observation
import SwiftUI

/// Entrées du rail, dans l'ordre de la maquette.
enum Section: String, CaseIterable, Hashable {
    case search, home, movies, series, anime, explore, live, watchlist, settings

    var icon: String {
        switch self {
        case .search: "magnifyingglass"
        case .home: "house"
        case .movies: "film"
        case .series: "tv"
        case .anime: "sparkles"
        case .explore: "safari"
        case .live: "antenna.radiowaves.left.and.right"
        case .watchlist: "plus"
        case .settings: "gearshape"
        }
    }

    var label: LocalizedStringKey {
        switch self {
        case .search: "Recherche"
        case .home: "Accueil"
        case .movies: "Films"
        case .series: "Séries"
        case .anime: "Animés"
        case .explore: "Explorer"
        case .live: "TV en direct"
        case .watchlist: "Ma liste"
        case .settings: "Réglages"
        }
    }

    var browsePage: BrowsePage? {
        switch self {
        case .home: .home
        case .movies: .movies
        case .series: .series
        case .anime: .anime
        default: nil
        }
    }
}

/// Écrans poussés par-dessus le rail ; Menu revient en arrière.
enum Route: Hashable {
    case details(MediaItem)
    case collection(RowSpec)
    /// Acteur ouvert depuis la distribution : nom et photo s'affichent pendant le chargement.
    case person(CastMember)
    /// Page de « Explorer » (Top 10, sagas, calendrier, filtres…).
    case explore(ExplorePage)
}

/// Écrans plein écran par-dessus tout le reste (rail compris).
enum Overlay: Identifiable, Hashable {
    case link, profiles
    /// « Qui regarde ? » ouvert directement en mode « Gérer les profils ».
    case manageProfiles
    case player(PlayTarget)
    /// Chaîne de TV en direct.
    case live(LiveTarget)
    /// Choix des listes perso d'un titre.
    case lists(CustomList.Item)
    /// Avis de nouvelle version (`AppModel.updateShown`).
    case update

    var id: String {
        switch self {
        case .link: "link"
        case .profiles: "profiles"
        case .manageProfiles: "manageProfiles"
        case .player(let t): "player:\(t.progressKey)"
        case .live(let t): "live:\(t.channel.id)"
        case .lists(let item): "lists:\(item.key)"
        case .update: "update"
        }
    }

    /// Ouvert depuis une carte ou un bouton, qui retrouve le focus à la fermeture.
    var returnsToCard: Bool {
        switch self {
        case .player, .live, .lists: true
        default: false
        }
    }

    /// Développement : `MOVIX_OVERLAY=link`, `profiles`, `play:movie:693134` ou `play:tv:94997:1:2`.
    init?(debugName: String) {
        switch debugName {
        case "link": self = .link
        case "profiles": self = .profiles
        case "manageProfiles": self = .manageProfiles
        case "update": self = .update
        default:
            let parts = debugName.split(separator: ":").map(String.init)
            // `live:vavoo_123` : une chaîne seule.
            if parts.count == 2, parts[0] == "live" {
                let channel = LiveChannel(id: parts[1], name: parts[1], variants: [.init(id: parts[1], label: "", rank: 0, backup: false, limited: false)])
                self = .live(LiveTarget(channels: [channel], channel: channel))
                return
            }
            guard parts.count >= 3, parts[0] == "play", let type = MediaType(rawValue: parts[1]),
                  let id = Int(parts[2]) else { return nil }
            let tv = type == .tv
            let request = PlayRequest(type: type, tmdbId: id,
                                      season: tv ? (parts.count > 3 ? Int(parts[3]) : nil) ?? 1 : nil,
                                      episode: tv ? (parts.count > 4 ? Int(parts[4]) : nil) ?? 1 : nil)
            self = .player(PlayTarget(request: request, title: ""))
        }
    }
}

@Observable
final class Router {
    var section: Section = .home
    var path: [Route] = []
    var overlay: Overlay?
    /// Chaque hausse recrée le rail (voir `focusSearch`).
    private(set) var railResets = 0
    /// Rail hors d'atteinte du focus, le temps que le clavier le prenne.
    private(set) var railLocked = false

    func open(_ item: MediaItem) {
        path.append(.details(item))
    }

    func open(_ person: CastMember) {
        path.append(.person(person))
    }

    /// Donne le focus au clavier de recherche, qui n'est ni à droite du rail ni
    /// visable par une API : le rail est recréé et écarté un instant.
    func focusSearch() {
        railResets += 1
        railLocked = true
        Task {
            try? await Task.sleep(for: .milliseconds(500))
            railLocked = false
        }
    }

    func play(_ target: PlayTarget) {
        overlay = .player(target)
    }

    func show(_ section: Section) {
        path = []
        self.section = section
    }
}

/// Cible du focus de l'écran racine : une entrée du rail, ou l'élément
/// principal de l'écran affiché.
enum RootFocusTarget: Hashable {
    case rail(Section)
    case content
}

extension EnvironmentValues {
    /// Focus de la racine, partagé avec les écrans pour désigner leur élément principal.
    @Entry var rootFocus: FocusState<RootFocusTarget?>.Binding?
}

/// Donne le focus à l'élément principal de l'écran (marqué `prefersRootFocus`)
/// à l'apparition puis à chaque changement de `trigger`. Sans ça, tvOS le
/// donne au rail, en haut à gauche.
private struct ClaimRootFocus<Trigger: Equatable>: ViewModifier {
    let trigger: Trigger
    @Environment(\.rootFocus) private var rootFocus

    func body(content: Content) -> some View {
        content
            .onAppear { claim() }
            .onChange(of: trigger) { claim() }
    }

    private func claim() {
        guard let rootFocus else { return }
        // Un tour de boucle : l'élément visé doit déjà être dans la hiérarchie.
        Task { @MainActor in rootFocus.wrappedValue = .content }
    }
}

extension View {
    func claimRootFocus<T: Equatable>(on trigger: T) -> some View {
        modifier(ClaimRootFocus(trigger: trigger))
    }

    /// Élément principal de l'écran : il reçoit le focus à l'arrivée sur l'écran.
    @ViewBuilder
    func prefersRootFocus(_ enabled: Bool, in binding: FocusState<RootFocusTarget?>.Binding?) -> some View {
        if enabled, let binding {
            focused(binding, equals: .content)
        } else {
            self
        }
    }
}
