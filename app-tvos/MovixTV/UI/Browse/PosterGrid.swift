import SwiftUI

/// Saga mêlée aux titres d'une grille ; `before` : rang du titre qu'elle précède.
struct PlacedSaga {
    var before: Int
    var saga: Saga
}

/// Grille d'affiches (recherche, Ma liste, « Voir tout »). `onReachEnd` charge la suite.
struct PosterGrid<Header: View>: View {
    let items: [MediaItem]
    var sagas: [PlacedSaga] = []
    /// Titres « En cours », par clé.
    var started: [String: ContinueEntry] = [:]
    var onReachEnd: (() -> Void)?
    /// Chargement en échec : « Réessayer », à la place de la grille vide ou sous les titres déjà là.
    var onRetry: (() -> Void)?
    /// La suite arrive : dit sous les titres déjà là.
    var loadingMore = false
    /// Page à onglets : elle s'ouvre sur son onglet, pas sur la première affiche.
    var tabbed = false
    /// Affiche qui a le focus.
    var onFocus: ((MediaItem) -> Void)?
    @ViewBuilder var header: () -> Header

    /// Trois lignes d'avance : la suite est là avant d'arriver au bout.
    private static var ahead: Int { 21 }

    @FocusState private var focused: String?
    /// Dernière affiche choisie : son menu ouvert, `focused` est vide.
    @State private var last: String?
    @Environment(Router.self) private var router
    @Environment(\.rootFocus) private var rootFocus

    private enum Cell: Identifiable {
        case title(Int, MediaItem)
        case saga(Saga)

        var id: String {
            switch self {
            case .title(_, let item): item.key
            case .saga(let saga): "saga:\(saga.id)"
            }
        }
    }

    private var cells: [Cell] {
        let titles = items.enumerated().map { Cell.title($0.offset, $0.element) }
        guard !sagas.isEmpty else { return titles }
        let placed = Dictionary(grouping: sagas) { min($0.before, items.count) }.mapValues { $0.map { Cell.saga($0.saga) } }
        return (0...items.count).flatMap { index in (placed[index] ?? []) + (index < items.count ? [titles[index]] : []) }
    }

    var body: some View {
        let cells = cells
        ScrollView(.vertical) {
            VStack(alignment: .leading, spacing: 44) {
                if Header.self != EmptyView.self { VStack(alignment: .leading, spacing: Theme.Layout.titleGap) { header() } }
                // Vide, la grille garderait le focus venu du rail sans rien à qui le donner.
                if !cells.isEmpty {
                    LazyVGrid(columns: Theme.Layout.posterColumns, alignment: .leading, spacing: Theme.Layout.gridLineSpacing) {
                        ForEach(cells) { cell in
                            Group {
                                switch cell {
                                case .title(let index, let item):
                                    Button { router.open(item) } label: { PosterCard(item: item, started: started[item.key]) }
                                        .titleMenu(item, started: started[item.key])
                                        .onAppear {
                                            if index >= items.count - Self.ahead { onReachEnd?() }
                                        }
                                case .saga(let saga):
                                    Button { router.path.append(.explore(.saga(saga))) } label: { PosterCard(item: saga.poster) }
                                        .accessibilityLabel(Text(verbatim: saga.title))
                                }
                            }
                            .buttonStyle(CardButtonStyle())
                            .focused($focused, equals: cell.id)
                            .prefersRootFocus(!tabbed && cell.id == cells[0].id, in: rootFocus)
                        }
                    }
                    .focusSection()
                }
                if let onRetry, items.isEmpty {
                    LoadFailure("Liste injoignable", retry: onRetry)
                } else if let onRetry {
                    HStack(spacing: 28) {
                        Text("La suite n'a pas pu être chargée.")
                            .font(Theme.body(30))
                            .foregroundStyle(Theme.textMuted)
                        Button(action: onRetry) { Text("Réessayer") }
                            .buttonStyle(PillButtonStyle())
                    }
                    .frame(maxWidth: .infinity)
                    .focusSection()
                } else if loadingMore {
                    Text("Chargement…")
                        .font(Theme.body(30))
                        .foregroundStyle(Theme.textMuted)
                        .frame(maxWidth: .infinity)
                }
            }
            .padding(.leading, Theme.Layout.contentLeading)
            .padding(.trailing, Theme.Layout.pageTrailing)
            .padding(.top, 72)
            .padding(.bottom, 120)
        }
        .scrollClipDisabled()
        .onChange(of: focused) { if let focused { last = focused } }
        .onChange(of: cells.map(\.id)) { old, new in
            // Le titre choisi vient d'être retiré : son voisin prend la sélection, ou l'onglet s'il était seul.
            guard tabbed, let rootFocus, rootFocus.wrappedValue == nil,
                  let place = old.firstIndex(where: { $0 == last }), new == old.filter({ $0 != last }) else { return }
            Task { @MainActor in
                if new.isEmpty {
                    await holdFocus(rootFocus, on: .content)
                } else {
                    await holdFocus($focused, on: new[min(place, new.count - 1)])
                }
            }
        }
        .onChange(of: focused) { if let onFocus, let item = items.first(where: { $0.key == focused }) { onFocus(item) } }
    }
}

