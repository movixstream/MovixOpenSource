import SwiftUI

/// TV en direct : une liste par pays (et par sport avec une clé VIP), genres, recherche et chaînes favorites.
struct LiveScreen: View {
    @Environment(AppModel.self) private var model
    @Environment(Router.self) private var router
    @Environment(\.rootFocus) private var rootFocus
    @State private var catalogs: [LiveCatalog] = []
    @State private var catalog: LiveCatalog?
    @State private var channels: [LiveChannel]?
    @State private var genre: String?
    @State private var query = ""
    @State private var failed = false
    @State private var attempt = 0
    /// Dernière liste ouverte sur cet appareil.
    @AppStorage("movix_tv_live_catalog") private var lastCatalog = ""

    private let columns = Array(repeating: GridItem(.fixed(LiveCard.size.width), spacing: 44, alignment: .top), count: 5)

    private struct LoadKey: Hashable {
        var catalog: LiveCatalog?
        var attempt: Int
    }

    var body: some View {
        if model.accounts.ageLimit == nil {
            MessageView(title: "Restriction d'âge inconnue",
                        message: "Le serveur Movix ne répond pas : la restriction d'âge de ce profil ne peut pas être vérifiée, rien n'est affiché.",
                        action: "Réessayer") { Task { _ = await model.accounts.resolveAgeLimit() } }
        } else if model.accounts.ageLimit != 0 {
            MessageView(title: "Pas pour ce profil", message: "La TV en direct n'a pas de restriction d'âge : elle est masquée pour les profils limités.",
                        action: "Retour") { router.show(.home) }
        } else {
            layout
        }
    }

    /// Listes proposées : les favoris d'abord, s'il y en a.
    private var tabs: [LiveCatalog] {
        let favorites = catalog == .favorites || !Library.liveFavorites(model.store.values).isEmpty
        return catalogs.isEmpty || !favorites ? catalogs : [.favorites] + catalogs
    }

    /// L'appui long ne se devine pas : dit tant qu'aucune chaîne n'est en favori.
    private var showsFavoriteHint: Bool {
        channels?.isEmpty == false && catalog?.isEvents == false && Library.liveFavorites(model.store.values).isEmpty
    }

    /// Genres de la liste ouverte, les plus fournis d'abord.
    private var genres: [String] { LiveTv.genres(channels ?? []) }

    /// Chaînes du genre choisi qui répondent à la recherche.
    private var shown: [LiveChannel] {
        var list = channels ?? []
        // Retirée des favoris, une chaîne quitte leur liste aussitôt.
        if catalog == .favorites { list = list.filter { Library.isLiveFavorite(model.store.values, $0) } }
        return LiveTv.search(genre == nil ? list : list.filter { $0.genre == genre }, query)
    }

    /// Favoris à part, tant que rien ne filtre la liste.
    private func favorites(in shown: [LiveChannel]) -> [LiveChannel] {
        genre == nil && query.isEmpty && catalog != .favorites ? shown.filter { Library.isLiveFavorite(model.store.values, $0) } : []
    }

