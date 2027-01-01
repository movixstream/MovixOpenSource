import SwiftUI

/// Écran racine : rail à gauche, section courante à droite. Les fiches et les
/// grilles « Voir tout » se poussent par-dessus, sans le rail.
struct RootView: View {
    @Environment(AppModel.self) private var model
    @State private var router = Router()
    @FocusState private var focus: RootFocusTarget?
    /// Dernier élément choisi hors du menu, pour y revenir.
    @State private var lastCard = FocusMemory()
    @State private var started = false
    /// Lien du Top Shelf arrivé pendant un écran plein (liaison, profils) : ouvert après.
    @State private var pendingLink: DeepLink?
    /// Profil supprimé pendant un écran plein (lecture…) : le choix est proposé après.
    @State private var profileChoicePending = false

    var body: some View {
        @Bindable var router = router
        NavigationStack(path: $router.path) {
            ZStack(alignment: .leading) {
                Theme.background.ignoresSafeArea()

                content
                    // Largeur fixe : un contenu trop large ne doit pas décaler le rail.
                    .frame(width: 1920 - Theme.Layout.railWidth)
                    // L'image de la bannière, elle, continue sous le rail.
                    .mask {
                        Rectangle()
                            .padding(.leading, router.section.browsePage == nil ? 0 : -Theme.Layout.railWidth)
                    }
                    .padding(.leading, Theme.Layout.railWidth)
                    .focusSection()
                    // Menu depuis le contenu : d'abord le rail, puis (depuis le rail) l'écran d'accueil de la télé.
                    .onExitCommand { focus = .rail(router.section) }

                Rail(section: $router.section, focus: $focus) { section in
                    let reopened = section == router.section
                    router.show(section)
                    // Exception de tvOS : le clavier du système n'est pas à droite du menu, la flèche ne l'atteindrait pas.
                    if section == .search {
                        router.focusSearch()
                    } else if reopened {
                        returnToContent()
                    } else {
                        lastCard.forget()
                        router.keepsRail = true
                    }
                }
                // Recherche choisie : le rail est recréé hors d'atteinte un instant, son
                // entrée perd le focus et le système le donne au clavier (aucune API ne
                // vise le clavier du système sur tvOS).
                .disabled(router.railLocked)
                .id(router.railResets)
            }
            .ignoresSafeArea()
            .environment(\.rootFocus, $focus)
            .navigationDestination(for: Route.self) { route in
                Group {
                    switch route {
                    case .details(let item):
                        DetailsScreen(item: item)
                    case .collection(let spec):
                        CollectionScreen(spec: spec)
                    case .person(let person):
                        PersonScreen(person: person)
                    case .explore(let page):
                        ExploreDestination(page: page)
                    }
                }
                .followsReducedMotion()
            }
        }
        .fullScreenCover(item: $router.overlay) { overlay in
            Group {
                switch overlay {
                case .link: LinkScreen { router.overlay = nil }
                case .profiles: ProfilePickerScreen { router.overlay = nil }
                case .manageProfiles: ProfilePickerScreen(startManaging: true, code: router.manageCode) {
                    router.overlay = nil
                    router.manageCode = nil
                }
                case .player(let target): PlayerScreen(target: target) { router.overlay = nil }
                case .live(let target): LivePlayerScreen(target: target) { router.overlay = nil }
                case .lists(let item): ListPickerScreen(item: item) { router.overlay = nil }
                case .update:
                    if let manifest = model.updateShown {
                        UpdateNotice(manifest: manifest) {
                            model.updates.later()
                            router.overlay = nil
                        }
                    }
                }
            }
            .newAddressPrompt()
            .environment(model)
            .environment(router)
            .environment(\.locale, model.language.locale)
            .followsReducedMotion()
        }
        .dialog(router.upcoming?.target.request.isTv == false ? "Film à venir" : "Épisode à venir",
                message: "\(router.upcoming?.day ?? ""). Les lecteurs peuvent être indisponibles. Tu peux quand même essayer de lancer la lecture.",
                isPresented: $router.askingUpcoming,
                actions: [DialogAction(label: "Annuler"), DialogAction(label: "Continuer quand même") {
                    if let upcoming = router.upcoming { router.play(upcoming.target) }
                }])
        .newAddressPrompt(active: router.overlay == nil)
        .modifier(AlertBanner(active: router.overlay == nil))
        .environment(router)
        .environment(\.locale, model.language.locale)
        .followsReducedMotion()
        .onReceive(NotificationCenter.default.publisher(for: UIFocusSystem.didUpdateNotification)) { lastCard.moved($0) }
        .onChange(of: focus) { old, new in
            if case .rail = new {
                if case .rail = old {} else { lastCard.keep() }
            } else {
                router.keepsRail = false
            }
        }
        .id(model.language)
        .task { await start() }
        // Autre restriction d'âge (profil changé, compte relié ou délié, réglage
        // changé sur le site) : les écrans de titres se rechargent.
        .onChange(of: model.accounts.ageLimit) {
            model.accountChanged()
            // La TV en direct n'a pas de restriction d'âge : une chaîne ouverte se ferme pour un profil limité.
            guard model.accounts.ageLimit != 0 else { return }
            if case .live = router.overlay { router.overlay = nil }
            router.leaveClosedPages()
        }
        // Profil en cours supprimé sur le site : choisir un autre profil.
        .onChange(of: model.accounts.currentProfileGone) {
            guard model.accounts.currentProfileGone else { return profileChoicePending = false }
            if router.overlay == nil { router.overlay = .profiles } else { profileChoicePending = true }
        }
        // Nouvelle version : l'avis attend qu'aucun autre écran plein ne soit ouvert.
        .onChange(of: model.updates.prompt?.versionCode) { showUpdateIfNeeded() }
        // « Qui regarde ? », liaison, avis de version fermés : le focus va au contenu
        // (tvOS le donnerait au rail, l'écran l'ayant demandé quand il était caché).
        // Pas après le lecteur ni le choix d'une liste : le système rend le focus à la carte d'où il est parti.
        .onChange(of: router.overlay) { old, new in
            guard new == nil, let old, !old.returnsToCard else { return }
            Task { @MainActor in
                try? await Task.sleep(for: .milliseconds(450))
                guard router.overlay == nil, router.path.isEmpty else { return }
                if router.section == .search { router.focusSearch() } else { focus = .content }
            }
        }
        .onChange(of: router.overlay == nil) {
            if router.overlay == nil, profileChoicePending {
                profileChoicePending = false
                router.overlay = .profiles
            }
            if router.overlay == nil, let link = pendingLink {
                pendingLink = nil
                open(link)
            }
            showUpdateIfNeeded()
        }
        .onOpenURL { url in
            guard let link = DeepLink(url: url) else { return }
            switch router.overlay {
            case .link, .profiles, .manageProfiles, .update:
                pendingLink = link
            default:
                open(link)
            }
        }
    }

