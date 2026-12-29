import SwiftUI

/// Calendrier des trente prochains jours : épisodes des séries suivies, cinéma, plateformes, nouvelles séries.
struct CalendarScreen: View {
    private enum Scope: CaseIterable, Hashable {
        case all, mine, movies, series

        var label: LocalizedStringKey {
            switch self {
            case .all: "Tout"
            case .mine: "Mes titres"
            case .movies: "Films"
            case .series: "Séries"
            }
        }

        func keeps(_ event: CalendarEvent) -> Bool {
            switch self {
            case .all: true
            case .mine: event.mine
            case .movies: event.item.type == .movie
            case .series: event.item.type == .tv
            }
        }
    }

    @Environment(AppModel.self) private var model
    @Environment(Router.self) private var router
    @State private var scope = Scope.all
    @State private var lists: [[CalendarEvent]] = []
    @State private var state = LoadState.loading

    private enum LoadState { case loading, done, failed }

    private var window: (from: String, to: String) {
        (RowSpec.isoDay(Date()), RowSpec.isoDay(Date().addingTimeInterval(Double(ReleaseCalendar.days) * 86_400)))
    }

    var body: some View {
        let days = ReleaseCalendar.merge(lists.map { $0.filter(scope.keeps) }, from: window.from, to: window.to)
        ZStack {
            Theme.background.ignoresSafeArea()
            ScrollView(.vertical) {
                LazyVStack(alignment: .leading, spacing: 40) {
                    ScreenTitle(text: Text("Calendrier"))
                    HStack(spacing: 16) {
                        ForEach(Scope.allCases, id: \.self) { value in
                            Button { scope = value } label: { Text(value.label) }.buttonStyle(PillButtonStyle(selected: value == scope))
                        }
                    }
                    .focusSection()
                    if days.isEmpty {
                        switch state {
                        case .loading: ProgressView().frame(maxWidth: .infinity, minHeight: 400)
                        case .failed:
                            MessageView(title: "Calendrier injoignable", message: "Vérifie la connexion de l'Apple TV, puis réessaie.",
                                        action: "Réessayer") { Task { await load() } }
                        case .done:
                            Text("Rien de prévu dans les trente prochains jours.")
                                .font(Theme.body(30))
                                .foregroundStyle(Theme.textMuted)
                        }
                    }
                    ForEach(days, id: \.day) { day, events in
                        VStack(alignment: .leading, spacing: 16) {
                            Text(verbatim: ReleaseCalendar.label(day, locale: model.language.locale))
                                .font(Theme.display(34))
                                .foregroundStyle(day == window.from ? Theme.accent : Theme.text)
                            ScrollView(.horizontal) {
                                LazyHStack(alignment: .top, spacing: Theme.Layout.rowSpacing) {
                                    ForEach(events) { event in
                                        Button { router.open(event.item) } label: { CalendarCard(event: event) }
                                            .buttonStyle(CardButtonStyle())
                                            .titleMenu(event.item)
                                    }
                                }
                                .padding(.vertical, 20)
                            }
                            .scrollClipDisabled()
                        }
                        .focusSection()
                    }
                }
                .padding(.leading, 120)
                .padding(.vertical, 72)
            }
            .scrollClipDisabled()
        }
        .ignoresSafeArea()
        .toolbar(.hidden, for: .navigationBar)
        .task(id: model.catalogRevision) { await load() }
    }

    private func load() async {
        state = .loading
        let (from, to) = window
        async let episodes = model.catalog.upcomingEpisodes(model.followedShows, from: from, to: to)
        let followed = Set((model.entries(.watchlist) + model.entries(.favorites)).map { "\($0.type):\($0.id)" })
        do {
            let releases = try await model.catalog.releases(from: from, to: to).map { list in
                list.map { event in
                    var event = event
                    event.mine = followed.contains(event.item.key)
                    return event
                }
            }
            let mine = await episodes
            guard !Task.isCancelled else { return }
            lists = [mine] + releases
            state = .done
        } catch {
            let mine = await episodes
            guard !Task.isCancelled else { return }
            lists = [mine]
            state = mine.isEmpty ? .failed : .done
        }
    }
}