    private var layout: some View {
        let all = channels ?? [], genres = genres, shown = shown, favorites = favorites(in: shown)
        let apart = Set(favorites.map(\.id)), others = shown.filter { !apart.contains($0.id) }
        return ScrollView(.vertical) {
            LazyVStack(alignment: .leading, spacing: 32) {
                HStack(alignment: .center) {
                    ScreenTitle(text: Text("TV en direct"))
                    Spacer()
                    if !all.isEmpty {
                        InputField(label: String(localized: "Rechercher une chaîne…", bundle: L10n.bundle), text: $query)
                            .frame(width: 520, height: 92)
                    }
                }
                .focusSection()
                pills(tabs.map { entry in (AnyHashable(entry), Text(verbatim: entry.label(model.language.locale)), entry == catalog) }, main: true) { index in
                    open(tabs[index])
                }
                .padding(.top, -16)
                if genres.count > 1 {
                    pills([(AnyHashable(""), Text("Tout"), genre == nil)] + genres.map { (AnyHashable($0), LiveGenre.label($0), genre == $0) }) { index in
                        genre = index == 0 ? nil : genres[index - 1]
                    }
                    .padding(.top, -32)
                }
                if failed {
                    LoadFailure("Chaînes injoignables", movix: true) { attempt += 1 }
                        // Sans onglet, « Réessayer » est le seul élément de la page : il prend la sélection comme tel.
                        .transformEnvironment(\.openingTab) { if catalogs.isEmpty { $0 = nil } }
                } else if channels == nil {
                    Waiting()
                } else if shown.isEmpty {
                    Text(emptyMessage)
                        .font(Theme.body(27))
                        .foregroundStyle(Theme.textSoft)
                }
                if showsFavoriteHint {
                    Label("Appui long sur une chaîne pour l'ajouter aux favoris.", systemImage: "star")
                        .font(Theme.body(24))
                        .foregroundStyle(Theme.textMuted)
                }
                if !favorites.isEmpty {
                    title("Favoris", favorites.count)
                    grid(favorites, in: shown)
                    if !others.isEmpty { title("Autres chaînes", others.count) }
                }
                if !others.isEmpty { grid(others, in: shown) }
            }
            .padding(.leading, Theme.Layout.contentLeading)
            .padding(.trailing, Theme.Layout.pageTrailing)
            .padding(.top, 72)
            .padding(.bottom, 120)
        }
        .scrollClipDisabled()
        .claimRootFocus(on: catalogs.isEmpty && !failed)
        .retriesOnTab(rootFocus, failed: failed && !catalogs.isEmpty, loaded: channels != nil)
        .task(id: "\(attempt)|\(model.vip.activeKey != nil)") { await loadCatalogs() }
        .task(id: LoadKey(catalog: catalog, attempt: attempt)) {
            repeat {
                await loadChannels()
                try? await Task.sleep(for: LiveTv.refresh)
            } while !Task.isCancelled
        }
    }

    private func title(_ name: LocalizedStringKey, _ count: Int) -> some View {
        RowTitle(text: Text(name) + Text(verbatim: "  \(count)").foregroundStyle(Theme.textMuted)).padding(.leading, -Theme.Layout.contentLeading)
    }

    private func grid(_ channels: [LiveChannel], in list: [LiveChannel]) -> some View {
        LazyVGrid(columns: columns, alignment: .leading, spacing: 44) {
            ForEach(channels) { channel in LiveCardButton(channel: channel, list: list) }
        }
        .focusSection()
    }

    private func pills(_ entries: [(id: AnyHashable, label: Text, selected: Bool)], main: Bool = false, choose: @escaping (Int) -> Void) -> some View {
        ScrollView(.horizontal) {
            HStack(spacing: Theme.Layout.choiceSpacing) {
                ForEach(Array(entries.enumerated()), id: \.element.id) { index, entry in
                    Button { choose(index) } label: { entry.label }
                        .buttonStyle(PillButtonStyle(selected: entry.selected, compact: true))
                        .tabRootFocus(main && entry.selected, in: rootFocus)
                }
            }
            .padding(.vertical, 12)
        }
        .scrollClipDisabled()
        .focusSection()
    }

    private var emptyMessage: LocalizedStringKey {
        if catalog?.isEvents == true { return "Aucune rencontre pour l'instant." }
        return catalog == .favorites && query.isEmpty ? "Aucune chaîne favorite." : "Aucune chaîne."
    }

    private func open(_ next: LiveCatalog) {
        guard next != catalog else { return }
        channels = nil
        genre = nil
        query = ""
        catalog = next
        lastCatalog = next.id
    }

