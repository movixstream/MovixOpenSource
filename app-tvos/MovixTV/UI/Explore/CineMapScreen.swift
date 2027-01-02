import SwiftUI

/// CinéGraph : un titre ou un artiste au centre, et autour ce qui lui est lié, une rangée par raison.
struct CineGraphScreen: View {
    /// `nil` : choix du point de départ.
    let center: CineEntity?

    var body: some View {
        ZStack(alignment: .topLeading) {
            Theme.background.ignoresSafeArea()
            if let center { CineMapScreen(center: center) } else { CineStartScreen() }
        }
        .ignoresSafeArea()
        .toolbar(.hidden, for: .navigationBar)
    }
}

/// Bouton de la fiche d'un titre ou d'un artiste vers sa carte. Un profil limité ne l'a pas.
struct CineGraphButton: View {
    let entity: CineEntity
    @Environment(AppModel.self) private var model
    @Environment(Router.self) private var router

    var body: some View {
        if model.accounts.ageLimit == 0 {
            IconAction(title: "CinéGraph", icon: "point.3.connected.trianglepath.dotted") { router.path.append(.explore(.cineGraph(entity))) }
        }
    }
}

// MARK: Point de départ

private struct CineStartScreen: View {
    @Environment(AppModel.self) private var model
    @Environment(Router.self) private var router
    @State private var query = ""
    @State private var trending: [CineEntity] = []
    @State private var found: [CineEntity]?
    @State private var failed = false
    @State private var attempt = 0
    @FocusState private var card: String?

    private var typed: String { query.trimmingCharacters(in: .whitespaces) }

    var body: some View {
        ScrollView(.vertical) {
            VStack(alignment: .leading, spacing: 44) {
                VStack(alignment: .leading, spacing: 20) {
                    ScreenTitle(text: Text("CinéGraph"))
                    Text("Choisis un film, une série ou un artiste : la carte montre ce qui y est lié, et pourquoi.")
                        .font(Theme.body(28))
                        .foregroundStyle(Theme.textMuted)
                }
                InputField(label: String(localized: "Film, série, artiste", bundle: L10n.bundle), text: $query)
                    .frame(width: 900, height: 92)
                    .focusSection()
                if typed.count < 2 { Text("Tendances").font(Theme.body(30, weight: .semibold)).foregroundStyle(Theme.text) }
                if failed {
                    LoadFailure("Catalogue injoignable") { attempt += 1 }
                } else if let shown = typed.count < 2 ? (trending.isEmpty ? nil : trending) : found {
                    if shown.isEmpty { Text("Aucun résultat.").font(Theme.body(28)).foregroundStyle(Theme.textMuted) } else { grid(shown) }
                } else {
                    Waiting()
                }
            }
            .padding(.leading, Theme.Layout.pageLeading)
            .padding(.trailing, Theme.Layout.pageTrailing)
            .padding(.vertical, 72)
        }
        .scrollClipDisabled()
        .opensOnCard(trending.first?.id, $card)
        .task(id: "\(typed)|\(attempt)|\(model.catalogRevision)") { await load() }
    }

    /// Type, année et note : un film et une série du même nom ne se confondent plus.
    private func caption(_ entity: CineEntity) -> String {
        if entity.kind == .person { return entity.knownFor ?? "" }
        let type = entity.kind == .tv ? String(localized: "Série", bundle: L10n.bundle) : String(localized: "Film", bundle: L10n.bundle)
        let rating = entity.rating.flatMap { $0 > 0 ? "★ " + Format.rating($0, locale: L10n.locale) : nil }
        return [type, entity.year, rating].compactMap { $0 }.joined(separator: " · ")
    }

    private func grid(_ entities: [CineEntity]) -> some View {
        LazyVGrid(columns: Theme.Layout.posterColumns, alignment: .leading, spacing: Theme.Layout.gridSpacing) {
            ForEach(entities) { entity in
                Button { router.path.append(.explore(.cineGraph(entity))) } label: {
                    CineCard(entity: entity, caption: caption(entity), color: Theme.textMuted)
                }
                .buttonStyle(CardButtonStyle())
                .focused($card, equals: entity.id)
            }
        }
        .focusSection()
    }

    private func load() async {
        failed = false
        do {
            if typed.count < 2 {
                found = nil
                if trending.isEmpty { trending = try await model.cineGraph.trending() }
            } else {
                // Une recherche par pause dans la frappe, pas par lettre.
                try await Task.sleep(for: .milliseconds(300))
                let results = try await model.cineGraph.search(typed)
                try Task.checkCancellation()
                found = results
            }
        } catch {
            if !Task.isCancelled { failed = true }
        }
    }
}

