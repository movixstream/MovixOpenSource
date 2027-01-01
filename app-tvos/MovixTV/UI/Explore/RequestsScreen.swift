import SwiftUI

/// Titres demandés par les membres, et l'état de ses propres demandes.
struct RequestsScreen: View {
    @Environment(AppModel.self) private var model
    @Environment(Router.self) private var router
    @State private var scope = RequestFeed.Scope.all
    @State private var filter = RequestFilter()
    @State private var feed = RequestFeed()
    @State private var attempt = 0

    private let columns = Array(repeating: GridItem(.fixed(Theme.Layout.poster.width), spacing: Theme.Layout.rowSpacing, alignment: .top), count: 8)

    private var query: RequestFeed.Query {
        RequestFeed.Query(scope: scope, filter: scope == .all ? filter : RequestFilter(), profile: model.accounts.account?.profileId, attempt: attempt)
    }

    var body: some View {
        ZStack {
            Theme.background.ignoresSafeArea()
            ScrollView(.vertical) {
                VStack(alignment: .leading, spacing: 32) {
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
                        pills([nil] + TitleRequest.Status.allCases.map(Optional.some), $filter.status) { $0.map { Text($0.label) } ?? Text("Tous les états") }
                            .focusSection()
                    }
                    content.padding(.top, 16)
                }
                .padding(.leading, 120)
                .padding(.trailing, 80)
                .padding(.vertical, 72)
                .frame(maxWidth: .infinity, alignment: .leading)
            }
            .scrollClipDisabled()
        }
        .ignoresSafeArea()
        .toolbar(.hidden, for: .navigationBar)
        .onChange(of: model.accounts.account == nil) { scope = .all }
        .task(id: query) { await feed.load(query, from: model.accounts) }
    }

    @ViewBuilder
    private var content: some View {
        if feed.failed {
            MessageView(title: "Demandes injoignables", message: "Vérifie la connexion, puis réessaie.", action: "Réessayer") { attempt += 1 }
        } else if let requests = feed.items {
            if requests.isEmpty {
                Text("Aucune demande").font(Theme.body(28)).foregroundStyle(Theme.textMuted)
            } else {
                LazyVGrid(columns: columns, alignment: .leading, spacing: 48) {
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
            ProgressView().frame(maxWidth: .infinity, minHeight: 400)
        }
    }

    private func pills<Value: Hashable>(_ values: [Value], _ selection: Binding<Value>, label: @escaping (Value) -> Text) -> some View {
        HStack(spacing: 12) {
            ForEach(values, id: \.self) { value in
                Button { selection.wrappedValue = value } label: { label(value) }.buttonStyle(PillButtonStyle(selected: value == selection.wrappedValue))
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
            PosterCard(item: item ?? MediaItem(id: request.tmdbId, type: request.type, title: "", posterPath: nil, backdropPath: nil, overview: "", rating: nil, year: nil))
            VStack(alignment: .leading, spacing: 6) {
                Text(verbatim: item?.title ?? " ")
                    .font(Theme.body(22, weight: .medium))
                    .foregroundStyle(state.focused ? Theme.text : Theme.textMuted)
                    .accessibilityHidden(true)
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
        .task(id: request.tmdbId) { item = try? await model.catalog.details(type: request.type, id: request.tmdbId).item }
    }
}

/// Une demande : son état, ce qu'en dit l'équipe, son historique.
struct RequestScreen: View {
    let request: TitleRequest
    @Environment(AppModel.self) private var model
    @Environment(Router.self) private var router
    @State private var item: MediaItem?

    var body: some View {
        ZStack(alignment: .topLeading) {
            Theme.background.ignoresSafeArea()
            HeroBackdrop(path: item?.backdropPath)
            VStack(alignment: .leading, spacing: 28) {
                StatusBadge(status: request.status, size: 30)
                Text(verbatim: item?.title ?? " ")
                    .font(Theme.display(84, extraBold: true))
                    .foregroundStyle(Theme.text)
                    .lineLimit(2)
                    .minimumScaleFactor(0.6)
                HStack(spacing: 28) {
                    Text(target)
                    HStack(spacing: 10) { Image(systemName: request.voted ? "hand.thumbsup.fill" : "hand.thumbsup"); Text(request.votes, format: .number) }
                        .accessibilityElement(children: .ignore)
                        .accessibilityLabel(Text("Votes : \(request.votes)"))
                }
                .font(Theme.body(27, weight: .medium))
                .foregroundStyle(Theme.textMuted)
                Button { router.open(item ?? MediaItem(id: request.tmdbId, type: request.type, title: "", posterPath: nil, backdropPath: nil, overview: "", rating: nil, year: nil)) } label: { Text("Voir la fiche") }
                    .buttonStyle(PillButtonStyle())
                if !request.notes.isEmpty {
                    section("Note de l'équipe") {
                        ForEach(Array(request.notes.prefix(3).enumerated()), id: \.offset) { Text(verbatim: $1).foregroundStyle(Theme.text).lineLimit(3) }
                    }
                }
                if !request.history.isEmpty {
                    section("Historique") {
                        ForEach(Array(request.history.enumerated().reversed().prefix(5)), id: \.offset) { _, step in
                            HStack(spacing: 20) {
                                StatusBadge(status: step.status, size: 24)
                                if let date = step.date { Text(date, format: .dateTime.day().month().year()).foregroundStyle(Theme.textMuted) }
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
            .padding(.top, 100)
        }
        .ignoresSafeArea()
        .toolbar(.hidden, for: .navigationBar)
        .task(id: model.catalogRevision) { item = try? await model.catalog.details(type: request.type, id: request.tmdbId).item }
    }

    private var target: LocalizedStringKey {
        if let season = request.season { return "Saison \(season)" }
        return request.type == .movie ? "Film" : "Toute la série"
    }

    private func section<Content: View>(_ title: LocalizedStringKey, @ViewBuilder content: () -> Content) -> some View {
        VStack(alignment: .leading, spacing: 14) {
            Text(title).font(Theme.display(34)).foregroundStyle(Theme.text)
            content()
        }
        .padding(.top, 12)
    }
}
