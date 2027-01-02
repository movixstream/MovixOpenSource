import SwiftUI

/// Toutes les sagas proposées, avec leur avancement.
struct SagasScreen: View {
    @Environment(AppModel.self) private var model
    @State private var sagas: [Saga]?
    @State private var failed = false

    var body: some View {
        ZStack {
            Theme.background.ignoresSafeArea()
            if failed || sagas != nil {
                ScrollView(.vertical) {
                    VStack(alignment: .leading, spacing: 28) {
                        ScreenTitle(text: Text("Sagas"))
                        if let sagas, sagas.isEmpty {
                            NothingForProfile()
                        } else if let sagas {
                            LazyVGrid(columns: Theme.Layout.posterColumns, alignment: .leading, spacing: Theme.Layout.gridSpacing) {
                                ForEach(sagas) { SagaButton(saga: $0) }
                            }
                            .focusSection()
                        } else {
                            LoadFailure("Liste injoignable") { Task { await load() } }
                        }
                    }
                    .padding(.leading, Theme.Layout.pageLeading)
                    .padding(.vertical, 72)
                }
                .scrollClipDisabled()
            } else {
                Waiting()
            }
        }
        .ignoresSafeArea()
        .toolbar(.hidden, for: .navigationBar)
        .task(id: model.catalogRevision) { await load() }
    }

    private func load() async {
        failed = false
        do { sagas = try await model.catalog.sagas() } catch { failed = sagas == nil && !Task.isCancelled }
    }
}

/// Affiche d'une saga : son nom et les films vus.
struct SagaButton: View {
    let saga: Saga
    @Environment(AppModel.self) private var model
    @Environment(Router.self) private var router

    var body: some View {
        Button { router.path.append(.explore(.saga(saga))) } label: {
            VStack(alignment: .leading, spacing: 12) {
                PosterCard(item: saga.poster)
                VStack(alignment: .leading, spacing: 4) {
                    Text(verbatim: saga.title).font(Theme.body(24, weight: .semibold)).lineLimit(2)
                    if !saga.films.isEmpty {
                        let progress = SagaProgress(saga.films, values: model.store.values)
                        Text("\(progress.watched.count) / \(saga.films.count) vus").foregroundStyle(Theme.textMuted)
                    }
                }
                .font(Theme.body(22, weight: .medium))
                .foregroundStyle(Theme.text)
                .frame(width: Theme.Layout.poster.width, alignment: .leading)
            }
        }
        .buttonStyle(CardButtonStyle())
    }
}

extension Saga {
    /// Son affiche, dessinée comme celle d'un titre.
    var poster: MediaItem {
        MediaItem(id: id, type: .movie, title: title, posterPath: posterPath, backdropPath: nil, overview: "", rating: nil, year: nil)
    }
}

/// Une saga : avancement, prochain film à voir, listes, et ses films.
struct SagaScreen: View {
    let saga: Saga

    @Environment(AppModel.self) private var model
    @Environment(Router.self) private var router
    @State private var loaded: Saga?
    @State private var runtimes: [Int: Int] = [:]
    private enum Choice { case play, list }
    @FocusState private var button: Choice?
    @State private var failed = false

    var body: some View {
        let shown = loaded ?? saga
        ZStack(alignment: .topLeading) {
            Theme.background.ignoresSafeArea()
            ScrollView(.vertical) {
                VStack(alignment: .leading, spacing: 40) {
                    let progress = SagaProgress(shown.films, values: model.store.values)
                    header(shown, progress).padding(.top, 100)
                    buttons(shown, progress)
                    if !shown.films.isEmpty {
                        SagaFilms(films: shown.films, progress: progress, runtimes: runtimes)
                    } else if failed {
                        LoadFailure("Fiche injoignable") { Task { await load() } }
                    } else if loaded != nil {
                        NothingForProfile()
                    }
                }
                .padding(.leading, 168)
                .padding(.trailing, Theme.Layout.pageTrailing)
                .padding(.bottom, 100)
                .cornerBackdrop(shown.backdropPath)
            }
            .scrollClipDisabled()
        }
        .ignoresSafeArea()
        .toolbar(.hidden, for: .navigationBar)
        // « Regarder », sinon « À voir ».
        .opensOnCard(loaded.map { SagaProgress($0.films, values: model.store.values).next == nil ? Choice.list : .play }, $button)
        .task(id: model.catalogRevision) { await load() }
    }

    private func load() async {
        failed = false
        do {
            let found = try await model.catalog.saga(saga.id)
            loaded = found
            runtimes = await model.catalog.runtimes(of: found)
        } catch { failed = loaded == nil }
    }

    /// « 8 films   2001 – 2011   19 h 39 au total   ★ 7,8 en moyenne », comme le site.
    private func facts(_ saga: Saga) -> some View {
        let facts = SagaFacts(saga.films), runtime = runtimes.values.reduce(0, +)
        return HStack(spacing: 28) {
            Text("^[\(saga.films.count) film](inflect: true)")
            if let years = facts.years { Text(verbatim: years) }
            if runtime > 0 { Text("\(Format.duration(minutes: runtime)) au total") }
            if let rating = facts.rating {
                HStack(spacing: 6) {
                    Image(systemName: "star.fill").font(.system(size: 22))
                    Text("\(Format.rating(rating, locale: model.language.locale)) en moyenne")
                }
            }
        }
        .font(Theme.body(27, weight: .medium))
        .foregroundStyle(Theme.textMuted)
        .lineLimit(1)
    }

