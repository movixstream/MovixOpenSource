import SwiftUI

/// Accueil, Films, Séries et Animés : même écran, autre registre.
struct BrowseScreen: View {
    let page: BrowsePage

    @Environment(AppModel.self) private var model
    @Environment(Router.self) private var router
    @Environment(\.rootFocus) private var rootFocus

    private enum LoadState {
        case loading, loaded([CatalogRow]), missingKey, failed, ageUnknown, emptyForProfile
    }

    @State private var state: LoadState = .loading
    /// `catalogRevision` pour laquelle `state` a été chargé.
    @State private var loadedRevision: Int?
    /// `tasteProfile` pour lequel `state` a été chargé.
    @State private var loadedProfile: String?
    @State private var heroKey: String?
    /// Genre choisi en haut de la page ; `nil` : les rangées.
    @State private var genre: Int?
    @State private var heroDetails: Details?
    /// Épisode à reprendre de la bannière.
    @State private var heroEpisode: Episode?
    /// « Reprendre » filtré pour un profil limité.
    @State private var allowedContinue: [ContinueEntry] = []
    @State private var allowedRevision: Int?
    @FocusState private var focusedCard: String?
    /// Dans chaque rangée plutôt qu'en tête de liste : amenée en haut par `scrollTo`, elle garde son titre sous le fondu.
    private static let rowTop: CGFloat = 36
    /// La personne a déjà bougé sur la page : plus rien ne déplace son choix.
    @State private var moved = false
    /// La page pose elle-même la sélection : ce n'est pas un geste.
    @State private var placing = false
    /// Place de la carte « Reprendre » choisie, partie pendant qu'un autre écran couvrait la page.
    @State private var lostPlace: Int?
    /// « Reprendre » est apparue pendant qu'un écran couvrait la page.
    @State private var bornCovered = false

    /// Autre profil, clé ou langue : rien de l'ancien chargement ne se montre en attendant le nouveau.
    private var visibleState: LoadState {
        loadedRevision == model.catalogRevision && loadedProfile == tasteProfile ? state : .loading
    }

    /// Profil dont l'accueil montre les recommandations : un autre profil, même sans restriction, ne les voit jamais.
    private var tasteProfile: String? {
        page == .home && Recommendations.enabled(model.store.values) ? model.accounts.account?.profileId : nil
    }