    private func loadCatalogs() async {
        failed = false
        do {
            let found = try await model.movix.liveCatalogs(vip: model.vip.activeKey != nil)
            guard !Task.isCancelled else { return }
            catalogs = found
            if catalog.map(tabs.contains) != true {
                let home = model.language.locale.language.languageCode?.identifier == "en" ? "vavoo_united-kingdom" : "vavoo_france"
                channels = nil
                catalog = tabs.first { $0.id == lastCatalog } ?? found.first { $0.id == home } ?? found.first
            }
            if found.isEmpty { failed = true }
        } catch {
            if !Task.isCancelled { failed = true }
        }
    }

    /// Favoris avec leurs serveurs ; une liste injoignable n'empêche pas de montrer les siens.
    private func favoriteChannels() async -> [LiveChannel] {
        let movix = model.movix
        let lists = Set(Library.liveFavorites(model.store.values).compactMap(\.catalog))
        let found = await withTaskGroup(of: [LiveChannel].self) { group in
            for id in lists { group.addTask { (try? await movix.liveChannels(LiveCatalog(id: id, name: id))) ?? [] } }
            var all: [LiveChannel] = []
            for await list in group { all += list }
            return all
        }
        return Library.liveFavorites(model.store.values, in: found)
    }

    private func loadChannels() async {
        guard let catalog else { return }
        do {
            let found = catalog == .favorites ? await favoriteChannels() : try await model.movix.liveChannels(catalog)
            guard !Task.isCancelled else { return }
            channels = found
            failed = false
        } catch {
            if !Task.isCancelled, channels == nil { failed = true }
        }
    }
}

/// Carte d'une chaîne ; appui long : favori.
private struct LiveCardButton: View {
    let channel: LiveChannel
    let list: [LiveChannel]
    @Environment(AppModel.self) private var model
    @Environment(Router.self) private var router

    var body: some View {
        let favorite = Library.isLiveFavorite(model.store.values, channel)
        Button {
            guard channel.playable else { return }
            router.overlay = .live(LiveTarget(channels: list.filter(\.playable), channel: channel))
        } label: {
            LiveCard(channel: channel, favorite: favorite)
        }
        .buttonStyle(CardButtonStyle())
        .contextMenu {
            if channel.event == nil {
                Button {
                    model.store.setAll(Library.toggleLiveFavorite(model.store.values, channel))
                } label: {
                    Label(favorite ? "Retirer des favoris" : "Favori", systemImage: favorite ? "star.slash" : "star")
                }
            }
        }
    }
}

struct LiveCard: View {
    static let size = CGSize(width: 296, height: 166)

    let channel: LiveChannel
    var favorite = false
    @Environment(\.cardState) private var state

    var body: some View {
        VStack(alignment: .leading, spacing: 12) {
            ZStack {
                Theme.surface
                LiveLogo(channel: channel, size: 34, inset: 26)
            }
            .frame(width: Self.size.width, height: Self.size.height)
            .overlay(alignment: .topTrailing) {
                if favorite {
                    Image(systemName: "star.fill").font(.system(size: 26)).foregroundStyle(Theme.star).padding(12)
                }
            }
            .clipShape(RoundedRectangle(cornerRadius: Theme.Layout.cornerRadius))
            .cardFocusEffect(state)
            VStack(alignment: .leading, spacing: 4) {
                Text(verbatim: channel.name)
                    .font(Theme.body(24, weight: .semibold))
                    .foregroundStyle(state.focused ? Theme.text : Theme.textMuted)
                    .lineLimit(channel.event == nil ? 1 : 2)
                if let event = channel.event { EventLine(event: event) }
            }
            .frame(width: Self.size.width, alignment: .leading)
        }
        .opacity(channel.playable ? 1 : 0.45)
        .accessibilityElement(children: .combine)
        .accessibilityLabel(favorite ? Text("\(channel.name), favori") : Text(verbatim: channel.name))
    }
}