    private func header(_ saga: Saga, _ progress: SagaProgress) -> some View {
        VStack(alignment: .leading, spacing: 22) {
            Badge(text: "Saga")
            Text(verbatim: saga.title)
                .font(Theme.display(84, extraBold: true))
                .tracking(-84 * 0.02)
                .foregroundStyle(Theme.text)
                .lineLimit(2)
                .frame(maxWidth: 1300, alignment: .leading)
            if !saga.films.isEmpty {
                facts(saga)
                Text("\(progress.watched.count) / \(saga.films.count) vus")
                    .font(Theme.body(27, weight: .medium))
                    .foregroundStyle(Theme.textMuted)
                ProgressBar(ratio: Double(progress.watched.count) / Double(saga.films.count)).frame(width: 420)
            }
            if !saga.overview.isEmpty {
                Text(verbatim: saga.overview)
                    .font(Theme.body(27))
                    .foregroundStyle(Theme.text.opacity(0.85))
                    .lineLimit(3)
                    .frame(maxWidth: 920, alignment: .leading)
            }
        }
    }

    private func buttons(_ saga: Saga, _ progress: SagaProgress) -> some View {
        let listed = Library.sagas(model.store.values, .watchlist).contains { $0.id == saga.id }
        let favorite = Library.sagas(model.store.values, .favorites).contains { $0.id == saga.id }
        let inList = model.customLists.contains { $0.items.contains { $0.id == saga.listItem.id && $0.type == saga.listItem.type } }
        return HStack(spacing: Theme.Layout.buttonSpacing) {
            if let next = progress.next {
                Button {
                    router.play(PlayTarget(request: PlayRequest(type: .movie, tmdbId: next.id), title: next.title, backdropPath: next.backdropPath))
                } label: {
                    Label { Text("Regarder \(next.title)").lineLimit(1) } icon: { Image(systemName: "play.fill") }
                }
                .buttonStyle(PillButtonStyle())
                .focused($button, equals: .play)
            }
            Button { model.store.setAll(Library.toggleSaga(model.store.values, .watchlist, saga)) } label: {
                Label(listed ? "Retirer de « À voir »" : "À voir", systemImage: listed ? "checkmark" : "plus")
            }
            .buttonStyle(PillButtonStyle())
            .focused($button, equals: .list)
            IconAction(title: favorite ? "Retirer des favoris" : "Favori", icon: favorite ? "heart.fill" : "heart") {
                model.store.setAll(Library.toggleSaga(model.store.values, .favorites, saga))
            }
            IconAction(title: "Listes", icon: inList ? "bookmark.fill" : "bookmark") { router.overlay = .lists(saga.listItem) }
        }
        .focusSection()
    }
}

/// Films d'une saga dans l'ordre de sortie : cochés s'ils sont vus, et le prochain à voir.
struct SagaFilms: View {
    let films: [MediaItem]
    let progress: SagaProgress
    var runtimes: [Int: Int] = [:]
    /// Film de la fiche ouverte.
    var current: Int?
    @Environment(Router.self) private var router
    @Environment(\.locale) private var locale

    var body: some View {
        ScrollView(.horizontal) {
            LazyHStack(alignment: .top, spacing: Theme.Layout.rowSpacing) {
                ForEach(films, id: \.key) { film in
                    Button { router.open(film) } label: {
                        VStack(alignment: .leading, spacing: 12) {
                            PosterCard(item: film, watched: progress.watched.contains(film.id), next: film.id == progress.next?.id, current: film.id == current)
                            VStack(alignment: .leading, spacing: 4) {
                                Text(verbatim: film.title).font(Theme.body(22, weight: .medium)).foregroundStyle(Theme.text)
                                Text(verbatim: facts(film)).font(Theme.body(20)).foregroundStyle(Theme.textMuted)
                                if let rating = film.rating {
                                    Text(verbatim: "★ \(Format.rating(rating, locale: locale))").font(Theme.body(20)).foregroundStyle(Theme.textMuted)
                                }
                            }
                            .lineLimit(1)
                        }
                        .frame(width: Theme.Layout.poster.width, alignment: .leading)
                    }
                    .buttonStyle(CardButtonStyle())
                    .titleMenu(film)
                }
            }
            .padding(.vertical, 20)
        }
        .scrollClipDisabled()
        .focusSection()
    }

    /// « 2001 · 2 h 32 ».
    private func facts(_ film: MediaItem) -> String {
        let facts = [film.year, runtimes[film.id].map { Format.duration(minutes: $0) }].compactMap { $0 }
        return facts.isEmpty ? "—" : facts.joined(separator: " · ")
    }
}

/// Rangée « saga » de la fiche d'un film.
struct SagaRow: View {
    let saga: Saga
    /// Film de la fiche.
    let current: Int
    @Environment(AppModel.self) private var model
    @Environment(Router.self) private var router
    @State private var loaded: Saga?

    var body: some View {
        VStack(alignment: .leading, spacing: Theme.Layout.rowTitleSpacing) {
            let progress = loaded.map { SagaProgress($0.films, values: model.store.values) }
            HStack(alignment: .firstTextBaseline, spacing: 24) {
                RowTitle(text: Text(verbatim: saga.title))
                    .padding(.leading, -Theme.Layout.contentLeading)
                if let loaded, let progress, !loaded.films.isEmpty {
                    Text("\(progress.watched.count) / \(loaded.films.count) vus")
                        .font(Theme.body(27, weight: .medium))
                        .foregroundStyle(Theme.textMuted)
                }
            }
            if let loaded, let progress, loaded.films.count > 1 {
                SagaFilms(films: loaded.films, progress: progress, current: current)
            }
            Button { router.path.append(.explore(.saga(loaded ?? saga))) } label: { Label("Voir la saga", systemImage: "square.stack.3d.up") }
                .buttonStyle(PillButtonStyle())
        }
        .focusSection()
        .task(id: saga.id) { loaded = try? await model.catalog.saga(saga.id) }
    }
}