    var body: some View {
        ZStack(alignment: .topLeading) {
            switch visibleState {
            case .loading:
                EmptyRows()
            case .missingKey:
                MessageView(
                    title: "Ajoute ta clé TMDB",
                    message: "Les affiches et les fiches viennent de TMDB. Crée une clé gratuite sur themoviedb.org, puis entre-la dans les paramètres.",
                    action: "Ouvrir les paramètres"
                ) { router.show(.settings) }
            case .failed:
                MessageView(
                    title: "Impossible de charger le catalogue",
                    message: "Vérifie la connexion de la télé, puis réessaie.",
                    action: "Réessayer"
                ) { Task { await load() } }
            case .ageUnknown:
                MessageView(
                    title: "Restriction d'âge inconnue",
                    message: "Le serveur Movix ne répond pas : la restriction d'âge de ce profil ne peut pas être vérifiée, rien n'est affiché.",
                    action: "Réessayer"
                ) { Task { await load() } }
            case .emptyForProfile:
                MessageView(
                    title: "Rien pour ce profil ici",
                    message: "Les titres de cette page dépassent la restriction d'âge du profil (\(model.accounts.ageLimit ?? 0)+).",
                    action: "Réessayer"
                ) { Task { await load() } }
            case .loaded(let rows):
                if let genre {
                    GenreContent(spec: GenrePages.spec(page, genre: genre))
                        // Autre genre ou autre profil : rien de l'ancien ne reste, ni la grille ni le bandeau.
                        .id("\(genre)|\(model.catalogRevision)")
                } else {
                    loaded(rows)
                }
                if page != .home { GenreBar(page: page, genre: $genre) }
            }
        }
        .task(id: LoadKey(revision: model.catalogRevision, homeRows: page == .home ? model.homeRows : nil, profile: tasteProfile)) { await load() }
        .task(id: model.unverifiedNext.map(\.key)) { await model.verifyNext() }
        .task(id: ContinueFilterKey(entries: model.continueWatching, revision: model.catalogRevision)) {
            guard page == .home, model.accounts.ageLimit != 0 else { return }
            let revision = model.catalogRevision
            let allowed = await model.catalog.allowedOnly(model.continueWatching) { TitleRef(type: $0.type, id: $0.id) }
            guard !Task.isCancelled else { return }
            allowedContinue = allowed
            allowedRevision = revision
        }
        .claimRootFocus(on: stateTag)
        .onChange(of: focusedCard) { old, key in
            // « Qui regarde ? » ou un avis passé par-dessus la page n'est pas un geste sur elle.
            if old != nil, !placing, case .loaded = visibleState, router.overlay?.returnsToCard != false { moved = true }
            // Une plateforme ou une saga ne change pas la bannière.
            guard let key, title(of: key) != nil else { return }
            withAnimation(.easeOut(duration: 0.2)) { heroKey = key }
        }
        .task(id: heroItem.map { $0.resume?.key ?? $0.item.key }) {
            // Infos de la bannière (genres, saisons) un court instant après le focus :
            // défiler vite ne lance pas une requête par carte.
            heroEpisode = nil
            // Épisode suivant de la même série : son titre reste affiché.
            if heroDetails?.item.key != heroItem?.item.key { heroDetails = nil }
            guard let hero = heroItem else { return }
            let item = hero.item
            try? await Task.sleep(for: .milliseconds(350))
            guard !Task.isCancelled else { return }
            let details = try? await model.catalog.details(type: item.type, id: item.id)
            guard !Task.isCancelled else { return }
            // Série d'animation : anime-sama peut tarder, la série s'affiche sans l'attendre.
            if details?.animation == true { heroDetails = details }
            let episode = await resumedEpisode(hero.resume)
            guard !Task.isCancelled else { return }
            // Ensemble : le résumé de la série ne passe pas avant celui de l'épisode.
            heroEpisode = episode
            heroDetails = details
        }
    }

    /// Change quand l'écran passe d'un état à l'autre : le focus est alors redonné au contenu.
    private var stateTag: String {
        switch visibleState {
        case .loading: "loading"
        case .missingKey: "missingKey"
        case .failed: "failed"
        case .ageUnknown: "ageUnknown"
        case .emptyForProfile: "emptyForProfile"
        // Sans le nombre de rangées : les dernières arrivées ne reprennent pas la sélection à la personne.
        case .loaded: "loaded"
        }
    }

    /// Bande-annonce du titre mis en avant : coupée dès qu'une fiche ou un lecteur
    /// passe par-dessus, ou si le réglage est désactivé.
    private var bannerVideo: String? {
        guard BannerTrailerSetting.enabled(), genre == nil, router.overlay == nil, router.path.isEmpty else { return nil }
        return heroDetails?.trailerKey
    }

    // MARK: Contenu

    private var continueEntries: [ContinueEntry] {
        guard page == .home else { return [] }
        // Sans restriction : la liste telle quelle, sans attendre.
        if model.accounts.ageLimit == 0 { return model.continueWatching }
        return allowedRevision == model.catalogRevision ? allowedContinue : []
    }