// MARK: La carte

private struct CineMapScreen: View {
    let center: CineEntity
    @Environment(AppModel.self) private var model
    @Environment(Router.self) private var router
    @State private var map: CineMap?
    @State private var failed = false
    @State private var selected: Selection?
    @State private var attempt = 0
    @FocusState private var sheet: Bool?

    private struct Selection: Identifiable { var id: String }

    /// Étapes parcourues pour arriver ici, celle-ci comprise ; Menu les remonte.
    private var trail: [String] {
        router.path.reversed().prefix { if case .explore(.cineGraph(.some)) = $0 { true } else { false } }.reversed().compactMap {
            if case .explore(.cineGraph(let step)) = $0 { step?.title } else { nil }
        }
    }

    var body: some View {
        ZStack(alignment: .topLeading) {
            if let map {
                ScrollView(.vertical) {
                    VStack(alignment: .leading, spacing: 56) {
                        header(map).padding(.top, 80)
                        if map.zones.isEmpty {
                            Text("Pas assez de liens trouvés autour de « \(map.root.title) ».").font(Theme.body(28)).foregroundStyle(Theme.textMuted)
                        }
                        ForEach(map.zones) { zone in
                            CineZoneRow(zone: zone, map: map) { selected = Selection(id: $0) }
                        }
                    }
                    .padding(.leading, 168)
                    .padding(.trailing, Theme.Layout.pageTrailing)
                    .padding(.bottom, 100)
                    .cornerBackdrop(map.root.backdrop)
                }
                .scrollClipDisabled()
            } else if failed {
                MessageView(title: "Carte injoignable", message: "Vérifie la connexion de la télé, puis réessaie.",
                            action: "Réessayer") { attempt += 1 }
                    .padding(.leading, Theme.Layout.railWidth)
            } else {
                VStack(spacing: 24) {
                    ProgressView()
                    Text("Recherche des liens…").font(Theme.body(28)).foregroundStyle(Theme.textMuted)
                }
                .frame(maxWidth: .infinity, maxHeight: .infinity)
            }
        }
        .opensOnCard(map == nil ? nil : true, $sheet)
        .task(id: "\(attempt)|\(model.catalogRevision)") {
            failed = false
            do { map = try await model.cineGraph.map(center) } catch { if !Task.isCancelled { failed = true } }
        }
        .fullScreenCover(item: $selected) { selection in
            if let map {
                CineWhyScreen(map: map, key: selection.id, open: open, explore: explore)
                    .environment(\.locale, model.language.locale)
                    .followsReducedMotion()
            }
        }
    }

    private func header(_ map: CineMap) -> some View {
        HStack(alignment: .center, spacing: 48) {
            CineImage(entity: map.root, size: map.root.kind == .person ? 240 : 200)
            VStack(alignment: .leading, spacing: 18) {
                Text(verbatim: trail.count > 1 ? trail.suffix(4).joined(separator: "  ›  ") : "CinéGraph")
                    .font(Theme.body(26, weight: .semibold))
                    .foregroundStyle(Theme.accent)
                    .lineLimit(1)
                Text(verbatim: map.root.title)
                    .font(Theme.display(72, extraBold: true))
                    .foregroundStyle(Theme.text)
                    .lineLimit(2)
                CineMeta(entity: map.root, genres: map.genres)
                Button { open(map.root) } label: { map.root.kind == .person ? Text("Voir le profil") : Text("Voir la fiche") }
                    .buttonStyle(PillButtonStyle())
                    .focused($sheet, equals: true)
                    .padding(.top, 10)
            }
            .frame(maxWidth: 1200, alignment: .leading)
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .focusSection()
    }

    private func open(_ entity: CineEntity) {
        selected = nil
        if let item = entity.item { router.open(item) } else { router.open(entity.member) }
    }

    private func explore(_ entity: CineEntity) {
        selected = nil
        // Titre déjà sur le chemin : on y revient, au lieu de l'ajouter une seconde fois.
        if let known = router.path.indices.suffix(trail.count).first(where: {
            if case .explore(.cineGraph(let step)) = router.path[$0] { step?.id == entity.id } else { false }
        }) {
            router.path.removeSubrange((known + 1)...)
        } else {
            router.path.append(.explore(.cineGraph(entity)))
        }
    }
}

/// Une raison : son titre dans sa couleur, et ce qu'elle relie au centre.
/// Le lien précis de la vignette sélectionnée remplace la description, sans que rien ne bouge.
private struct CineZoneRow: View {
    let zone: CineZone
    let map: CineMap
    let select: (String) -> Void
    @FocusState private var focused: String?

