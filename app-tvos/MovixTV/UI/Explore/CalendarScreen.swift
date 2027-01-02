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
    /// Une source n'a pas répondu : il manque ses lignes.
    @State private var partial = false
    @FocusState private var tab: Scope?

    private enum LoadState { case loading, done, failed }

    private var window: (from: String, to: String) {
        (RowSpec.isoDay(Date()), RowSpec.isoDay(Date().addingTimeInterval(Double(ReleaseCalendar.days) * 86_400)))
    }

    var body: some View {
        let days = ReleaseCalendar.merge(lists.map { $0.filter(scope.keeps) }, from: window.from, to: window.to)
        ZStack {
            Theme.background.ignoresSafeArea()
            ScrollView(.vertical) {
                LazyVStack(alignment: .leading, spacing: 28) {
                    ScreenTitle(text: Text("Calendrier"))
                    HStack(spacing: Theme.Layout.choiceSpacing) {
                        ForEach(Scope.allCases, id: \.self) { value in
                            Button { scope = value } label: { Text(value.label) }.buttonStyle(PillButtonStyle(selected: value == scope, compact: true))
                                .focused($tab, equals: value)
                        }
                    }
                    .focusSection()
                    .padding(.bottom, 16)
                    if partial {
                        Text("Certaines sorties n'ont pas pu être chargées.").font(Theme.body(26)).foregroundStyle(Theme.textMuted)
                    }
                    if days.isEmpty {
                        switch state {
                        case .loading: Waiting()
                        case .failed:
                            LoadFailure("Calendrier injoignable") { Task { await load() } }
                        case .done:
                            Text(lists.allSatisfy(\.isEmpty) ? "Rien de prévu dans les trente prochains jours." : "Rien à afficher avec ces filtres.")
                                .font(Theme.body(30))
                                .foregroundStyle(Theme.textMuted)
                        }
                    }
                    ForEach(days, id: \.day) { day, events in
                        VStack(alignment: .leading, spacing: 16) {
                            (day == window.from ? Text("Aujourd'hui") : Text(verbatim: ReleaseCalendar.label(day, locale: model.language.locale)))
                                .font(Theme.body(30, weight: .semibold))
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
                .padding(.leading, Theme.Layout.pageLeading)
                .padding(.vertical, 72)
            }
            .scrollClipDisabled()
        }
        .ignoresSafeArea()
        .toolbar(.hidden, for: .navigationBar)
        .opensOnTab(scope, $tab, failed: state == .failed, loaded: state == .done)
        .task(id: model.catalogRevision) { await load() }
    }

    private func load() async {
        (state, partial) = (.loading, false)
        let (from, to) = window
        let shows = model.followedShows
        async let episodes = model.catalog.upcomingEpisodes(shows, from: from, to: to)
        do {
            let releases = try await model.catalog.releases(from: from, to: to).map(marked)
            let mine = await episodes
            guard !Task.isCancelled else { return }
            lists = [mine] + releases
            state = .done
            await loadMore(shows, from: from, to: to)
        } catch {
            let mine = await episodes
            guard !Task.isCancelled else { return }
            lists = [mine]
            guard !mine.isEmpty else { return state = .failed }
            // Les épisodes suivis suffisent ; la page dit qu'il manque le reste.
            (state, partial) = (.done, true)
            await loadMore(shows, from: from, to: to)
        }
    }

    /// Le plus long, une fois la page déjà montrée : alertes, animés et séries populaires non suivies.
    private func loadMore(_ shows: [Int], from: String, to: String) async {
        let alerted = await model.catalog.alertedEpisodes(Library.alerts(model.store.values), from: from, to: to)
        let movies = await model.catalog.alertedMovies(model.store[ReleaseAlerts.moviesKey], from: from, to: to)
        guard !Task.isCancelled else { return }
        lists.append(alerted)
        // En premier : la sortie attendue passe avant une autre sortie du même film.
        lists.insert(movies, at: 0)
        let planned = await model.movix.animePlanning(from: Date(), to: Date().addingTimeInterval(Double(ReleaseCalendar.days) * 86_400))
        let animes = await marked(model.catalog.animeReleases(planned ?? [], from: from, to: to))
        guard !Task.isCancelled else { return }
        lists.append(animes)
        if planned == nil { partial = true }
        let found = await model.catalog.airingShows(from: from, to: to)
        guard !Task.isCancelled else { return }
        if found.partial { partial = true }
        let others = found.shows.filter { !shows.contains($0) }
        let airing = await model.catalog.upcomingEpisodes(others, from: from, to: to, mine: false)
        guard !Task.isCancelled else { return }
        lists.append(airing)
    }

    /// Titres d'« À voir » : en tête de leur jour.
    private func marked(_ events: [CalendarEvent]) -> [CalendarEvent] {
        let followed = Set(model.entries(.watchlist).map { "\($0.type):\($0.id)" })
        return events.map { event in
            var event = event
            event.mine = followed.contains(event.item.key)
            return event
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
            .minimumScaleFactor(0.75)
            .frame(width: Theme.Layout.poster.width, alignment: .leading)
            .offset(y: state.focused ? 14 : 0)
        }
    }

    private var detail: Text {
        switch event.kind {
        case .cinema: Text("Sortie cinéma")
        case .digital: Text("Sortie numérique")
        case .series: Text("Nouvelle série")
        case .episode(let season, let number, _, let last?) where last > number:
            Text("S\(season) É\(number)–É\(last)")
        case .episode(let season, let number, _, _): Text("S\(season) É\(number)")
        case .anime(_, let note, let time, let label):
            switch note {
            case .delayed: Text("Reporté") + Text(verbatim: " · \(label)")
            case .estimated: Text("Prévu") + Text(verbatim: " · \([time, label].compactMap { $0 }.joined(separator: " · "))")
            case nil: Text(verbatim: [time, label].compactMap { $0 }.joined(separator: " · "))
            }
        }
    }
}

extension AppModel {
    /// Séries dont les prochains épisodes intéressent : listes, reprises et alertes.
    var followedShows: [Int] {
        Library.followedShows(store.values, watching: continueWatching.filter { $0.type == .tv }.map(\.id))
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

extension View {
    /// Message bref, en haut et au milieu de l'écran.
    func topNotice() -> some View {
        font(Theme.body(28, weight: .semibold))
            .foregroundStyle(Theme.text)
            .padding(.horizontal, 36)
            .frame(height: 80)
            .background(Capsule().fill(Theme.surface))
            .padding(.top, 48)
            .transition(.move(edge: .top).combined(with: .opacity))
    }
}

/// Alertes du jour, montrées quelques secondes en haut de l'écran.
struct AlertBanner: ViewModifier {
    @Environment(AppModel.self) private var model
    let active: Bool
    @State private var shown: [DueAlert] = []
    /// Changement de jour, pour une télé laissée allumée.
    @State private var day = 0

    func body(content: Content) -> some View {
        content
            .overlay(alignment: .top) {
                if active, let first = shown.first {
                    Label {
                        switch shown.count {
                        case 1: text(first)
                        case 2: text(first) + Text(", et une autre sortie")
                        default: text(first) + Text(", et \(shown.count - 1) autres sorties")
                        }
                    } icon: { Image(systemName: "bell.fill").foregroundStyle(Theme.accent) }
                    .topNotice()
                }
            }
            // Relu quand la synchro apporte les alertes posées sur le site.
            .onReceive(NotificationCenter.default.publisher(for: .NSCalendarDayChanged).receive(on: DispatchQueue.main)) { _ in day += 1 }
            .task(id: "\(active)|\(day)|\(model.store[Library.alertsKey] ?? "")|\(model.store[ReleaseAlerts.moviesKey] ?? "")") {
                guard active, shown.isEmpty else { return }
                // Dans sa propre tâche : une date changée relance celle-ci.
                let fresh = await Task { await model.refreshAlertDates() }.value
                let (due, changes) = Library.dueAlerts(model.store.values, fresh: fresh)
                model.store.setAll(changes)
                guard !due.isEmpty else { return }
                Task {
                    withAnimation { shown = due }
                    try? await Task.sleep(for: .seconds(8))
                    withAnimation { shown = [] }
                }
            }
    }

    private func text(_ alert: DueAlert) -> Text {
        let out = ReleaseCalendar.outOn(alert.airDate)
        return switch alert.release {
        case .home: Text("\(alert.title) \(out) à la maison")
        case .cinema: Text("\(alert.title) \(out) au cinéma")
        case nil: Text("\(alert.title) S\(alert.season ?? 1) É\(alert.episode ?? 1) \(out)")
        }
    }
}