    private func loaded(_ rows: [CatalogRow]) -> some View {
        ZStack(alignment: .topLeading) {
            HeroBackdrop(path: heroItem?.item.backdropPath ?? heroDetails?.item.backdropPath,
                         video: bannerVideo)
                // Déborde sous le rail, sans élargir la page.
                .frame(width: 1920 - Theme.Layout.railWidth, alignment: .trailing)

            VStack(alignment: .leading, spacing: 0) {
                HeroInfo(item: heroItem?.item, details: heroDetails, resume: heroItem?.resume,
                         overview: heroItem?.resume?.bannerOverview(episode: heroEpisode, show: heroDetails?.item.overview, values: model.store.values))
                    .frame(height: 470, alignment: .bottomLeading)
                    .padding(.leading, Theme.Layout.contentLeading)

                ScrollViewReader { scroll in
                    ScrollView(.vertical) {
                        LazyVStack(alignment: .leading, spacing: Theme.Layout.rowGap - Self.rowTop) {
                            if !continueEntries.isEmpty {
                                ContinueRow(entries: continueEntries, focus: $focusedCard, firstFocus: true)
                                    .padding(.top, Self.rowTop)
                                    .id(ContinueRow.rowID)
                            }
                            ForEach(Array(rows.enumerated()), id: \.element.id) { index, row in
                                let first = index == 0 && continueEntries.isEmpty
                                Group {
                                    switch row.spec.source {
                                    case .providers: ProviderRow(row: row, focus: $focusedCard, firstFocus: first)
                                    case .sagas: HomeSagaRow(spec: row.spec, focus: $focusedCard)
                                    default: MediaRow(row: row, focus: $focusedCard, firstFocus: first)
                                    }
                                }
                                .padding(.top, Self.rowTop)
                            }
                        }
                        // La dernière rangée monte aussi jusqu'en haut, au lieu de laisser la précédente à moitié effacée.
                        .padding(.bottom, 240)
                    }
                    // « Reprendre », les recommandations ou une rangée d'abord en panne arrivent après les autres, parfois au-dessus :
                    // la page s'ouvre sur la plus haute si personne n'a encore bougé.
                    .onChange(of: rowOrder(rows)) { old, new in
                        let born = new.first == ContinueRow.rowID && old.first != ContinueRow.rowID
                        if born, covered, !moved { bornCovered = true }
                        guard !moved else {
                            // Sinon la rangée choisie reste à sa place : les nouvelles la pousseraient hors de l'écran.
                            guard let key = focusedCard, let row = key.split(separator: "|").first.map(String.init),
                                  let before = old.firstIndex(of: row), let after = new.firstIndex(of: row), after > before else { return }
                            scroll.scrollTo(row, anchor: .top)
                            // La première carte de la page change de rôle : refaite, elle perd la sélection.
                            if before == 0 { Task { await holdFocus($focusedCard, on: key) } }
                            return
                        }
                        guard let top = new.first, !old.contains(top), !covered || born, let card = firstCard(of: top, rows) else { return }
                        if router.keepsRail, case .rail = rootFocus?.wrappedValue { return }
                        scroll.scrollTo(top, anchor: .top)
                        placing = true
                        Task {
                            await holdFocus($focusedCard, on: card)
                            placing = false
                        }
                    }
                    // Carte choisie partie (film fini, retirée) : sans ça plus rien n'a le focus, et Retour quitte l'appli.
                    .onChange(of: continueEntries.map(\.mediaKey)) { old, new in
                        guard let key = heroKey, let place = old.firstIndex(where: { key == "\(ContinueRow.rowID)|\($0)" }),
                              !new.contains(old[place]) else { return }
                        if covered { lostPlace = place; return }
                        // Partie d'elle-même pendant que la personne est dans le rail : elle y reste.
                        if case .rail = rootFocus?.wrappedValue { return }
                        Task { await focusNeighbour(of: place, rows) }
                    }
                    .onChange(of: covered) { _, covered in
                        guard !covered else { return }
                        guard lostPlace != nil || bornCovered else {
                            // Épisode fini : sa carte est passée devant les autres, et tvOS ne lui rend pas toujours le focus.
                            guard let key = heroKey, key.hasPrefix("\(ContinueRow.rowID)|") else { return }
                            Task {
                                try? await Task.sleep(for: .milliseconds(450))
                                if case .rail = rootFocus?.wrappedValue { return }
                                guard !self.covered, focusedCard == nil, title(of: key) != nil else { return }
                                await holdFocus($focusedCard, on: key)
                            }
                            return
                        }
                        // Rangée née sous le lecteur, sans qu'une carte ait été choisie avant : la page s'ouvre sur elle.
                        let place = lostPlace ?? 0, toRow = bornCovered
                        (lostPlace, bornCovered) = (nil, false)
                        Task {
                            // Le temps que l'écran du dessus se ferme.
                            try? await Task.sleep(for: .milliseconds(450))
                            guard !self.covered else { return }
                            if toRow { scroll.scrollTo(ContinueRow.rowID, anchor: .top) }
                            await focusNeighbour(of: place, rows)
                        }
                    }
                    // Rangée née pendant que le lecteur couvrait la page : au retour, tvOS y pose le focus sans défiler jusqu'à elle.
                    .onChange(of: focusedCard) { old, key in
                        if old == nil, key?.hasPrefix("\(ContinueRow.rowID)|") == true { scroll.scrollTo(ContinueRow.rowID, anchor: .top) }
                        // Rangée basse : tvOS la montre sans défiler, et celle du dessus resterait coupée sous la bannière.
                        if let row = rows.first(where: { $0.spec.source == .providers }),
                           key?.hasPrefix("\(row.id)|") == true, old?.hasPrefix("\(row.id)|") != true {
                            withAnimation(.easeOut(duration: 0.3)) { scroll.scrollTo(row.id, anchor: .top) }
                        }
                    }
                }
                // Sur les côtés, la carte qui a le focus déborde librement ; en
                // haut, les rangées passées s'effacent sous la bannière au lieu
                // de recouvrir son titre et son résumé.
                .scrollClipDisabled()
                .mask {
                    VStack(spacing: 0) {
                        // Transparent jusqu'au bas de la rangée passée, plein dès le titre de la rangée choisie.
                        LinearGradient(stops: [.init(color: .clear, location: 0.8), .init(color: .black, location: 1)], startPoint: .top, endPoint: .bottom)
                            .frame(height: 42)
                        Color.black
                    }
                    .padding(.horizontal, -400)
                    .padding(.bottom, -400)
                }
            }
            // Les cartes, elles, s'arrêtent au rail.
            .clipped()
        }
    }

