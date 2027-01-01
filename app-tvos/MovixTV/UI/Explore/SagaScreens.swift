import SwiftUI

/// Toutes les sagas proposées, avec leur avancement.
struct SagasScreen: View {
    @Environment(AppModel.self) private var model
    @State private var sagas: [Saga]?
    @State private var failed = false

    private let columns = Array(repeating: GridItem(.fixed(Theme.Layout.poster.width), spacing: Theme.Layout.rowSpacing, alignment: .top), count: 8)

    var body: some View {
        ZStack {
            Theme.background.ignoresSafeArea()
            if failed {
                MessageView(title: "Liste injoignable", message: "Vérifie la connexion de l'Apple TV, puis réessaie.",
                            action: "Réessayer") { Task { await load() } }
            } else if let sagas {
                ScrollView(.vertical) {
                    VStack(alignment: .leading, spacing: 48) {
                        ScreenTitle(text: Text("Sagas"))
                        LazyVGrid(columns: columns, alignment: .leading, spacing: 48) {
                            ForEach(sagas) { SagaButton(saga: $0) }
                        }
                        .focusSection()
                    }
                    .padding(.leading, 120)
                    .padding(.vertical, 72)
                }
                .scrollClipDisabled()
            } else {
                ProgressView()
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
                PosterCard(item: MediaItem(id: saga.id, type: .movie, title: saga.name, posterPath: saga.posterPath, backdropPath: nil,
                                           overview: "", rating: nil, year: nil))
                VStack(alignment: .leading, spacing: 4) {
                    Text(verbatim: saga.name).lineLimit(2, reservesSpace: true)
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

/// Une saga : avancement, prochain film à voir, listes, et ses films.
struct SagaScreen: View {
    let saga: Saga

    @Environment(AppModel.self) private var model
    @Environment(Router.self) private var router
    @State private var loaded: Saga?
    @State private var failed = false

    var body: some View {
        let shown = loaded ?? saga
        ZStack(alignment: .topLeading) {
            Theme.background.ignoresSafeArea()
            HeroBackdrop(path: shown.backdropPath)
            ScrollView(.vertical) {
                VStack(alignment: .leading, spacing: 40) {
                    let progress = SagaProgress(shown.films, values: model.store.values)
                    header(shown, progress).padding(.top, 100)
                    buttons(shown, progress)
                    if !shown.films.isEmpty {
                        SagaFilms(films: shown.films, watched: progress.watched)
                    } else if failed {
                        MessageView(title: "Fiche injoignable", message: "Vérifie la connexion de l'Apple TV, puis réessaie.",
                                    action: "Réessayer") { Task { await load() } }
                    }
                }
                .padding(.leading, 168)
                .padding(.trailing, 80)
                .padding(.bottom, 100)
            }
            .scrollClipDisabled()
        }
        .ignoresSafeArea()
        .toolbar(.hidden, for: .navigationBar)
        .task(id: model.catalogRevision) { await load() }
    }

    private func load() async {
        failed = false
        do { loaded = try await model.catalog.saga(saga.id) } catch { failed = loaded == nil }
    }

    private func header(_ saga: Saga, _ progress: SagaProgress) -> some View {
        VStack(alignment: .leading, spacing: 22) {
            Badge(text: "Saga")
            Text(verbatim: saga.name)
                .font(Theme.display(84, extraBold: true))
                .tracking(-84 * 0.02)
                .foregroundStyle(Theme.text)
                .lineLimit(2)
                .minimumScaleFactor(0.6)
                .frame(maxWidth: 1300, alignment: .leading)
            if !saga.films.isEmpty {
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
                    .frame(maxWidth: 900, alignment: .leading)
            }
        }
    }

    private func buttons(_ saga: Saga, _ progress: SagaProgress) -> some View {
        let listed = Library.sagas(model.store.values, .watchlist).contains { $0.id == saga.id }
        let favorite = Library.sagas(model.store.values, .favorites).contains { $0.id == saga.id }
        return HStack(spacing: 24) {
            if let next = progress.next {
                Button {
                    router.play(PlayTarget(request: PlayRequest(type: .movie, tmdbId: next.id), title: next.title, backdropPath: next.backdropPath))
                } label: {
                    Label { Text("Lire \(next.title)").lineLimit(1) } icon: { Image(systemName: "play.fill") }
                }
                .buttonStyle(PillButtonStyle())
            }
            Button { model.store.setAll(Library.toggleSaga(model.store.values, .watchlist, saga)) } label: {
                Label(listed ? "Dans ma liste" : "Ma liste", systemImage: listed ? "checkmark" : "plus")
            }
            .buttonStyle(PillButtonStyle())
            IconAction(title: favorite ? "Retirer des favoris" : "Favori", icon: favorite ? "heart.fill" : "heart") {
                model.store.setAll(Library.toggleSaga(model.store.values, .favorites, saga))
            }
            IconAction(title: "Listes", icon: "bookmark") { router.overlay = .lists(saga.listItem) }
        }
        .focusSection()
    }
}

/// Films d'une saga dans l'ordre de sortie, cochés s'ils sont vus.
struct SagaFilms: View {
    let films: [MediaItem]
    let watched: Set<Int>
    @Environment(Router.self) private var router

    var body: some View {
        ScrollView(.horizontal) {
            LazyHStack(alignment: .top, spacing: Theme.Layout.rowSpacing) {
                ForEach(films, id: \.key) { film in
                    Button { router.open(film) } label: {
                        VStack(alignment: .leading, spacing: 12) {
                            PosterCard(item: film, watched: watched.contains(film.id))
                            Text(verbatim: film.year ?? "—")
                                .font(Theme.body(22, weight: .medium))
                                .foregroundStyle(Theme.textMuted)
                        }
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
}

/// Rangée « saga » de la fiche d'un film.
struct SagaRow: View {
    let saga: Saga
    @Environment(AppModel.self) private var model
    @Environment(Router.self) private var router
    @State private var loaded: Saga?

    var body: some View {
        VStack(alignment: .leading, spacing: 24) {
            RowTitle(text: Text(verbatim: saga.name))
                .padding(.leading, -Theme.Layout.contentLeading)
            if let loaded, loaded.films.count > 1 {
                SagaFilms(films: loaded.films, watched: SagaProgress(loaded.films, values: model.store.values).watched)
            }
            Button { router.path.append(.explore(.saga(loaded ?? saga))) } label: { Label("Voir la saga", systemImage: "square.stack.3d.up") }
                .buttonStyle(PillButtonStyle())
        }
        .focusSection()
        .task(id: saga.id) { loaded = try? await model.catalog.saga(saga.id) }
    }
}