/// Logo d'une chaîne ; sans logo, ou s'il est introuvable, son nom.
struct LiveLogo: View {
    let channel: LiveChannel
    /// Corps du nom.
    let size: CGFloat
    let inset: CGFloat
    /// Logo introuvable.
    @State private var missing: URL?

    var body: some View {
        let logo = channel.logo.flatMap(URL.init(string:))
        if let logo, logo != missing {
            RemoteImage(url: logo, maxPixel: 400, placeholder: .clear, fit: true) { missing = logo }.padding(inset)
        } else if channel.event != nil {
            VStack(spacing: 10) {
                Image(systemName: LiveGenre.sportIcon(channel.catalog)).font(.system(size: size * 1.4)).foregroundStyle(Theme.textMuted)
                name.lineLimit(2)
            }
            .padding(inset * 0.4)
        } else {
            name.lineLimit(3).padding(inset * 0.6)
        }
    }

    private var name: some View {
        Text(verbatim: channel.name)
            .font(Theme.display(size))
            .foregroundStyle(Theme.text.opacity(0.85))
            .multilineTextAlignment(.center)
            .minimumScaleFactor(0.6)
    }
}

/// « En direct », ou l'heure du coup d'envoi, puis la compétition.
private struct EventLine: View {
    let event: LiveChannel.Event
    @Environment(\.locale) private var locale

    var body: some View {
        HStack(spacing: 10) {
            if event.live {
                Text("En direct").foregroundStyle(Theme.accent)
                if let score = event.score { Text(verbatim: score).foregroundStyle(Theme.accent) }
            } else if let start = event.start {
                Text(verbatim: start.formatted((Calendar.current.isDateInToday(start) ? Date.FormatStyle.dateTime : .dateTime.day().month())
                    .hour().minute().locale(locale)))
                    .foregroundStyle(Theme.text)
            }
            if let competition = event.competition { Text(verbatim: competition).foregroundStyle(Theme.textMuted) }
        }
        .font(Theme.body(20))
        .lineLimit(1)
    }
}

extension LiveCatalog {
    func label(_ locale: Locale) -> String {
        if self == .favorites { return String(localized: "Favoris", bundle: L10n.bundle) }
        switch id {
        case "vavoo_france-sport": return String(localized: "France Sport", bundle: L10n.bundle)
        case "vavoo_balkans": return String(localized: "Balkans", bundle: L10n.bundle)
        case "vavoo_arabia": return String(localized: "Pays arabes", bundle: L10n.bundle)
        default: return region.flatMap { locale.localizedString(forRegionCode: $0) } ?? name
        }
    }
}

/// Genres du serveur, donnés en anglais.
enum LiveGenre {
    /// Dessin du sport d'une liste de rencontres, comme sur le site.
    static func sportIcon(_ catalog: String?) -> String {
        switch catalog?.replacing("matches_", with: "").replacing("-", with: "_") {
        case "all": "medal"
        case "football": "soccerball"
        case "basketball": "basketball"
        case "tennis": "tennisball"
        case "baseball": "baseball"
        case "cricket": "cricket.ball"
        case "motorsport", "motor_sports": "flag.checkered"
        case "rugby", "aussie_rules", "afl": "figure.rugby"
        case "american_football": "football"
        case "hockey": "hockey.puck"
        case "badminton": "figure.badminton"
        case "volleyball": "volleyball"
        case "fighting", "fight": "figure.boxing"
        case "cycling": "figure.outdoor.cycle"
        case "handball": "figure.handball"
        default: "sportscourt"
        }
    }

    static func label(_ raw: String) -> Text {
        switch raw {
        case "Sport", "Sports": Text("Sport")
        case "General": Text("Généralistes")
        case "Movies": Text("Cinéma")
        case "Kids": Text("Jeunesse")
        case "Entertainment": Text("Divertissement")
        case "Documentary": Text("Documentaires")
        case "Music": Text("Musique")
        case "News": Text("Info")
        case "Lifestyle": Text("Art de vivre")
        default: Text(verbatim: raw)
        }
    }
}
