import Observation
import SwiftUI

/// Entrées du rail, dans l'ordre de la maquette.
enum Section: String, CaseIterable, Hashable {
    case search, home, movies, series, anime, explore, live, party, watchlist, settings

    var icon: String {
        switch self {
        case .search: "magnifyingglass"
        case .home: "house"
        case .movies: "film"
        case .series: "tv"
        case .anime: "sparkles"
        case .explore: "safari"
        case .live: "antenna.radiowaves.left.and.right"
        case .party: "person.2"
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
        case .party: "WatchParty"
        case .watchlist: "À voir"
        case .settings: "Paramètres"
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
    /// Code parental donné pour ouvrir « Gérer les profils » : le serveur le redemande à chaque changement.
    var manageCode: String?
    var overlay: Overlay?
    /// Les paramètres s'ouvrent sur « Clé VIP » (écran de liaison).
    var opensVip = false
    /// Chaque hausse recrée le rail (voir `focusSearch`).
    private(set) var railResets = 0
    /// Page choisie dans le menu : le focus y reste jusqu'à ce que la personne en sorte, comme sur Android TV et LG.
    var keepsRail = false
    /// Rail hors d'atteinte du focus, le temps que le clavier le prenne.
    private(set) var railLocked = false

    func open(_ item: MediaItem) {
        // Titre d'où l'on vient, choisi sur la page d'une personne : retour à sa fiche, sans en empiler une autre.
        if path.count > 1, case .person = path[path.count - 1], case .details(let before) = path[path.count - 2], before.key == item.key {
            path.removeLast()
            return
        }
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

    /// Profil devenu limité : quitte la première page qui lui est fermée, et celles ouvertes depuis elle.
    func leaveClosedPages() {
        let closed = path.firstIndex { route in
            guard case .explore(let page) = route else { return false }
            return page.closedUnderLimit
        }
        if let closed { path.removeSubrange(closed...) }
    }

    /// Titre pas encore sorti, le temps de la question.
    struct Upcoming { var day: String; var target: PlayTarget }
    private(set) var upcoming: Upcoming?
    var askingUpcoming = false

    /// Lit le titre ; pas encore sorti, on demande d'abord, comme sur le site.
    func launch(_ target: PlayTarget, model: AppModel) {
        Task {
            guard let day = await model.unreleased(target.request) else { return play(target) }
            upcoming = Upcoming(day: day, target: target)
            askingUpcoming = true
        }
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
    /// Un onglet qui n'est pas le choisi.
    case otherTab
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
    @Environment(Router.self) private var router: Router?

    func body(content: Content) -> some View {
        content
            .onAppear { claim() }
            .onChange(of: trigger) { claim() }
    }

    private func claim() {
        guard let rootFocus else { return }
        if router?.keepsRail == true, case .rail = rootFocus.wrappedValue { return }
        // Un tour de boucle : l'élément visé doit déjà être dans la hiérarchie.
        Task { @MainActor in
            // Demandé trop tôt, le focus retombe en haut du rail : redemandé, une seconde au plus.
            for _ in 0..<8 {
                rootFocus.wrappedValue = .content
                try? await Task.sleep(for: .milliseconds(120))
                if rootFocus.wrappedValue == .content || Task.isCancelled { return }
            }
        }
    }
}

/// Donne le focus à `target` jusqu'à ce qu'il y reste. Quand l'élément choisi disparaît,
/// tvOS envoie le focus dans le rail un peu plus tard, à un moment qui varie.
func holdFocus<Value: Hashable>(_ focus: FocusState<Value>.Binding, on target: Value) async {
    var held = 0
    for _ in 0..<15 where held < 3 {
        held = focus.wrappedValue == target ? held + 1 : 0
        focus.wrappedValue = target
        try? await Task.sleep(for: .milliseconds(100))
    }
}

extension View {
    func claimRootFocus<T: Equatable>(on trigger: T) -> some View {
        modifier(ClaimRootFocus(trigger: trigger))
    }

    /// Onglet d'une page : le choisi est l'élément principal. Toujours la même vue : changer d'onglet
    /// ne la refait pas, sinon la sélection posée dessus se perdrait.
    @ViewBuilder
    func tabRootFocus(_ chosen: Bool, in binding: FocusState<RootFocusTarget?>.Binding?) -> some View {
        if let binding { focused(binding, equals: chosen ? .content : .otherTab) } else { self }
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
