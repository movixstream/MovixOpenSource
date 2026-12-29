import SwiftUI

/// Grille d'affiches (recherche, Ma liste, « Voir tout »). `onReachEnd` charge la suite.
struct PosterGrid<Header: View>: View {
    let items: [MediaItem]
    var onReachEnd: (() -> Void)?
    /// Suite en échec : bouton « Réessayer » sous la grille.
    var onRetry: (() -> Void)?
    @ViewBuilder var header: () -> Header

    @Environment(Router.self) private var router
    @Environment(\.rootFocus) private var rootFocus

    private let columns = Array(
        repeating: GridItem(.fixed(Theme.Layout.poster.width), spacing: Theme.Layout.rowSpacing, alignment: .top),
        count: 8
    )

    var body: some View {
        ScrollView(.vertical) {
            VStack(alignment: .leading, spacing: 48) {
                header()
                // Vide, la grille garderait le focus venu du rail sans rien à qui le donner.
                if !items.isEmpty {
                    LazyVGrid(columns: columns, alignment: .leading, spacing: 48) {
                        ForEach(Array(items.enumerated()), id: \.element.key) { index, item in
                            Button { router.open(item) } label: {
                                VStack(alignment: .leading, spacing: 12) {
                                    PosterCard(item: item)
                                    GridCaption(title: item.title)
                                }
                            }
                            .buttonStyle(CardButtonStyle())
                            .titleMenu(item)
                            .prefersRootFocus(index == 0, in: rootFocus)
                            .onAppear {
                                if index >= items.count - 8 { onReachEnd?() }
                            }
                        }
                    }
                    .focusSection()
                }
                if let onRetry {
                    HStack(spacing: 28) {
                        Text("Liste injoignable")
                            .font(Theme.body(30))
                            .foregroundStyle(Theme.textMuted)
                        Button(action: onRetry) { Text("Réessayer") }
                            .buttonStyle(PillButtonStyle())
                    }
                    .frame(maxWidth: .infinity)
                    .focusSection()
                }
            }
            .padding(.horizontal, Theme.Layout.contentLeading)
            .padding(.top, 72)
            .padding(.bottom, 120)
        }
        .scrollClipDisabled()
    }
}

/// Titre sous une affiche de grille ; il s'écarte des crochets au focus.
private struct GridCaption: View {
    let title: String
    @Environment(\.cardState) private var state

    var body: some View {
        Text(verbatim: title)
            .font(Theme.body(22, weight: .medium))
            .foregroundStyle(state.focused ? Theme.text : Theme.textMuted)
            .lineLimit(2, reservesSpace: true)
            .frame(width: Theme.Layout.poster.width, alignment: .leading)
            .offset(y: state.focused ? 14 : 0)
            .animation(.easeOut(duration: 0.15), value: state.focused)
    }
}

/// Titre d'écran (Ma liste, collection, recherche).
struct ScreenTitle: View {
    let text: Text

    var body: some View {
        text
            .font(Theme.display(80, extraBold: true))
            .tracking(-80 * 0.02)
            .foregroundStyle(Theme.text)
    }
}

/// « Voir tout » d'une rangée : la liste complète, paginée.
struct CollectionScreen: View {
    let spec: RowSpec

    @Environment(AppModel.self) private var model
    @State private var items: [MediaItem] = []
    @State private var page = 0
    @State private var hasMore = true
    @State private var loading = false
    @State private var failed = false

    var body: some View {
        ZStack {
            Theme.background.ignoresSafeArea()
            if failed && items.isEmpty {
                MessageView(title: "Liste injoignable", message: "Vérifie la connexion de l'Apple TV, puis réessaie.",
                            action: "Réessayer") { Task { await loadMore() } }
            } else {
                PosterGrid(items: items, onReachEnd: { Task { await loadMore() } },
                           onRetry: failed ? { Task { await loadMore() } } : nil) {
                    ScreenTitle(text: Text(verbatim: spec.title))
                }
                .padding(.leading, 72)
            }
        }
        .ignoresSafeArea()
        .toolbar(.hidden, for: .navigationBar)
        .task { await loadMore() }
    }

    private func loadMore() async {
        guard hasMore, !loading else { return }
        loading = true
        defer { loading = false }
        do {
            // Profil limité : une page peut ne rien garder ; on va chercher la
            // suivante (quelques-unes au plus), sinon la grille ne bougerait plus.
            var added = 0
            var tries = 0
            repeat {
                let next = try await model.catalog.page(spec, page: page + 1)
                let known = Set(items.map(\.key))
                let fresh = next.items.filter { !known.contains($0.key) }
                items += fresh
                added += fresh.count
                page += 1
                tries += 1
                hasMore = next.hasMore && page < 50
            } while added == 0 && hasMore && tries < 5
            failed = false
        } catch {
            failed = true
        }
    }
}