    /// OK sur la page déjà ouverte : le menu se ferme, la dernière carte reprend le focus ; sans elle, l'élément principal.
    private func returnToContent() {
        guard lastCard.restore() else { return focus = .content }
        Task { @MainActor in
            try? await Task.sleep(for: .milliseconds(150))
            if case .rail = focus { focus = .content }
        }
    }

    /// Lancement : écran de liaison proposé une fois, sinon « Qui regarde ? »
    /// si le compte a plusieurs profils (réglable).
    private func showUpdateIfNeeded() {
        guard router.overlay == nil, let manifest = model.updates.prompt else { return }
        model.updateShown = manifest
        router.overlay = .update
    }

    /// Fiche ou lecture demandée par le Top Shelf, par-dessus l'écran d'accueil.
    private func open(_ link: DeepLink) {
        router.overlay = nil
        router.show(.home)
        switch link {
        case .title(let type, let id):
            router.open(MediaItem(id: id, type: type, title: "", posterPath: nil, backdropPath: nil, overview: "", rating: nil, year: nil))
        case .play(let request):
            router.launch(PlayTarget(request: request, title: ""), model: model)
        }
    }

    private func start() async {
        guard !started else { return }
        started = true
        // Accueil caché dans les réglages : la première entrée visible du rail.
        if model.railHidden.contains(router.section) {
            router.section = Section.firstVisible(hidden: model.railHidden)
        }
        model.sync.onForeground()
        Task { await model.updates.checkIfDue() }
        #if DEBUG
        openDebugRoute()
        // `SIMCTL_CHILD_MOVIX_PROFILE=p2` : bascule sur ce profil du compte au lancement.
        if let id = ProcessInfo.processInfo.environment["MOVIX_PROFILE"],
           let profile = (try? await model.accounts.loadProfiles())?.first(where: { $0.id == id }) {
            _ = await model.sync.switchProfile(profile)
        }
        if ProcessInfo.processInfo.environment["MOVIX_OVERLAY"] == "update" {
            // Avis d'une fausse version 99, pour voir l'écran.
            model.updateShown = UpdateRules.parse(Data(#"{"versionCode":99,"versionName":"9.9.0","installUrl":"https://github.com/movixstream/MovixOpenSource/tree/main/app-tvos","minTvOS":"17.0","notes":{"fr":"Nouveautés de test.","en":"Test notes."}}"#.utf8))
        }
        if let raw = ProcessInfo.processInfo.environment["MOVIX_OVERLAY"] {
            router.overlay = Overlay(debugName: raw)
            await model.accounts.refreshSiteHost()
            return
        }
        #endif
        // Lancée par le Top Shelf : la fiche ou la lecture d'abord, sans écran de
        // liaison ni « Qui regarde ? » (la liste est celle du profil en cours).
        let openedByLink = router.overlay != nil || !router.path.isEmpty
        if !openedByLink, model.accounts.takeLinkPrompt() {
            router.overlay = .link
        } else if model.accounts.account != nil {
            if !openedByLink, Settings.profilePrompt, model.accounts.profiles.count > 1 {
                router.overlay = .profiles
            }
            await model.accounts.refreshSiteHost()
        }
    }

    #if DEBUG
    /// Développement : `SIMCTL_CHILD_MOVIX_SECTION=settings` ou
    /// `SIMCTL_CHILD_MOVIX_DETAILS=tv:94997` ou `SIMCTL_CHILD_MOVIX_PERSON=1190668`
    /// ouvre l'écran voulu au lancement.
    private func openDebugRoute() {
        let env = ProcessInfo.processInfo.environment
        if let raw = env["MOVIX_SECTION"], let section = Section(rawValue: raw) {
            router.section = section
            if section == .search { router.focusSearch() }
        }
        if let raw = env["MOVIX_DETAILS"] {
            let parts = raw.split(separator: ":")
            if parts.count == 2, let type = MediaType(rawValue: String(parts[0])), let id = Int(parts[1]) {
                router.open(MediaItem(id: id, type: type, title: "", posterPath: nil, backdropPath: nil, overview: "", rating: nil, year: nil))
            }
        }
        // `MOVIX_PAGE=year` : une page d'« Explorer » ; `MOVIX_PARTY=AB2CD3` : entre dans ce salon.
        let pages: [String: ExplorePage] = ["cinegraph": .cineGraph(nil), "sharedLists": .sharedLists, "year": .year, "requests": .requests]
        if let page = pages[env["MOVIX_PAGE"] ?? ""] { router.path.append(.explore(page)) }
        if let code = env["MOVIX_PARTY"] {
            Task { if let target = try? await model.joinParty(code: code, name: "Télé") { router.play(target) } }
        }
        if let id = env["MOVIX_PERSON"].flatMap({ Int($0) }) {
            router.open(CastMember(id: id, name: "", character: nil, profilePath: nil))
        }
    }
    #endif

    @ViewBuilder
    private var content: some View {
        switch router.section {
        case .search:
            SearchScreen()
        case .explore:
            ExploreScreen()
        case .live:
            LiveScreen()
        case .party:
            PartiesScreen()
        case .watchlist:
            LibraryScreen()
        case .settings:
            SettingsScreen()
        case .home, .movies, .series, .anime:
            if let page = router.section.browsePage {
                BrowseScreen(page: page).id(page)
            }
        }
    }
}
