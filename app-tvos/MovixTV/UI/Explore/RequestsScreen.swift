import SwiftUI

/// Titres demandés par les membres, et l'état de ses propres demandes.
struct RequestsScreen: View {
    @Environment(AppModel.self) private var model
    @Environment(Router.self) private var router
    @State private var scope = RequestFeed.Scope.all
    @State private var filter = RequestFilter()
    @State private var feed = RequestFeed()
    @State private var attempt = 0
    @FocusState private var tab: AnyHashable?

    /// Sans compte, la première ligne est celle des tris.
    private var chosenTab: AnyHashable { model.accounts.account == nil ? AnyHashable(filter.sort) : AnyHashable(scope) }

    private var query: RequestFeed.Query {
        RequestFeed.Query(scope: scope, filter: scope == .all ? filter : RequestFilter(), profile: model.accounts.account?.profileId, attempt: attempt)
    }

    var body: some View {
        ZStack {
            Theme.background.ignoresSafeArea()
            ScrollView(.vertical) {
                VStack(alignment: .leading, spacing: 28) {
                    ScreenTitle(text: Text("Demandes"))
                    HStack(spacing: 32) {
                        if model.accounts.account != nil {
                            pills([RequestFeed.Scope.all, .made, .voted], $scope) {
                                switch $0 {
                                case .all: Text("Toutes")
                                case .made: Text("Mes demandes")
                                case .voted: Text("Mes votes")
                                }
                            }
                        }
                        if scope == .all {
                            pills(RequestFilter.Sort.allCases, $filter.sort) { $0 == .votes ? Text("Les plus demandées") : Text("Les plus récentes") }
                        }
                    }
                    .focusSection()
                    if scope == .all {
                        pills([nil] + TitleRequest.Status.allCases.map(Optional.some), $filter.status) { $0.map { Text($0.label) } ?? Text("Tous les statuts") }
                            .focusSection()
                    }
                    content.padding(.top, 16)
                }
                .padding(.leading, Theme.Layout.pageLeading)
                .padding(.trailing, Theme.Layout.pageTrailing)
                .padding(.vertical, 72)
                .frame(maxWidth: .infinity, alignment: .leading)
            }
            .scrollClipDisabled()
        }
        .ignoresSafeArea()
        .toolbar(.hidden, for: .navigationBar)
        .opensOnTab(chosenTab, $tab, failed: feed.failed, loaded: feed.items != nil)
        .onChange(of: model.accounts.account == nil) { scope = .all }
        .task(id: query) { await feed.load(query, from: model.accounts) }
    }

    @ViewBuilder
    private var content: some View {
        if feed.failed {
            LoadFailure("Demandes injoignables", movix: true) { attempt += 1 }
        } else if let requests = feed.items {
            if requests.isEmpty {
                Text(scope == .all && filter.status != nil ? "Aucune demande ne correspond à ce filtre." : "Aucune demande. Une demande se fait sur le site Movix.").font(Theme.body(28)).foregroundStyle(Theme.textMuted)
            } else {
                LazyVGrid(columns: Theme.Layout.posterColumns, alignment: .leading, spacing: Theme.Layout.gridSpacing) {
                    ForEach(Array(requests.enumerated()), id: \.element.id) { index, request in
                        Button { router.path.append(.explore(.request(request))) } label: { RequestCard(request: request) }
                            .buttonStyle(CardButtonStyle())
                            .onAppear { if index >= requests.count - 8 { Task { await feed.more(from: model.accounts) } } }
                    }
                }
                .focusSection()
                if feed.hasMore { ProgressView().frame(maxWidth: .infinity) }
            }
        } else {
            Waiting()
        }
    }

    private func pills<Value: Hashable>(_ values: [Value], _ selection: Binding<Value>, label: @escaping (Value) -> Text) -> some View {
        HStack(spacing: Theme.Layout.choiceSpacing) {
            ForEach(values, id: \.self) { value in
                Button { selection.wrappedValue = value } label: { label(value) }.buttonStyle(PillButtonStyle(selected: value == selection.wrappedValue, compact: true))
                    .focused($tab, equals: AnyHashable(value))
            }
        }
    }
}

/// Le serveur ne rend que l'identifiant : l'affiche et le titre viennent de TMDB.
private struct RequestCard: View {
    let request: TitleRequest
    @Environment(AppModel.self) private var model
    @Environment(\.cardState) private var state
    @State private var item: MediaItem?

