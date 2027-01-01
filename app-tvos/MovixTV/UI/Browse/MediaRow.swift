import SwiftUI

/// Titre de rangée de la maquette.
struct RowTitle: View {
    let text: Text

    var body: some View {
        text
            .font(Theme.display(30))
            .foregroundStyle(Theme.text)
            .padding(.leading, Theme.Layout.contentLeading)
    }
}

extension View {
    /// Une rangée s'ouvre sur sa dernière carte choisie, sinon sur la première, comme sur Android TV et LG :
    /// tvOS prendrait la carte la plus proche. `cards` : valeurs de focus des cartes, dans l'ordre.
    func rowFocus(_ focus: FocusState<String?>.Binding, _ cards: [String]) -> some View {
        modifier(RowFocus(focus: focus, cards: cards))
    }
}

private struct RowFocus: ViewModifier {
    var focus: FocusState<String?>.Binding
    let cards: [String]
    @State private var last: String?

    func body(content: Content) -> some View {
        content
            .focusSection()
            .defaultFocus(focus, last.flatMap { cards.contains($0) ? $0 : nil } ?? cards.first, priority: .userInitiated)
            .onChange(of: focus.wrappedValue) { _, now in
                if let now, cards.contains(now) { last = now }
            }
    }
}

/// Rangée de titres : affiches (ou classement), et « Voir tout » au bout quand il y a une suite.
struct MediaRow: View {
    let row: CatalogRow
    var focus: FocusState<String?>.Binding
    var firstFocus = false

    @Environment(Router.self) private var router
    @Environment(\.rootFocus) private var rootFocus

    var body: some View {
        VStack(alignment: .leading, spacing: Theme.Layout.rowTitleSpacing) {
            RowTitle(text: row.spec.name)
            ScrollView(.horizontal) {
                LazyHStack(alignment: .bottom, spacing: row.spec.layout == .rank ? 40 : Theme.Layout.rowSpacing) {
                    ForEach(Array(row.items.enumerated()), id: \.element.key) { index, item in
                        Button { router.open(item) } label: {
                            if row.spec.layout == .rank {
                                RankCard(item: item, rank: index + 1)
                            } else {
                                PosterCard(item: item)
                            }
                        }
                        .buttonStyle(CardButtonStyle())
                        .titleMenu(item)
                        .focused(focus, equals: "\(row.id)|\(item.key)")
                        .prefersRootFocus(firstFocus && index == 0, in: rootFocus)
                    }
                    if row.spec.layout != .rank, !row.spec.path.isEmpty {
                        Button { router.path.append(.collection(row.spec)) } label: { SeeAllCard() }
                            .buttonStyle(CardButtonStyle())
                    }
                }
                .padding(.leading, Theme.Layout.contentLeading)
                .padding(.trailing, Theme.Layout.pageTrailing)
                .padding(.vertical, 20)
            }
            .scrollClipDisabled()
        }
        .rowFocus(focus, row.items.map { "\(row.id)|\($0.key)" })
    }
}

/// Plateformes de l'accueil : nom et logo de TMDB ; chacune ouvre les filtres, déjà réglés sur elle.
struct ProviderRow: View {
    let row: CatalogRow
    var focus: FocusState<String?>.Binding
    var firstFocus = false

    @Environment(Router.self) private var router
    @Environment(\.rootFocus) private var rootFocus

    var body: some View {
        VStack(alignment: .leading, spacing: Theme.Layout.rowTitleSpacing) {
            RowTitle(text: row.spec.name)
            ScrollView(.horizontal) {
                LazyHStack(spacing: Theme.Layout.rowSpacing) {
                    ForEach(Array(row.providers.enumerated()), id: \.element.id) { index, provider in
                        Button { router.path.append(.explore(.discover(DiscoverFilter(provider: provider.id)))) } label: {
                            ProviderCard(provider: provider)
                        }
                        .buttonStyle(CardButtonStyle())
                        .focused(focus, equals: "\(row.id)|\(provider.id)")
                        .prefersRootFocus(firstFocus && index == 0, in: rootFocus)
                    }
                }
                .padding(.leading, Theme.Layout.contentLeading)
                .padding(.trailing, Theme.Layout.pageTrailing)
                .padding(.vertical, 20)
            }
            .scrollClipDisabled()
        }
        .rowFocus(focus, row.providers.map { "\(row.id)|\($0.id)" })
    }
}

/// Sagas de l'accueil, demandées seulement quand la rangée approche ; absente si le profil n'en a aucune.
struct HomeSagaRow: View {
    let spec: RowSpec
    var focus: FocusState<String?>.Binding