    /// Rangées de la page, de haut en bas.
    private func rowOrder(_ rows: [CatalogRow]) -> [String] {
        (continueEntries.isEmpty ? [] : [ContinueRow.rowID]) + rows.map(\.id)
    }

    /// Clé de la première carte d'une rangée ; `nil` : les sagas, qui chargent leurs cartes elles-mêmes.
    private func firstCard(of id: String, _ rows: [CatalogRow]) -> String? {
        if id == ContinueRow.rowID { return continueEntries.first.map { "\(id)|\($0.mediaKey)" } }
        guard let row = rows.first(where: { $0.id == id }) else { return nil }
        return (row.items.first?.key ?? row.providers.first.map { "\($0.id)" }).map { "\(id)|\($0)" }
    }

    /// Un lecteur ou une fiche est par-dessus la page.
    private var covered: Bool { router.overlay != nil || !router.path.isEmpty }

    /// La carte qui a pris la place de celle qui est partie, sinon la dernière, sinon la première des autres rangées.
    private func focusNeighbour(of place: Int, _ rows: [CatalogRow]) async {
        if !continueEntries.isEmpty {
            await holdFocus($focusedCard, on: "\(ContinueRow.rowID)|\(continueEntries[min(place, continueEntries.count - 1)].mediaKey)")
        } else if let row = rows.first(where: { !$0.items.isEmpty }) {
            await holdFocus($focusedCard, on: "\(row.id)|\(row.items[0].key)")
        }
    }

    // MARK: Bannière

    private func resumedEpisode(_ entry: ContinueEntry?) async -> Episode? {
        guard let entry, let season = entry.season, await !model.anime.resumesInAnimeMode(entry) else { return nil }
        return try? await model.catalog.episodes(tvId: entry.id, season: season).first { $0.number == entry.episode }
    }

    private struct HeroItem {
        var item: MediaItem
        var resume: ContinueEntry?
    }

    /// Titre de la carte qui a le focus, sinon le premier de la page.
    private var heroItem: HeroItem? {
        guard case .loaded(let rows) = visibleState else { return nil }
        if let found = heroKey.flatMap({ title(of: $0) }) { return found }
        if let entry = continueEntries.first { return HeroItem(item: entry.placeholderItem, resume: entry) }
        return rows.first { !$0.items.isEmpty }?.items.first.map { HeroItem(item: $0) }
    }