    private var caption: String {
        focused.flatMap { map.items[$0] }.flatMap { CineText.reasons($0, map).first } ?? CineText.about(zone, map)
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 20) {
            VStack(alignment: .leading, spacing: 6) {
                Label { Text(verbatim: CineText.title(zone, map)) } icon: { Image(systemName: zone.kind.icon) }
                    .font(Theme.display(34))
                    .foregroundStyle(zone.kind.color)
                Text(verbatim: caption)
                    .font(Theme.body(25, weight: .medium))
                    .foregroundStyle(focused == nil ? Theme.textMuted : Theme.text)
                    .lineLimit(1)
            }
            ScrollView(.horizontal) {
                LazyHStack(alignment: .top, spacing: Theme.Layout.rowSpacing) {
                    ForEach(map.items(of: zone)) { item in
                        Button { select(item.id) } label: { CineCard(entity: item.entity, caption: CineText.chip(item), color: zone.kind.color) }
                            .buttonStyle(CardButtonStyle())
                            .focused($focused, equals: item.id)
                    }
                }
                .padding(.vertical, 20)
            }
            .scrollClipDisabled()
        }
        // Le fil qui relie les zones au centre.
        .background(alignment: .leading) {
            Capsule().fill(zone.kind.color.opacity(focused == nil ? 0.35 : 1)).frame(width: 5).offset(x: -40)
                .animation(.easeOut(duration: 0.15), value: focused == nil)
        }
        .focusSection()
    }
}

/// Affiche, ou portrait rond.
private struct CineImage: View {
    let entity: CineEntity
    let size: CGFloat

    var body: some View {
        if entity.kind == .person {
            PersonPhoto(name: entity.title, path: entity.image, size: size, large: size > 200)
        } else {
            RemoteImage(url: TmdbImage.poster(entity.image), maxPixel: Int(size * 2))
                .frame(width: size, height: size * 1.5)
                .clipShape(RoundedRectangle(cornerRadius: Theme.Layout.cornerRadius))
        }
    }
}

/// Vignette : image, nom, et la raison dans la couleur de sa zone.
private struct CineCard: View {
    let entity: CineEntity
    let caption: String
    let color: Color
    @Environment(\.cardState) private var state

    var body: some View {
        VStack(spacing: 16) {
            if entity.kind == .person {
                PersonPhoto(name: entity.title, path: entity.image, size: CastCard.photo)
                    .cardFocusEffect(state)
            } else {
                CineImage(entity: entity, size: Theme.Layout.poster.width).cardFocusEffect(state)
            }
            VStack(spacing: 4) {
                Text(verbatim: entity.title)
                    .font(Theme.body(24, weight: .semibold))
                    .foregroundStyle(state.focused ? Theme.text : Theme.text.opacity(0.85))
                Text(verbatim: caption).font(Theme.body(22, weight: .medium)).foregroundStyle(color)
            }
            .lineLimit(2)
            .multilineTextAlignment(.center)
            .offset(y: state.focused ? 10 : 0)
            .animation(.easeOut(duration: 0.15), value: state.focused)
        }
        .frame(width: entity.kind == .person ? CastCard.photo : Theme.Layout.poster.width)
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(Text(verbatim: "\(entity.title), \(caption)"))
    }
}

private struct CineMeta: View {
    let entity: CineEntity
    var genres: [String] = []
    @Environment(\.locale) private var locale

    var body: some View {
        HStack(spacing: 24) {
            switch entity.kind {
            case .movie: Badge(text: "Film")
            case .tv: Badge(text: "Série")
            case .person: Badge(text: "Artiste")
            }
            if let year = entity.year { Text(verbatim: year) }
            if let rating = entity.rating {
                HStack(spacing: 6) {
                    Image(systemName: "star.fill").font(.system(size: 22))
                    Text(verbatim: Format.rating(rating, locale: locale))
                }
                .foregroundStyle(Theme.text)
            }
            if !genres.isEmpty { Text(verbatim: MetaLine.genres(genres)).lineLimit(1) }
        }
        .font(Theme.body(27, weight: .medium))
        .foregroundStyle(Theme.textMuted)
    }
}