    @Environment(AppModel.self) private var model
    @State private var sagas: [Saga]?

    var body: some View {
        Group {
            if sagas?.isEmpty == true {
                Color.clear.frame(height: 1)
            } else {
                VStack(alignment: .leading, spacing: Theme.Layout.rowTitleSpacing) {
                    RowTitle(text: spec.name)
                    ScrollView(.horizontal) {
                        LazyHStack(alignment: .top, spacing: Theme.Layout.rowSpacing) {
                            ForEach(sagas ?? []) { saga in
                                SagaButton(saga: saga).focused(focus, equals: "\(spec.id)|\(saga.id)")
                            }
                        }
                        .padding(.leading, Theme.Layout.contentLeading)
                .padding(.trailing, Theme.Layout.pageTrailing)
                        .padding(.vertical, 20)
                    }
                    .scrollClipDisabled()
                    .frame(minHeight: Theme.Layout.poster.height + 40, alignment: .top)
                }
                .rowFocus(focus, (sagas ?? []).map { "\(spec.id)|\($0.id)" })
            }
        }
        .task(id: model.catalogRevision) {
            guard let found = try? await model.catalog.sagas(Array(Catalog.popularSagas.prefix(Catalog.homeSagas))) else {
                if sagas == nil, !Task.isCancelled { sagas = [] }
                return
            }
            sagas = found
        }
    }
}

/// Rangée « Reprendre » de l'accueil : cartes paysage avec barre rouge.
struct ContinueRow: View {
    static let rowID = "continue"

    let entries: [ContinueEntry]
    var focus: FocusState<String?>.Binding
    var firstFocus = false

    @Environment(Router.self) private var router
    @Environment(\.rootFocus) private var rootFocus

    var body: some View {
        VStack(alignment: .leading, spacing: Theme.Layout.rowTitleSpacing) {
            RowTitle(text: Text("Reprendre (rangée)"))
            ScrollView(.horizontal) {
                LazyHStack(alignment: .top, spacing: Theme.Layout.rowSpacing) {
                    ForEach(Array(entries.enumerated()), id: \.element.mediaKey) { index, entry in
                        ContinueItem(entry: entry)
                            .focused(focus, equals: "\(Self.rowID)|\(entry.mediaKey)")
                            .prefersRootFocus(firstFocus && index == 0, in: rootFocus)
                    }
                }
                .padding(.leading, Theme.Layout.contentLeading)
                .padding(.trailing, Theme.Layout.pageTrailing)
                .padding(.vertical, 20)
            }
            .scrollClipDisabled()
        }
        .rowFocus(focus, entries.map { "\(Self.rowID)|\($0.mediaKey)" })
    }
}

/// Une carte « Reprendre ». Sans infos gardées (entrée venue du site), titre
/// et image viennent de la fiche TMDB.
private struct ContinueItem: View {
    let entry: ContinueEntry
    @Environment(AppModel.self) private var model
    @Environment(Router.self) private var router
    @State private var details: Details?

    /// Infos gardées dans la langue de l'appli.
    private var translated: Bool { entry.meta?.language == model.language.tmdbCode }
    private var title: String { (translated ? entry.meta?.title : nil) ?? details?.item.title ?? entry.meta?.title ?? "" }

    var body: some View {
        Button {
            // Reprise directe dans le lecteur, comme sur Android TV.
            let request = PlayRequest(type: entry.type, tmdbId: entry.id, season: entry.season, episode: entry.episode)
            router.launch(PlayTarget(request: request,
                                   title: title,
                                   backdropPath: entry.meta?.backdropPath ?? details?.item.backdropPath,
                                   episodeTitle: translated ? entry.meta?.episodeName : nil,
                                   seasons: details?.seasonNumbers ?? []), model: model)
        } label: {
            ContinueCard(entry: entry,
                         title: title,
                         backdropPath: entry.meta?.backdropPath ?? details?.item.backdropPath,
                         episodeTitle: translated ? entry.episodeTitle(values: model.store.values) : nil)
        }
        .buttonStyle(CardButtonStyle())
        .continueMenu(entry, item: details?.item ?? MediaItem(
            id: entry.id, type: entry.type, title: entry.meta?.title ?? "", posterPath: nil,
            backdropPath: entry.meta?.backdropPath, overview: "", rating: nil, year: nil))
        // L'épisode suivant prend la même carte : sans infos gardées, la fiche est à demander à ce moment-là.
        .task(id: entry.key) {
            guard !translated || entry.meta?.title == nil || entry.meta?.backdropPath == nil else { return }
            details = try? await model.catalog.details(type: entry.type, id: entry.id)
        }
    }
}
