import SwiftUI

/// TV en direct : une liste par pays (et par sport avec une clé VIP), genres, recherche et chaînes favorites.
struct LiveScreen: View {
    @Environment(AppModel.self) private var model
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

    private let columns = Array(repeating: GridItem(.fixed(LiveCard.size.width), spacing: 28, alignment: .top), count: 5)

    private struct LoadKey: Hashable {
        var catalog: LiveCatalog?
        var attempt: Int
    }

    var body: some View {
        if model.accounts.ageLimit != 0 {
            MessageView(title: "Pas pour ce profil", message: "La TV en direct n'a pas de restriction d'âge : elle est masquée pour les profils limités.")
        } else {
            layout
        }
    }

    private var layout: some View {
        let all = channels ?? []
        let genres = Dictionary(grouping: all.compactMap(\.genre), by: { $0 }).sorted { ($0.value.count, $1.key) > ($1.value.count, $0.key) }.map(\.key)
        let shown = LiveTv.search(genre == nil ? all : all.filter { $0.genre == genre }, query)
        let plain = genre == nil && query.isEmpty
        let favorites = plain ? shown.filter { Library.isLiveFavorite(model.store.values, $0) } : []
        return ScrollView(.vertical) {
            LazyVStack(alignment: .leading, spacing: 32) {
                HStack(alignment: .center) {
                    ScreenTitle(text: Text("TV en direct"))
                    Spacer()
                    if !all.isEmpty {
                        TextField("Chercher une chaîne", text: $query)
                            .font(Theme.body(28))
                            .frame(width: 520)
                    }
                }
                .focusSection()
                pills(catalogs.map { entry in (AnyHashable(entry), Text(verbatim: entry.label(model.language.locale)), entry == catalog) }, main: true) { index in
                    open(catalogs[index])
                }
                if genres.count > 1 {
                    pills([(AnyHashable(""), Text("Tout"), genre == nil)] + genres.map { (AnyHashable($0), LiveGenre.label($0), genre == $0) }) { index in
                        genre = index == 0 ? nil : genres[index - 1]
                    }
                }
                if failed {
                    MessageView(title: "Chaînes injoignables", message: "Vérifie la connexion de l'Apple TV, puis réessaie.", action: "Réessayer") { attempt += 1 }
                } else if channels == nil {
                    ProgressView().frame(maxWidth: .infinity, minHeight: 400)
                } else if shown.isEmpty {
                    Text(catalog?.isEvents == true ? "Aucune rencontre pour l'instant." : "Aucune chaîne.")
                        .font(Theme.body(30))
                        .foregroundStyle(Theme.textMuted)
                }
                if !favorites.isEmpty {
                    RowTitle(text: Text("Favoris"))
                    grid(favorites, in: shown)
                    RowTitle(text: Text("Toutes les chaînes"))
                }
                if !shown.isEmpty { grid(shown, in: shown) }
            }
            .padding(.leading, Theme.Layout.contentLeading)
            .padding(.trailing, 80)
            .padding(.top, 72)
            .padding(.bottom, 120)
        }
        .scrollClipDisabled()
        .claimRootFocus(on: catalogs.isEmpty)
        .task(id: "\(attempt)|\(model.vip.activeKey != nil)") { await loadCatalogs() }
        .task(id: LoadKey(catalog: catalog, attempt: attempt)) { await loadChannels() }
    }

    private func grid(_ channels: [LiveChannel], in list: [LiveChannel]) -> some View {
        LazyVGrid(columns: columns, alignment: .leading, spacing: 40) {
            ForEach(channels) { channel in LiveCardButton(channel: channel, list: list, catalog: catalog) }
        }
        .focusSection()
    }

    private func pills(_ entries: [(id: AnyHashable, label: Text, selected: Bool)], main: Bool = false, choose: @escaping (Int) -> Void) -> some View {
        ScrollView(.horizontal) {
            HStack(spacing: 16) {
                ForEach(Array(entries.enumerated()), id: \.element.id) { index, entry in
                    Button { choose(index) } label: { entry.label }
                        .buttonStyle(PillButtonStyle(selected: entry.selected))
                        .prefersRootFocus(main && entry.selected, in: rootFocus)
                }
            }
            .padding(.vertical, 12)
        }
        .scrollClipDisabled()
        .focusSection()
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
            if catalog.map(found.contains) != true {
                let home = model.language.locale.language.languageCode?.identifier == "en" ? "vavoo_united-kingdom" : "vavoo_france"
                channels = nil
                catalog = found.first { $0.id == lastCatalog } ?? found.first { $0.id == home } ?? found.first
            }
            if found.isEmpty { failed = true }
        } catch {
            if !Task.isCancelled { failed = true }
        }
    }

    private func loadChannels() async {
        guard let catalog else { return }
        do {
            let found = try await model.movix.liveChannels(catalog)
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
    let catalog: LiveCatalog?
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
                    model.store.setAll(Library.toggleLiveFavorite(model.store.values, channel, catalog: catalog?.id))
                } label: {
                    Label(favorite ? "Retirer des favoris" : "Favori", systemImage: favorite ? "star.slash" : "star")
                }
            }
        }
    }
}

struct LiveCard: View {
    static let size = CGSize(width: 310, height: 174)

    let channel: LiveChannel
    var favorite = false
    @Environment(\.cardState) private var state

    var body: some View {
        VStack(alignment: .leading, spacing: 12) {
            ZStack {
                Theme.surface
                if let logo = channel.logo.flatMap(URL.init(string:)) {
                    RemoteImage(url: logo, maxPixel: 400, placeholder: .clear, fit: true).padding(26)
                } else {
                    Image(systemName: channel.event == nil ? "tv" : "sportscourt").font(.system(size: 48)).foregroundStyle(Theme.textMuted)
                }
            }
            .frame(width: Self.size.width, height: Self.size.height)
            .overlay(alignment: .topTrailing) {
                if favorite {
                    Image(systemName: "star.fill").font(.system(size: 22)).foregroundStyle(Theme.accent).padding(14)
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

/// « En direct », ou l'heure du coup d'envoi, puis la compétition.
private struct EventLine: View {
    let event: LiveChannel.Event
    @Environment(\.locale) private var locale

    var body: some View {
        HStack(spacing: 10) {
            if event.live {
                Text("En direct").foregroundStyle(Theme.accent)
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
        region.flatMap { locale.localizedString(forRegionCode: $0) } ?? name
    }
}

/// Genres du serveur, donnés en anglais.
enum LiveGenre {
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
