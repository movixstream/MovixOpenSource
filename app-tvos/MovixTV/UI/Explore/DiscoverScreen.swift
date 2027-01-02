import SwiftUI

/// Grille de titres choisis par filtres : type, genres, tri, années, note, plateforme et origine.
struct DiscoverScreen: View {
    @State var filter: DiscoverFilter

    @Environment(AppModel.self) private var model
    @State private var providers: [StreamingProvider] = []
    @State private var providersType: MediaType?
    @State private var opened: DiscoverPart?
    @FocusState private var onType: Bool

    var body: some View {
        PagedGrid(spec: filter.spec) {
            VStack(alignment: .leading, spacing: Theme.Layout.titleGap - 12) {
                ScreenTitle(text: title)
                ScrollView(.horizontal) {
                    HStack(spacing: Theme.Layout.buttonSpacing) { controls }
                        .padding(.vertical, 12)
                }
                .scrollClipDisabled()
                .focusSection()
                if let opened { choiceRow(opened) }
            }
        }
        .task(id: "\(model.catalogRevision)|\(filter.type)") {
            let type = filter.type
            // Jamais la liste de l'autre type, même si celle-ci ne vient pas.
            if providersType != type { providers = [] }
            guard let found = try? await model.api.providers(type), !Task.isCancelled else { return }
            (providers, providersType) = (found, type)
        }
    }

    private var genres: [Genre] { GenreNames.sorted(filter.type) }

    private var title: Text {
        if let provider = providers.first(where: { $0.id == filter.provider }) { return Text(verbatim: provider.name) }
        if let genre = genres.first(where: { filter.genres.contains($0.id) }) { return Text(verbatim: genre.name) }
        return filter.type == .movie ? Text("Films") : Text("Séries")
    }

    @ViewBuilder
    private var controls: some View {
        Button { filter = filter.with(type: filter.type == .movie ? .tv : .movie) } label: {
            Label(filter.type == .movie ? "Films" : "Séries", systemImage: "arrow.left.arrow.right")
        }
        .buttonStyle(PillButtonStyle())
        .focused($onType)
        ForEach(DiscoverPart.allCases, id: \.self) { part in
            Button { opened = opened == part ? nil : part } label: {
                HStack(spacing: 12) {
                    (value(part) ?? Text(part.label)).lineLimit(1)
                    Image(systemName: opened == part ? "chevron.up" : "chevron.down").font(.system(size: 18, weight: .bold))
                }
            }
            // Filtre déjà réglé : gris plus clair, comme sur Android TV.
            .buttonStyle(PillButtonStyle(selected: isSet(part) ? true : nil, idle: isSet(part) ? Theme.text.opacity(0.28) : Theme.chip))
            .accessibilityLabel(Text(part.label))
        }
        if filter != DiscoverFilter(type: filter.type) {
            // « Effacer » disparaît : le premier bouton prend le focus.
            Button {
                onType = true
                filter = DiscoverFilter(type: filter.type)
            } label: { Label("Effacer (filtres)", systemImage: "xmark") }
                .buttonStyle(PillButtonStyle())
        }
    }

    /// Une plateforme absente de l'autre type n'a plus de nom à montrer, mais filtre toujours.
    private func isSet(_ part: DiscoverPart) -> Bool {
        value(part) != nil || (part == .provider && filter.provider != nil)
    }

    /// Valeur choisie pour une partie du filtre ; `nil` quand elle ne filtre rien.
    private func value(_ part: DiscoverPart) -> Text? {
        switch part {
        case .genres: genreNames
        case .sort: filter.sort == .popular ? nil : Text(filter.sort.label)
        case .years: filter.years.map(Self.years)
        case .rating: filter.minRating > 0 ? Text(verbatim: "★ \(filter.minRating)+") : nil
        case .provider: providers.first { $0.id == filter.provider }.map { Text(verbatim: $0.name) }
        case .origin: filter.origin.map { Text($0.label) }
        }
    }

    private struct Choice {
        var label: Text
        var selected: Bool
        var apply: (inout DiscoverFilter) -> Void
    }

    private func choices(_ part: DiscoverPart) -> [Choice] {
        let all = Text("Toutes")
        switch part {
        case .genres:
            return genres.map { genre in
                Choice(label: Text(verbatim: genre.name), selected: filter.genres.contains(genre.id)) { $0.genres.formSymmetricDifference([genre.id]) }
            }
        case .sort:
            return DiscoverSort.allCases.map { sort in Choice(label: Text(sort.label), selected: filter.sort == sort) { $0.sort = sort } }
        case .years:
            return [Choice(label: all, selected: filter.years == nil) { $0.years = nil }]
                + Self.yearChoices.map { years in Choice(label: Self.years(years), selected: filter.years == years) { $0.years = years } }
        case .rating:
            return [Choice(label: all, selected: filter.minRating == 0) { $0.minRating = 0 }]
                + [5, 6, 7, 8].map { note in Choice(label: Text(verbatim: "★ \(note)+"), selected: filter.minRating == note) { $0.minRating = note } }
        case .provider:
            return [Choice(label: all, selected: filter.provider == nil) { $0.provider = nil }]
                + providers.map { one in Choice(label: Text(verbatim: one.name), selected: filter.provider == one.id) { $0.provider = one.id } }
        case .origin:
            return [Choice(label: all, selected: filter.origin == nil) { $0.origin = nil }]
                + DiscoverOrigin.allCases.map { origin in Choice(label: Text(origin.label), selected: filter.origin == origin) { $0.origin = origin } }
        }
    }

    /// Choix de la partie ouverte, sous les filtres. La rangée reste ouverte : le focus ne bouge pas.
    private func choiceRow(_ part: DiscoverPart) -> some View {
        ScrollView(.horizontal) {
            HStack(spacing: Theme.Layout.choiceSpacing) {
                ForEach(Array(choices(part).enumerated()), id: \.offset) { _, choice in
                    Button { choice.apply(&filter) } label: { choice.label.lineLimit(1) }
                        .buttonStyle(PillButtonStyle(selected: choice.selected, compact: true))
                }
            }
            .padding(.vertical, 12)
        }
        .scrollClipDisabled()
        .focusSection()
        .id(part)
    }

    private var genreNames: Text? {
        let names = genres.filter { filter.genres.contains($0.id) }.map(\.name)
        return names.isEmpty ? nil : Text(verbatim: names.count > 2 ? "\(names[0]) +\(names.count - 1)" : names.joined(separator: ", "))
    }

    /// Les cinq dernières années, puis les décennies.
    static var yearChoices: [ClosedRange<Int>] {
        let now = Calendar.current.component(.year, from: Date())
        return (0..<5).map { (now - $0)...(now - $0) } + stride(from: now / 10 * 10, through: 1950, by: -10).map { $0...($0 + 9) }
    }

    static func years(_ range: ClosedRange<Int>) -> Text {
        range.count == 1 ? Text(verbatim: String(range.lowerBound)) : Text("Années \(String(range.lowerBound))")
    }
}

/// Parties du filtre, chacune avec sa rangée de choix.
enum DiscoverPart: CaseIterable, Hashable {
    case genres, sort, years, rating, provider, origin

    var label: LocalizedStringKey {
        switch self {
        case .genres: "Genres"
        case .sort: "Tri"
        case .years: "Année"
        case .rating: "Note"
        case .provider: "Plateforme"
        case .origin: "Origine"
        }
    }
}