    /// Titre d'une carte, d'après sa clé « rangée|titre ».
    private func title(of key: String) -> HeroItem? {
        guard case .loaded(let rows) = visibleState else { return nil }
        let parts = key.split(separator: "|", maxSplits: 1).map(String.init)
        guard parts.count == 2 else { return nil }
        if parts[0] == ContinueRow.rowID {
            return continueEntries.first { $0.mediaKey == parts[1] }.map { HeroItem(item: $0.placeholderItem, resume: $0) }
        }
        return rows.first { $0.id == parts[0] }?.items.first { $0.key == parts[1] }.map { HeroItem(item: $0) }
    }

    // MARK: Chargement

    /// Rangées demandées d'abord : celles du premier écran.
    private static let firstWave = 6

    private func personalRows(_ specs: [RowSpec]) async -> [String: [CatalogRow]] {
        let model = model
        let found = await Catalog.within(.seconds(3)) { await model.recommendations() }
        guard let found = found ?? nil else { return [:] }
        return await model.catalog.recommended(specs, registry: model.registry, from: found)
    }

    private func providers() async -> [StreamingProvider] {
        let all = (try? await model.api.providers(limit: .max)) ?? []
        return model.registry.providers.compactMap { id in all.first { $0.id == id } }
    }

    /// Rangées dans l'ordre de l'accueil ; les sagas chargent elles-mêmes leurs cartes.
    nonisolated static func arrange(_ specs: [RowSpec], _ loaded: [CatalogRow], providers: [StreamingProvider] = [],
                                    personal: [String: [CatalogRow]] = [:]) -> [CatalogRow] {
        let byId = Dictionary(loaded.map { ($0.id, $0) }, uniquingKeysWith: { first, _ in first })
        return specs.flatMap { spec -> [CatalogRow] in
            switch spec.source {
            case .tmdb, .animeCatalogue: byId[spec.id].map { [$0] } ?? []
            case .providers: providers.isEmpty ? [] : [CatalogRow(spec: spec, items: [], providers: providers)]
            case .sagas: [CatalogRow(spec: spec, items: [])]
            case .because, .genres, .also: personal[spec.id] ?? []
            }
        }
    }

    private func load() async {
        if case .loaded = visibleState {} else { state = .loading }
        if loadedRevision != model.catalogRevision { moved = false }
        loadedRevision = model.catalogRevision
        loadedProfile = tasteProfile
        // Accueil : rangées choisies dans les réglages.
        let specs = page == .home
            ? model.registry.homeRows(model.homeRows, month: Calendar.current.component(.month, from: .now))
            : model.registry.rows(for: page)
        let personal = specs.filter { [.because, .genres, .also].contains($0.source) }
        // Demandées en même temps que le catalogue, attendues peu : le premier calcul du serveur peut être long.
        async let platforms = specs.contains { $0.source == .providers } ? providers() : []
        async let recommended = personal.isEmpty ? [:] : personalRows(personal)
        do {
            // Première vague : les rangées du premier écran, puis toutes (déjà en cache pour les premières).
            let titles = specs.filter { $0.source == .tmdb || $0.source == .animeCatalogue }
            let first = Array(titles.prefix(Self.firstWave))
            if first.count < titles.count {
                // En échec, la seconde vague décide du message.
                let rows = (try? await model.catalog.load(first)) ?? []
                guard !Task.isCancelled else { return }
                if !rows.isEmpty { state = .loaded(Self.arrange(specs, rows, providers: await platforms)) }
            }
            let rows = try await model.catalog.load(titles)
            guard !Task.isCancelled else { return }
            if rows.isEmpty {
                state = (model.accounts.ageLimit ?? 0) > 0 ? .emptyForProfile : .failed
            } else {
                let mine = await recommended
                guard !Task.isCancelled else { return }
                state = .loaded(Self.arrange(specs, rows, providers: await platforms, personal: mine))
            }
        } catch {
            guard !Task.isCancelled else { return }
            switch error {
            case TmdbError.missingKey: state = .missingKey
            case is AgeLimitUnknown: state = .ageUnknown
            default: state = .failed
            }
        }
    }
}