    var body: some View {
        VStack(alignment: .leading, spacing: 14) {
            PosterCard(item: item ?? request.card())
            VStack(alignment: .leading, spacing: 10) {
                StatusBadge(status: request.status, size: 20)
                HStack(spacing: 14) {
                    HStack(spacing: 6) { Image(systemName: request.voted ? "hand.thumbsup.fill" : "hand.thumbsup"); Text(request.votes, format: .number) }
                        .accessibilityElement(children: .ignore)
                        .accessibilityLabel(Text("Votes : \(request.votes)"))
                    if let season = request.season { Text("Saison \(season)") }
                }
                .font(Theme.body(20))
                .foregroundStyle(Theme.textMuted)
            }
            .lineLimit(1)
            .offset(y: state.focused ? 12 : 0)
            .animation(.easeOut(duration: 0.15), value: state.focused)
        }
        .frame(width: Theme.Layout.poster.width, alignment: .leading)
        .accessibilityElement(children: .combine)
        .task(id: request.tmdbId) { item = await model.title(of: request) }
    }
}

private extension TitleRequest {
    func card(_ title: String = "") -> MediaItem {
        MediaItem(id: tmdbId, type: type, title: title, posterPath: nil, backdropPath: nil, overview: "", rating: nil, year: nil)
    }
}

private extension AppModel {
    /// Fiche du titre demandé ; « Inconnu » si elle ne se lit pas.
    func title(of request: TitleRequest) async -> MediaItem? {
        if let item = try? await catalog.details(type: request.type, id: request.tmdbId).item { return item }
        return Task.isCancelled ? nil : request.card(String(localized: "Inconnu", bundle: L10n.bundle))
    }
}

/// Une demande : son état, ce qu'en dit l'équipe, son historique.
struct RequestScreen: View {
    let request: TitleRequest
    @Environment(AppModel.self) private var model
    @Environment(Router.self) private var router
    @State private var item: MediaItem?
    @FocusState private var onSheet: Bool

    var body: some View {
        ZStack(alignment: .topLeading) {
            Theme.background.ignoresSafeArea()
            ScrollView(.vertical) {
            VStack(alignment: .leading, spacing: 28) {
                StatusBadge(status: request.status, size: 30)
                Text(verbatim: item?.title ?? " ")
                    .font(Theme.display(84, extraBold: true))
                    .foregroundStyle(Theme.text)
                    .lineLimit(2)
                HStack(spacing: 28) {
                    Text(target)
                    HStack(spacing: 10) { Image(systemName: request.voted ? "hand.thumbsup.fill" : "hand.thumbsup"); Text(request.votes, format: .number) }
                        .accessibilityElement(children: .ignore)
                        .accessibilityLabel(Text("Votes : \(request.votes)"))
                }
                .font(Theme.body(27, weight: .medium))
                .foregroundStyle(Theme.textMuted)
                Button { router.open(item ?? request.card()) } label: { Label("Voir la fiche", systemImage: "info.circle") }
                    .buttonStyle(PillButtonStyle())
                    .focused($onSheet)
                if let overview = item?.overview, !overview.isEmpty {
                    Text(verbatim: overview).foregroundStyle(Theme.text.opacity(0.85)).lineLimit(4)
                }
                if request.status == .rejected, let reason = request.history.last(where: { $0.status == .rejected })?.reason {
                    section("Raison du refus") { Text(verbatim: reason).foregroundStyle(Theme.text) }
                }
                if !request.notes.isEmpty {
                    section("Note de l'équipe") {
                        ForEach(Array(request.notes.enumerated()), id: \.offset) { Text(verbatim: $1).foregroundStyle(Theme.text) }
                    }
                }
                if !request.history.isEmpty {
                    section("Historique") {
                        ForEach(Array(request.history.enumerated().reversed()), id: \.offset) { _, step in
                            HStack(spacing: 20) {
                                StatusBadge(status: step.status, size: 24)
                                if let date = step.date { Text(date, format: .dateTime.day().month(.wide).year()).foregroundStyle(Theme.textMuted) }
                                if let reason = step.reason { Text(verbatim: reason).foregroundStyle(Theme.text).lineLimit(1) }
                            }
                            .accessibilityElement(children: .combine)
                        }
                    }
                }
            }
            .font(Theme.body(26))
            .frame(maxWidth: 1200, alignment: .leading)
            .padding(.leading, 168)
            .padding(.vertical, 100)
            .cornerBackdrop(item?.backdropPath)
            }
            .scrollClipDisabled()
        }
        .ignoresSafeArea()
        .toolbar(.hidden, for: .navigationBar)
        .defaultFocus($onSheet, true)
        .task(id: model.catalogRevision) { item = await model.title(of: request) }
    }

    private var target: LocalizedStringKey {
        if let season = request.season { return "Saison \(season)" }
        return request.type == .movie ? "Film" : "Toute la série"
    }

    private func section<Content: View>(_ title: LocalizedStringKey, @ViewBuilder content: () -> Content) -> some View {
        VStack(alignment: .leading, spacing: 14) {
            Text(title).font(Theme.body(30, weight: .semibold)).foregroundStyle(Theme.text)
            content()
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(.top, 12)
        // Atteignable à la télécommande, pour que la page défile jusqu'ici.
        .focusable()
    }
}
