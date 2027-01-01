import SwiftUI

/// « Top 10 de Movix » : ce que regardent les membres, par type et par période.
struct TopTenScreen: View {
    @Environment(AppModel.self) private var model
    @Environment(Router.self) private var router
    @State private var kind = TopTen.Kind.movies
    @State private var period = TopTen.Period.week
    @State private var items: [MediaItem]?
    @State private var failed = false

    private let columns = Array(repeating: GridItem(.fixed(320), spacing: 24, alignment: .bottomTrailing), count: 5)

    var body: some View {
        ZStack {
            Theme.background.ignoresSafeArea()
            ScrollView(.vertical) {
                VStack(alignment: .leading, spacing: 40) {
                    ScreenTitle(text: Text("Top 10 de Movix"))
                    HStack(spacing: 16) {
                        ForEach(TopTen.Kind.allCases, id: \.self) { value in
                            Button { kind = value } label: { Text(value.label) }.buttonStyle(PillButtonStyle(selected: value == kind))
                        }
                        Spacer().frame(width: 40)
                        ForEach(TopTen.Period.allCases, id: \.self) { value in
                            Button { period = value } label: { Text(value.label) }.buttonStyle(PillButtonStyle(selected: value == period))
                        }
                    }
                    .focusSection()
                    if failed {
                        MessageView(title: "Classement injoignable", message: "Vérifie la connexion de l'Apple TV, puis réessaie.",
                                    action: "Réessayer") { Task { await load() } }
                    } else if let items {
                        LazyVGrid(columns: columns, alignment: .leading, spacing: 56) {
                            ForEach(Array(items.enumerated()), id: \.element.key) { index, item in
                                Button { router.open(item) } label: { RankCard(item: item, rank: index + 1) }
                                    .buttonStyle(CardButtonStyle())
                                    .titleMenu(item)
                            }
                        }
                        .focusSection()
                    } else {
                        ProgressView().frame(maxWidth: .infinity, minHeight: 400)
                    }
                }
                .padding(.leading, 120)
                .padding(.trailing, 80)
                .padding(.vertical, 72)
            }
            .scrollClipDisabled()
        }
        .ignoresSafeArea()
        .toolbar(.hidden, for: .navigationBar)
        .task(id: "\(kind)|\(period)|\(model.catalogRevision)") { await load() }
    }

    private func load() async {
        failed = false
        items = nil
        do {
            let found = try await model.movix.topTen(kind, period: period)
            let allowed = await model.catalog.allowedOnly(found) { TitleRef(type: $0.type, id: $0.id) }
            guard !Task.isCancelled else { return }
            items = allowed
        } catch {
            if !Task.isCancelled { failed = true }
        }
    }
}

extension TopTen.Kind {
    var label: LocalizedStringKey {
        switch self {
        case .movies: "Films"
        case .tv: "Séries"
        case .anime: "Animés"
        }
    }
}

extension TopTen.Period {
    var label: LocalizedStringKey {
        switch self {
        case .day: "Jour"
        case .week: "Semaine"
        case .month: "Mois"
        case .year: "Année"
        case .all: "Depuis toujours"
        }
    }
}