/// Genre choisi : le bandeau garde le premier titre du genre, comme sur Android TV et LG ; il défile avec la grille.
private struct GenreContent: View {
    let spec: RowSpec
    @Environment(AppModel.self) private var model
    @State private var hero: MediaItem?
    @State private var details: Details?

    var body: some View {
        ZStack(alignment: .topLeading) {
            HeroBackdrop(path: hero?.backdropPath)
                .frame(width: 1920 - Theme.Layout.railWidth, alignment: .trailing)
            PagedGrid(spec: spec, leading: 0, onLoad: { hero = $0.first }, background: .clear) {
                HeroInfo(item: hero, details: details)
                    .frame(height: 330, alignment: .bottomLeading)
            }
            .padding(.top, 60)
            // Les affiches passées s'effacent sous les pastilles.
            .mask { Color.black.padding(.top, 112).ignoresSafeArea() }
        }
        .task(id: hero?.key) {
            guard let hero, let found = try? await model.catalog.details(type: hero.type, id: hero.id), !Task.isCancelled else { return }
            details = found
        }
    }
}

/// Ce qui recharge la page : nouvelle clé, langue ou profil, ou autres rangées d'accueil.
private struct LoadKey: Equatable {
    var revision: Int
    var homeRows: HomeRows?
    var profile: String?
}

/// Ce qui relance le filtrage de « Reprendre » : la liste ou le profil.
private struct ContinueFilterKey: Equatable {
    var entries: [ContinueEntry]
    var revision: Int
}

extension ContinueEntry {
    /// Titre minimal tiré des infos gardées avec la progression ; la fiche complète vient de TMDB.
    var placeholderItem: MediaItem {
        MediaItem(id: id, type: type, title: meta?.title ?? "", posterPath: nil, backdropPath: meta?.backdropPath,
                  overview: meta?.overview ?? "", rating: meta?.rating, year: meta?.year)
    }
}

/// Rangées à venir : des cases vides à leur place, pour que la page ne saute pas à leur arrivée.
private struct EmptyRows: View {
    var body: some View {
        VStack(alignment: .leading, spacing: Theme.Layout.rowGap + 20) {
            ForEach(0..<2, id: \.self) { _ in
                VStack(alignment: .leading, spacing: Theme.Layout.rowTitleSpacing + 20) {
                    RoundedRectangle(cornerRadius: 8).fill(Theme.surface).frame(width: 320, height: 36)
                    HStack(spacing: Theme.Layout.rowSpacing) {
                        ForEach(0..<7, id: \.self) { _ in
                            RoundedRectangle(cornerRadius: Theme.Layout.cornerRadius).fill(Theme.surface)
                                .frame(width: Theme.Layout.poster.width, height: Theme.Layout.poster.height)
                        }
                    }
                }
            }
        }
        .padding(.leading, Theme.Layout.contentLeading)
        .padding(.top, 470 + 36)
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
        .clipped()
        .accessibilityElement()
        .accessibilityLabel(Text("Chargement…"))
    }
}

/// Image de fond de la bannière, fondue vers la gauche et vers le bas.
struct HeroBackdrop: View {
    let path: String?
    /// Bande-annonce YouTube muette par-dessus l'image (accueil seulement).
    var video: String? = nil