/// Titre d'écran (Ma liste, collection, recherche).
struct ScreenTitle: View {
    let text: Text
    var size: CGFloat = 80

    var body: some View {
        text
            .font(Theme.display(size, extraBold: true))
            .tracking(-size * 0.02)
            .foregroundStyle(Theme.text)
    }
}

/// « Voir tout » d'une rangée : la liste complète, paginée.
struct CollectionScreen: View {
    let spec: RowSpec
    @State private var chosen: MediaItem?
    @Environment(\.locale) private var locale

    var body: some View {
        ZStack(alignment: .topLeading) {
            Theme.background.ignoresSafeArea()
            PagedGrid(spec: spec, onFocus: { chosen = $0 }) { EmptyView() }
                .padding(.top, 150)
                // Les affiches passées s'effacent sous le titre.
                .mask { Color.black.padding(.top, 206).ignoresSafeArea() }
            VStack(alignment: .leading, spacing: 10) {
                ScreenTitle(text: spec.name, size: 60)
                // Les affiches n'ont pas de nom : celui du titre choisi, son année et sa note.
                Text(verbatim: chosen.map { item in
                    [item.title, item.year, item.rating.map { "★ " + Format.rating($0, locale: locale) }].compactMap { $0 }.joined(separator: " · ")
                } ?? " ")
                .font(Theme.body(27, weight: .medium))
                .foregroundStyle(Theme.textMuted)
                .lineLimit(1)
            }
            .padding(.top, 80)
            .padding(.leading, Theme.Layout.railWidth + Theme.Layout.contentLeading)
        }
        .ignoresSafeArea()
    }
}

/// Grille plein écran d'une liste, chargée page par page. Une autre `spec` recommence, sans perdre l'en-tête.
struct PagedGrid<Header: View>: View {
    let spec: RowSpec
    /// Marge ajoutée à gauche, à la place du rail ; 0 à côté du rail.
    var leading = Theme.Layout.railWidth
    var onFocus: ((MediaItem) -> Void)?
    /// Premiers titres reçus.
    var onLoad: (([MediaItem]) -> Void)?
    var background = Theme.background
    @ViewBuilder var header: () -> Header

    @Environment(AppModel.self) private var model
    @State private var items: [MediaItem] = []
    @State private var page = 0
    @State private var hasMore = true
    @State private var loading = false
    @State private var failed = false
    /// Liste à laquelle appartiennent `items`.
    @State private var loadedList: Listing?

    /// Une autre limite d'âge ou langue (`revision`) repart aussi de la page 1.
    private struct Listing: Hashable { var spec: RowSpec, revision: Int }
    private var listing: Listing { Listing(spec: spec, revision: model.catalogRevision) }

    var body: some View {
        ZStack {
            background.ignoresSafeArea()
            PosterGrid(items: items, onReachEnd: { Task { await loadMore() } },
                       onRetry: failed ? { Task { await loadMore() } } : nil,
                       loadingMore: loading && !items.isEmpty, onFocus: onFocus) {
                header()
                if items.isEmpty, !failed {
                    if loading || hasMore {
                        Waiting()
                    } else if model.accounts.ageLimit != 0 {
                        NothingForProfile()
                    } else {
                        Text("Aucun titre ici pour l'instant.").font(Theme.body(30)).foregroundStyle(Theme.textMuted)
                    }
                }
            }
            .padding(.leading, leading)
        }
        .ignoresSafeArea()
        .toolbar(.hidden, for: .navigationBar)
        .task(id: listing) {
            guard loadedList != listing else { return }
            items = []
            page = 0
            hasMore = true
            loading = false
            loadedList = listing
            await loadMore()
        }
    }

    /// TMDB ne sert pas de page au-delà.
    private static var lastPage: Int { 500 }

    private func loadMore() async {
        guard hasMore, !loading else { return }
        loading = true
        let wanted = listing
        do {
            // Profil limité : une page peut ne rien garder ; on va chercher la
            // suivante (quelques-unes au plus), sinon la grille ne bougerait plus.
            var added = 0
            var tries = 0
            repeat {
                let next = try await model.catalog.page(wanted.spec, page: page + 1)
                // Filtre changé pendant l'attente : ces titres ne sont plus à montrer.
                guard wanted == loadedList else { return }
                let known = Set(items.map(\.key))
                let fresh = next.items.filter { !known.contains($0.key) }
                items += fresh
                if added == 0, !fresh.isEmpty, items.count == fresh.count { onLoad?(items) }
                added += fresh.count
                page += 1
                tries += 1
                hasMore = next.hasMore && page < Self.lastPage
            } while added == 0 && hasMore && tries < 5
            failed = false
        } catch {
            guard wanted == loadedList else { return }
            failed = true
        }
        loading = false
    }
}