// MARK: « Pourquoi c'est là ? »

private struct CineWhyScreen: View {
    let map: CineMap
    @State var key: String
    let open: (CineEntity) -> Void
    let explore: (CineEntity) -> Void
    @FocusState private var onExplore: Bool

    var body: some View {
        ZStack {
            Theme.background.ignoresSafeArea()
            if let item = map.items[key] {
                ScrollView(.vertical) {
                    VStack(alignment: .leading, spacing: 44) {
                        VStack(alignment: .leading, spacing: 14) {
                            Text("Pourquoi c'est là ?").font(Theme.body(27, weight: .semibold)).foregroundStyle(item.zone.color)
                            Text(verbatim: item.entity.title)
                                .font(Theme.display(80, extraBold: true)).foregroundStyle(Theme.text).lineLimit(2)
                            CineMeta(entity: item.entity)
                            if let overview = item.entity.overview, !overview.isEmpty {
                                Text(verbatim: overview).font(Theme.body(27)).foregroundStyle(Theme.textSoft).lineLimit(4)
                                    .frame(maxWidth: 1040, alignment: .leading)
                            }
                        }
                        link(item)
                        VStack(alignment: .leading, spacing: 12) {
                            ForEach(CineText.reasons(item, map), id: \.self) { reason in
                                HStack(alignment: .firstTextBaseline, spacing: 16) {
                                    Circle().fill(item.zone.color).frame(width: 10, height: 10)
                                    Text(verbatim: reason).font(Theme.body(30)).foregroundStyle(Theme.text)
                                }
                            }
                        }
                        HStack(spacing: Theme.Layout.buttonSpacing) {
                            Button { explore(item.entity) } label: { Label("Explorer d'ici", systemImage: "point.3.connected.trianglepath.dotted") }
                                .buttonStyle(PillButtonStyle())
                                .focused($onExplore)
                            Button { open(item.entity) } label: { item.entity.kind == .person ? Text("Voir le profil") : Text("Voir la fiche") }
                                .buttonStyle(PillButtonStyle())
                        }
                        .focusSection()
                        linked(item.related.compactMap { map.items[$0] })
                    }
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .padding(.leading, Theme.Layout.pageLeading)
                    .padding(.trailing, Theme.Layout.pageTrailing)
                    .padding(.vertical, 96)
                }
                .scrollClipDisabled()
                .ignoresSafeArea()
                .id(key)
            }
        }
        .defaultFocus($onExplore, true)
    }

    /// Le lien en image : le centre, ce qui relie, l'élément.
    private func link(_ item: CineItem) -> some View {
        let bridge = CineText.bridge(item), color = item.zone.color
        return HStack(spacing: 28) {
            CineImage(entity: map.root, size: 150)
            Capsule().fill(color.opacity(0.6)).frame(width: 110, height: 4)
            VStack(spacing: 14) {
                if !bridge.entities.isEmpty {
                    HStack(spacing: -22) {
                        ForEach(bridge.entities.prefix(4)) { CineImage(entity: $0, size: $0.kind == .person ? 110 : 84) }
                    }
                }
                if !bridge.label.isEmpty {
                    Text(verbatim: bridge.label).font(Theme.body(24, weight: .semibold)).foregroundStyle(color).lineLimit(2).multilineTextAlignment(.center)
                }
            }
            .frame(maxWidth: 420)
            Capsule().fill(color.opacity(0.6)).frame(width: 110, height: 4)
            CineImage(entity: item.entity, size: 150)
        }
        .fixedSize(horizontal: true, vertical: false)
        .accessibilityHidden(true)
    }

    @ViewBuilder
    private func linked(_ items: [CineItem]) -> some View {
        if !items.isEmpty {
            VStack(alignment: .leading, spacing: 20) {
                Text("Aussi lié dans cette carte").font(Theme.body(30, weight: .semibold)).foregroundStyle(Theme.text)
                ScrollView(.horizontal) {
                    LazyHStack(alignment: .top, spacing: Theme.Layout.rowSpacing) {
                        ForEach(items) { item in
                            Button { key = item.id; onExplore = true } label: { CineCard(entity: item.entity, caption: CineText.chip(item), color: item.zone.color) }
                                .buttonStyle(CardButtonStyle())
                        }
                    }
                    .padding(.vertical, 20)
                }
                .scrollClipDisabled()
            }
            .focusSection()
        }
    }
}