    var body: some View {
        ZStack {
            if let path {
                RemoteImage(url: TmdbImage.backdrop(path), maxPixel: 1920, placeholder: .clear)
                    .frame(width: 1920, height: 1080)
                    .id(path)
                    .transition(.opacity)
            }
            if video != nil {
                BannerTrailerVideo(videoKey: video)
                    .frame(width: 1920, height: 1080)
            }
            LinearGradient(stops: [
                .init(color: Theme.background, location: 0),
                .init(color: Theme.background.opacity(0.85), location: 0.3),
                .init(color: Theme.background.opacity(0), location: 0.7),
            ], startPoint: .leading, endPoint: .trailing)
            LinearGradient(stops: [
                .init(color: Theme.background.opacity(0), location: 0.3),
                .init(color: Theme.background.opacity(0.7), location: 0.5),
                .init(color: Theme.background, location: 0.72),
            ], startPoint: .top, endPoint: .bottom)
        }
        .frame(width: 1920, height: 1080, alignment: .topLeading)
        .clipped()
        .animation(.easeOut(duration: 0.25), value: path)
        .ignoresSafeArea()
        .allowsHitTesting(false)
    }
}

/// Infos de la bannière : type, titre, note, année, saisons ou durée, genres, résumé.
struct HeroInfo: View {
    let item: MediaItem?
    let details: Details?
    var resume: ContinueEntry?
    /// Remplace le résumé du titre (épisode à reprendre).
    var overview: String?

    var body: some View {
        if let item {
            VStack(alignment: .leading, spacing: 22) {
                HStack(spacing: 20) {
                    Badge(text: item.type == .tv ? "Série" : "Film")
                    if let resume, let s = resume.season, let e = resume.episode {
                        Text("Reprendre saison \(s), épisode \(e)")
                            .font(Theme.body(27, weight: .medium))
                            .foregroundStyle(Theme.textMuted)
                    }
                }
                Text(verbatim: details?.item.title ?? item.title)
                    .font(Theme.display(84, extraBold: true))
                    .tracking(-84 * 0.02)
                    .foregroundStyle(Theme.text)
                    .lineLimit(1)
                    .frame(maxWidth: 1300, alignment: .leading)
                MetaLine(item: details?.item ?? item, details: details)
                Text(verbatim: overview ?? (details?.item.overview).flatMap { $0.isEmpty ? nil : $0 } ?? item.overview)
                    .font(Theme.body(27))
                    .lineSpacing(9)
                    .foregroundStyle(Theme.text.opacity(0.85))
                    .lineLimit(2, reservesSpace: true)
                    .frame(maxWidth: 760, alignment: .leading)
            }
            .id(item.key)
            .transition(.opacity)
        }
    }
}

/// « ★ 8,4   2022   3 saisons   Fantastique, drame ».
struct MetaLine: View {
    let item: MediaItem
    let details: Details?
    /// Fiche : l'ordre et les infos du site, avec l'âge, les épisodes sortis et le statut.
    var full = false
    /// Mode anime : ses propres épisodes, à la place de ceux de TMDB.
    var episodes: Int?
    /// Note des membres de Movix (fiche).
    var movixRating: Double?
    /// Titre marqué « Vu » (fiche).
    var watched = false
    @Environment(\.locale) private var locale

    var body: some View {
        HStack(spacing: 28) {
            if watched { Text("✓ Vu").foregroundStyle(Theme.text) }
            if full {
                year
                certification
                rating
                if let movixRating {
                    Text(verbatim: "★ \(Format.rating(movixRating, locale: locale)) Movix").foregroundStyle(Theme.text)
                }
            } else {
                rating
                year
            }
            if let details {
                if item.type == .tv, !details.startedSeasons.isEmpty {
                    Text("^[\(details.startedSeasons.count) saison](inflect: true)")
                    let count = episodes ?? details.airedCount
                    if full, count > 0 { Text("^[\(count) épisode](inflect: true)") }
                } else if item.type == .movie, let runtime = details.runtime, runtime > 0 {
                    Text(verbatim: Format.duration(minutes: runtime))
                }
                if !details.genres.isEmpty {
                    // Trois genres pour un film, deux pour une série, comme sur le site.
                    Text(verbatim: Self.genres(details.genres, max: item.type == .movie ? 3 : 2))
                }
                if full, !details.makers.isEmpty {
                    Text(verbatim: details.makers.prefix(2).joined(separator: ", ")).layoutPriority(-1)
                }
                if full, let status = details.status, !status.isEmpty {
                    // Un statut inconnu s'écrit tel quel, comme partout.
                    Self.status(status).map { Text($0) } ?? Text(verbatim: status)
                }
                if full, item.type == .movie, let day = ReleaseCalendar.shortDate(details.item.releasedOn, after: RowSpec.isoDay(Date()), locale: locale) {
                    Text("Pas sorti · \(day)")
                }
            }
        }
        .font(Theme.body(27, weight: .medium))
        .foregroundStyle(Theme.textMuted)
        .lineLimit(1)
    }

