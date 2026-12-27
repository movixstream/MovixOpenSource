import SwiftUI

/// Écran racine : rail à gauche, section courante à droite. Les fiches et les
/// grilles « Voir tout » se poussent par-dessus, sans le rail.
struct RootView: View {
    @Environment(AppModel.self) private var model
    @State private var router = Router()
    @FocusState private var focus: RootFocusTarget?

    var body: some View {
        @Bindable var router = router
        NavigationStack(path: $router.path) {
            ZStack(alignment: .leading) {
                Theme.background.ignoresSafeArea()

                content
                    // Largeur fixe : un contenu trop large ne doit pas décaler le rail.
                    .frame(width: 1920 - Theme.Layout.railWidth)
                    .clipped()
                    .padding(.leading, Theme.Layout.railWidth)
                    .focusSection()
                    // Menu depuis le contenu : d'abord le rail, puis (depuis le rail) l'écran d'accueil de la télé.
                    .onExitCommand { focus = .rail(router.section) }

                Rail(section: $router.section, focus: $focus) { section in
                    router.show(section)
                }
                .disabled(router.railLocked)
            }
            .ignoresSafeArea()
            .environment(\.rootFocus, $focus)
            .navigationDestination(for: Route.self) { route in
                switch route {
                case .details(let item):
                    DetailsScreen(item: item)
                case .collection(let spec):
                    CollectionScreen(spec: spec)
                }
            }
        }
        .environment(router)
        .environment(\.locale, model.language.locale)
        .id(model.language)
        #if DEBUG
        .onAppear(perform: openDebugRoute)
        #endif
    }

    #if DEBUG
    /// Développement : `SIMCTL_CHILD_MOVIX_SECTION=settings` ou
    /// `SIMCTL_CHILD_MOVIX_DETAILS=tv:94997` ouvre l'écran voulu au lancement.
    private func openDebugRoute() {
        let env = ProcessInfo.processInfo.environment
        if let raw = env["MOVIX_SECTION"], let section = Section(rawValue: raw) {
            router.section = section
        }
        if let raw = env["MOVIX_DETAILS"] {
            let parts = raw.split(separator: ":")
            if parts.count == 2, let type = MediaType(rawValue: String(parts[0])), let id = Int(parts[1]) {
                router.open(MediaItem(id: id, type: type, title: "", posterPath: nil, backdropPath: nil, overview: "", rating: nil, year: nil))
            }
        }
    }
    #endif

    @ViewBuilder
    private var content: some View {
        switch router.section {
        case .search:
            SearchScreen()
        case .watchlist:
            WatchlistScreen()
        case .settings:
            SettingsScreen()
        case .home, .movies, .series, .anime:
            if let page = router.section.browsePage {
                BrowseScreen(page: page).id(page)
            }
        }
    }
}
