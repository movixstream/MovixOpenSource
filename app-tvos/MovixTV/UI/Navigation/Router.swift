import Observation
import SwiftUI

/// Entrées du rail, dans l'ordre de la maquette.
enum Section: String, CaseIterable, Hashable {
    case search, home, movies, series, anime, watchlist, settings

    var icon: String {
        switch self {
        case .search: "magnifyingglass"
        case .home: "house"
        case .movies: "film"
        case .series: "tv"
        case .anime: "sparkles"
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
}

/// Écrans plein écran par-dessus tout le reste (rail compris).
enum Overlay: String, Identifiable {
    case link, profiles
    var id: String { rawValue }
}

@Observable
final class Router {
    var section: Section = .home
    var path: [Route] = []
    var overlay: Overlay?
    /// Rail hors d'atteinte du focus : l'écran qui arrive garde la main (clavier de recherche).
    private(set) var railLocked = false

    func open(_ item: MediaItem) {
        path.append(.details(item))
    }

    /// Écarte le rail du focus le temps que le système choisisse l'élément de l'écran.
    func lockRail(for duration: Duration) async {
        railLocked = true
        try? await Task.sleep(for: duration)
        railLocked = false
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