private struct CalendarCard: View {
    let event: CalendarEvent
    @Environment(AppModel.self) private var model
    @Environment(\.cardState) private var state

    var body: some View {
        VStack(alignment: .leading, spacing: 12) {
            PosterCard(item: event.item)
                .overlay(alignment: .topTrailing) {
                    if event.mine {
                        Image(systemName: "bookmark.fill").foregroundStyle(Theme.accent).padding(10)
                            .accessibilityLabel(Text("Mes titres"))
                    }
                }
            VStack(alignment: .leading, spacing: 4) {
                Text(verbatim: event.item.title).foregroundStyle(Theme.text)
                detail.foregroundStyle(Theme.textMuted)
            }
            .font(Theme.body(22, weight: .medium))
            .lineLimit(1)
            .frame(width: Theme.Layout.poster.width, alignment: .leading)
            .offset(y: state.focused ? 14 : 0)
        }
    }

    private var detail: Text {
        switch event.kind {
        case .cinema: Text("Au cinéma")
        case .digital: Text("En numérique")
        case .series: Text("Nouvelle série")
        case .episode(let season, let number, _): Text("S\(season) É\(number)")
        }
    }
}

extension AppModel {
    /// Séries dont les prochains épisodes intéressent : listes, reprises et alertes.
    var followedShows: [Int] {
        var seen = Set<Int>()
        let listed = [Shelf.watchlist, .favorites].flatMap { Library.entries(store.values, $0, .tv).map(\.id) }
        let watching = continueWatching.filter { $0.type == .tv }.map(\.id)
        return Array((watching + listed + Library.alerts(store.values).map(\.showId)).filter { seen.insert($0).inserted }.prefix(60))
    }

    func hasAlert(_ show: MediaItem, season: Int, episode: Int) -> Bool {
        let id = Library.alertId(show.id, season, episode)
        return Library.alerts(store.values).contains { $0.id == id }
    }

    func toggleAlert(_ show: MediaItem, season: Int, episode: Episode) {
        guard let day = episode.airDate else { return }
        store.setAll(Library.toggleAlert(store.values, show: show, season: season, episode: episode, airDate: day))
    }
}

/// Alertes du jour, montrées quelques secondes en haut de l'écran.
struct AlertBanner: ViewModifier {
    @Environment(AppModel.self) private var model
    let active: Bool
    @State private var shown: [EpisodeAlert] = []

    func body(content: Content) -> some View {
        content
            .overlay(alignment: .top) {
                if active, let first = shown.first {
                    Label {
                        if shown.count > 1 {
                            Text("\(first.showName) S\(first.season) É\(first.episode) et \(shown.count - 1) autres sorties aujourd'hui")
                        } else {
                            Text("\(first.showName) S\(first.season) É\(first.episode) sort aujourd'hui")
                        }
                    } icon: { Image(systemName: "bell.fill").foregroundStyle(Theme.accent) }
                    .font(Theme.body(28, weight: .semibold))
                    .foregroundStyle(Theme.text)
                    .padding(.horizontal, 36)
                    .frame(height: 80)
                    .background(Capsule().fill(Theme.surface))
                    .padding(.top, 48)
                    .transition(.move(edge: .top).combined(with: .opacity))
                }
            }
            // Relu quand la synchro apporte les alertes posées sur le site.
            .task(id: "\(active)|\(model.store[Library.alertsKey] ?? "")") {
                guard active, shown.isEmpty else { return }
                let (due, changes) = Library.dueAlerts(model.store.values)
                model.store.setAll(changes)
                guard !due.isEmpty else { return }
                Task {
                    withAnimation { shown = due }
                    try? await Task.sleep(for: .seconds(8))
                    withAnimation { shown = [] }
                }
            }
    }
}
