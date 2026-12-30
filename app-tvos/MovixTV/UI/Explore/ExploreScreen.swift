import SwiftUI

/// Pages ouvertes depuis « Explorer ».
enum ExplorePage: Hashable {
    case topTen, sagas, calendar, surprise
    /// Regarder à plusieurs : salons publics et entrée par code.
    case parties
    case discover(DiscoverFilter)
    case saga(Saga)
    /// Carte des liens autour d'un titre ou d'un artiste ; `nil` : choix du point de départ.
    case cineGraph(CineEntity?)
    /// Listes publiées par les membres, et l'une d'elles.
    case sharedLists
    case sharedList(SharedList)
    /// Bilan de l'année du profil.
    case year
    /// Titres demandés par les membres, et l'une de ces demandes.
    case requests
    case request(TitleRequest)
}

struct ExploreDestination: View {
    let page: ExplorePage

    var body: some View {
        switch page {
        case .topTen: TopTenScreen()
        case .sagas: SagasScreen()
        case .calendar: CalendarScreen()
        case .surprise: SurpriseScreen()
        case .parties: PartiesScreen()
        case .discover(let filter): DiscoverScreen(filter: filter)
        case .saga(let saga): SagaScreen(saga: saga)
        case .cineGraph(let center): CineGraphScreen(center: center)
        case .sharedLists: SharedListsScreen()
        case .sharedList(let list): SharedListScreen(list: list)
        case .year: YearScreen()
        case .requests: RequestsScreen()
        case .request(let request): RequestScreen(request: request)
        }
    }
}

/// « Explorer » : pages du site qui ne sont pas des rangées, plateformes, genres et origines.
struct ExploreScreen: View {
    @Environment(AppModel.self) private var model
    @Environment(Router.self) private var router
    @Environment(\.rootFocus) private var rootFocus
    @State private var providers: [StreamingProvider] = []
    @State private var movieGenres: [Genre] = []
    @State private var tvGenres: [Genre] = []

    private static let pages: [(page: ExplorePage, title: LocalizedStringKey, icon: String)] = [
        (.topTen, "Top 10 de Movix", "trophy"),
        (.sagas, "Sagas", "square.stack.3d.up"),
        (.calendar, "Calendrier", "calendar"),
        (.surprise, "Au hasard", "dice"),
        (.discover(DiscoverFilter()), "Filtrer", "slider.horizontal.3"),
        (.parties, "WatchParty", "play.square.stack"),
        (.cineGraph(nil), "CinéGraph", "point.3.connected.trianglepath.dotted"),
        (.sharedLists, "Listes partagées", "person.2"),
        (.year, "Mon année", "chart.bar"),
        (.requests, "Demandes", "text.badge.plus"),
    ]

    /// Pages ouvertes à ce profil.
    private var pages: [(page: ExplorePage, title: LocalizedStringKey, icon: String)] {
        Self.pages.filter {
            switch $0.page {
            // Sans restriction d'âge côté serveur.
            case .sharedLists, .requests, .parties, .cineGraph: model.accounts.ageLimit == 0
            case .year: model.accounts.account != nil && model.accounts.ageLimit == 0
            default: true
            }
        }
    }