    @ViewBuilder
    private var rating: some View {
        if let rating = item.rating {
            HStack(spacing: 6) {
                Image(systemName: "star.fill").font(.system(size: 22))
                Text(verbatim: Format.rating(rating, locale: locale))
            }
            .foregroundStyle(Theme.text)
        }
    }

    @ViewBuilder
    private var year: some View {
        if let year = item.year { Text(verbatim: year) }
    }

    @ViewBuilder
    private var certification: some View {
        if let cert = details?.certification {
            // « U » ou « TP » ne parlent à personne : on écrit « Tous publics ».
            if AgeRules.certificationAge(cert) == 0 {
                Text("Tous publics")
            } else {
                Text(verbatim: cert.hasSuffix("+") || Int(cert) == nil ? cert : "\(cert)+")
            }
        }
    }

    /// Statut d'une série, avec les mots du site.
    static func status(_ tmdb: String?) -> LocalizedStringKey? {
        switch tmdb {
        case "Returning Series": "Série en cours"
        case "Ended": "Terminée"
        case "Canceled": "Annulée"
        case "In Production": "En production"
        case "Planned": "Planifié"
        case "Pilot": "Pilote"
        default: nil
        }
    }

    /// « Drame, Policier ».
    static func genres(_ names: [String], max: Int = 2) -> String {
        names.prefix(max).joined(separator: ", ")
    }
}

struct Badge: View {
    let text: LocalizedStringKey
    var size: CGFloat = 26

    var body: some View {
        Text(text)
            .font(Theme.body(size, weight: .bold))
            .foregroundStyle(Theme.text)
            .padding(.horizontal, size * 0.6)
            .padding(.vertical, size * 0.23)
            .background(RoundedRectangle(cornerRadius: size * 0.4).fill(Theme.chip))
    }
}

/// Message plein écran avec une action (clé absente, réseau coupé, liste vide).
struct MessageView: View {
    let title: LocalizedStringKey
    let message: LocalizedStringKey
    /// Sans bouton, le focus reste sur le menu de gauche, qui s'élargit sur le message : en donner un sur une page avec menu.
    var action: LocalizedStringKey?
    var perform: () -> Void = {}
    @Environment(\.rootFocus) private var rootFocus

    var body: some View {
        VStack(alignment: .leading, spacing: 28) {
            Text(title)
                .font(Theme.display(64, extraBold: true))
                .foregroundStyle(Theme.text)
            Text(message)
                .font(Theme.body(27))
                .lineSpacing(8)
                .foregroundStyle(Theme.textSoft)
            if let action {
                Button(action: perform) { Text(action) }
                    .buttonStyle(PillButtonStyle())
                    .prefersRootFocus(true, in: rootFocus)
                    .padding(.top, 16)
            }
        }
        .frame(maxWidth: 1040, alignment: .leading)
        // La page laisse déjà sa place au menu de gauche.
        .padding(.leading, Theme.Layout.message.x - Theme.Layout.railWidth)
        .padding(.top, Theme.Layout.message.y)
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
        // Bas, depuis les genres rangés au-dessus, atteint le bouton.
        .focusSection()
    }
}

extension LocalizedStringKey {
    /// Titre bloqué par la limite d'âge : même phrase sur la fiche et dans le lecteur, et que sur le site.
    static func blocked(age: Int?, limit: Int) -> LocalizedStringKey {
        if let age {
            "Ce contenu est classé \(age)+ et n'est pas disponible pour le profil actuel (\(limit)+)."
        } else {
            "Ce contenu n'a pas de classification d'âge et n'est pas disponible pour le profil actuel (\(limit)+)."
        }
    }
}
