import SwiftUI

/// « Au hasard » : un titre tiré parmi les populaires, à lire tout de suite ou à relancer.
struct SurpriseScreen: View {
    private enum Kind: CaseIterable, Hashable {
        case movie, series, anime

        var label: LocalizedStringKey {
            switch self {
            case .movie: "Film"
            case .series: "Série"
            case .anime: "Animé"
            }
        }

        var filter: DiscoverFilter {
            switch self {
            case .movie: DiscoverFilter(type: .movie, minRating: 6)
            case .series: DiscoverFilter(type: .tv, minRating: 6)
            case .anime: DiscoverFilter(type: .tv, genres: [16], minRating: 6, origin: .japanese)
            }
        }
    }

    @Environment(AppModel.self) private var model
    @Environment(Router.self) private var router
    @State private var kind = Kind.movie
    @State private var pool: [Kind: [MediaItem]] = [:]
    @State private var pick: MediaItem?
    @State private var failed = false
    @FocusState private var againFocused: Bool

    var body: some View {
        ZStack(alignment: .bottomLeading) {
            Theme.background.ignoresSafeArea()
            HeroBackdrop(path: pick?.backdropPath)
            VStack(alignment: .leading, spacing: 40) {
                if let pick {
                    HeroInfo(item: pick, details: nil)
                } else if failed {
                    Text("Tirage impossible. Vérifie la connexion.")
                        .font(Theme.body(30))
                        .foregroundStyle(Theme.textMuted)
                } else {
                    ProgressView()
                }
                HStack(spacing: 16) {
                    Button { Task { await draw() } } label: { Label("Relancer", systemImage: "dice") }
                        .buttonStyle(PillButtonStyle())
                        .focused($againFocused)
                    if let pick {
                        Button { router.open(pick) } label: { Label("Voir la fiche", systemImage: "info.circle") }
                            .buttonStyle(PillButtonStyle())
                    }
                    Spacer().frame(width: 40)
                    ForEach(Kind.allCases, id: \.self) { value in
                        Button { kind = value } label: { Text(value.label) }.buttonStyle(PillButtonStyle(selected: value == kind))
                    }
                }
                .focusSection()
                .defaultFocus($againFocused, true)
            }
            .padding(.leading, 168)
            .padding(.bottom, 140)
        }
        .ignoresSafeArea()
        .toolbar(.hidden, for: .navigationBar)
        .onChange(of: model.catalogRevision) { pool = [:] }
        .task(id: "\(kind)|\(model.catalogRevision)") { await draw() }
    }

    private func draw() async {
        failed = false
        if pool[kind, default: []].isEmpty {
            // Trois pages au hasard parmi les vingt premières ; un profil limité en a moins.
            var found: [MediaItem] = []
            for page in (Array((2...20).shuffled().prefix(2)) + [1]) {
                found += ((try? await model.catalog.page(kind.filter.spec, page: page))?.items ?? [])
                if found.count >= 30 { break }
            }
            guard !Task.isCancelled else { return }
            pool[kind] = found.filter { !$0.overview.isEmpty && $0.backdropPath != nil }.shuffled()
        }
        guard let next = pool[kind]?.popLast() else { failed = pick == nil; return }
        withAnimation(.easeOut(duration: 0.25)) { pick = next }
    }
}