    var body: some View {
        ScrollView(.vertical) {
            VStack(alignment: .leading, spacing: 48) {
                ScreenTitle(text: Text("Explorer"))
                    .padding(.leading, Theme.Layout.contentLeading)
                row(nil) {
                    ForEach(Array(pages.enumerated()), id: \.offset) { index, entry in
                        Button { router.path.append(.explore(entry.page)) } label: {
                            ExploreTile(title: Text(entry.title), icon: entry.icon)
                        }
                        .buttonStyle(CardButtonStyle())
                        .prefersRootFocus(index == 0, in: rootFocus)
                    }
                }
                if !providers.isEmpty {
                    row("Plateformes") {
                        ForEach(providers) { provider in
                            Button { open(DiscoverFilter(provider: provider.id)) } label: { ProviderCard(provider: provider) }
                                .buttonStyle(CardButtonStyle())
                        }
                    }
                }
                genres("Genres de films", movieGenres, .movie)
                genres("Genres de séries", tvGenres, .tv)
                row("Origines") {
                    ForEach(DiscoverOrigin.allCases, id: \.self) { origin in
                        Button { open(DiscoverFilter(type: .tv, origin: origin)) } label: { Text(origin.label) }
                            .buttonStyle(PillButtonStyle())
                    }
                }
            }
            .padding(.top, 72)
            .padding(.bottom, 120)
        }
        .scrollClipDisabled()
        .claimRootFocus(on: 0)
        .task(id: model.catalogRevision) {
            async let platforms = model.api.providers()
            async let movies = model.api.genres(.movie)
            async let series = model.api.genres(.tv)
            // Sans clé ou sans réseau, les pages du haut restent ouvertes.
            providers = (try? await platforms) ?? []
            movieGenres = (try? await movies) ?? []
            tvGenres = (try? await series) ?? []
        }
    }

    private func open(_ filter: DiscoverFilter) { router.path.append(.explore(.discover(filter))) }

    @ViewBuilder
    private func genres(_ title: LocalizedStringKey, _ list: [Genre], _ type: MediaType) -> some View {
        if !list.isEmpty {
            row(title) {
                ForEach(list) { genre in
                    Button { open(DiscoverFilter(type: type, genres: [genre.id])) } label: { Text(verbatim: genre.name) }
                        .buttonStyle(PillButtonStyle())
                }
            }
        }
    }

    private func row<Content: View>(_ title: LocalizedStringKey?, @ViewBuilder content: () -> Content) -> some View {
        VStack(alignment: .leading, spacing: 16) {
            if let title { RowTitle(text: Text(title)) }
            ScrollView(.horizontal) {
                HStack(spacing: Theme.Layout.rowSpacing) { content() }
                    .padding(.horizontal, Theme.Layout.contentLeading)
                    .padding(.vertical, 20)
            }
            .scrollClipDisabled()
        }
        .focusSection()
    }
}

private struct ExploreTile: View {
    let title: Text
    let icon: String
    @Environment(\.cardState) private var state

    var body: some View {
        VStack(alignment: .leading) {
            Image(systemName: icon)
                .font(.system(size: 44, weight: .semibold))
                .foregroundStyle(Theme.accent)
            Spacer()
            title
                .font(Theme.body(28, weight: .semibold))
                .foregroundStyle(Theme.text)
                .lineLimit(1)
                .minimumScaleFactor(0.7)
        }
        .padding(28)
        .frame(width: 300, height: 190, alignment: .leading)
        .background(RoundedRectangle(cornerRadius: Theme.Layout.cornerRadius).fill(Theme.surface))
        .cardFocusEffect(state)
    }
}

private struct ProviderCard: View {
    let provider: StreamingProvider
    @Environment(\.cardState) private var state

    var body: some View {
        RemoteImage(url: TmdbImage.profile(provider.logoPath), maxPixel: 185)
            .frame(width: 140, height: 140)
            .clipShape(RoundedRectangle(cornerRadius: 28))
            .cardFocusEffect(state)
            .accessibilityLabel(Text(verbatim: provider.name))
    }
}

extension DiscoverOrigin {
    var label: LocalizedStringKey {
        switch self {
        case .french: "Françaises"
        case .american: "Américaines"
        case .british: "Britanniques"
        case .korean: "K-Drama"
        case .japanese: "Japonaises"
        case .chinese: "Chinoises"
        case .thai: "Thaïlandaises"
        case .turkish: "Turques"
        case .indian: "Indiennes"
        case .spanish: "Hispaniques"
        case .nordic: "Nordiques"
        }
    }
}

extension DiscoverSort {
    var label: LocalizedStringKey {
        switch self {
        case .popular: "Popularité"
        case .rating: "Mieux notés"
        case .newest: "Plus récents"
        case .oldest: "Plus anciens"
        case .votes: "Plus votés"
        }
    }
}
