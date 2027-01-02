import Foundation

nonisolated struct CatalogRow: Sendable, Identifiable {
    var spec: RowSpec
    var items: [MediaItem]
    var providers: [StreamingProvider] = []

    var id: String { spec.id }
}

/// La restriction d'âge du profil n'a pas pu être lue (serveur injoignable) : on ne montre rien.
nonisolated struct AgeLimitUnknown: Error {}

/// Fiche ou lecture permise au profil qui regarde ?
nonisolated enum Access: Sendable, Equatable {
    case allowed
    case blocked(age: Int?, limit: Int)
}

/// Résultats d'une recherche : la grille, et les titres « connus » d'où sont
/// tirées les suggestions sous le clavier.
nonisolated struct SearchResults: Sendable, Equatable {
    var items: [MediaItem]
    var known: [MediaItem]
    /// Titres trouvés mais masqués par la restriction d'âge du profil.
    var hidden = 0
}

/// Point de passage des titres affichés. Port de `CatalogRepository.kt`. Avec un profil limité, chaque liste rendue ici est
/// déjà filtrée selon les règles du site (`AgeRules`) : un écran ne peut pas
/// l'oublier. Sans restriction, rien ne change (aucune requête de plus).
actor Catalog {
    static let minRowItems = 8
    static let hideBelow = 6
    /// Un classement court reste utile.
    static let hideRankBelow = 3

    private let api: TmdbClient
    /// Client TMDB, pour les listes de `Data/Explore`.
    var client: TmdbClient { api }
    private let ages: ContentAges?
    /// Rangées d'anime-sama (Main API) ; sans lui, elles restent vides.
    private let anime: AnimeCatalogue?
    /// Suggestions d'IMDb pour la recherche ; sans elles, TMDB seul.
    private let imdb: ImdbSuggestions?
    private let language: @Sendable () -> String
    /// Restriction du profil (0 : aucune ; `nil` : illisible, même après l'avoir demandée).
    private let ageLimit: @Sendable () async -> Int?
    private var detailsCache: [String: Details] = [:]
    private var detailsOrder: [String] = []
    /// Rangées déjà reçues, par langue et restriction : la deuxième vague de
    /// l'accueil et le retour sur une page ne redemandent rien pendant `rowTTL`.
    private var rowCache: [String: (at: Date, items: [MediaItem])] = [:]
    static let rowTTL: TimeInterval = 10 * 60
    private var personCache: [String: PersonPage] = [:]
    private var personOrder: [String] = []
    /// IMDb → TMDB déjà convertis (un titre absent de TMDB vaut `nil`) : la
    /// saisie lettre par lettre redemande souvent les mêmes titres.
    private var imdbCache: [String: TmdbItem?] = [:]
    private var imdbOrder: [String] = []
    /// IMDb en panne ou bloqué : après deux échecs de suite, la recherche s'en
    /// passe `imdbPause` au lieu d'attendre son délai à chaque fois.
    private var imdbMisses = 0
    private var imdbPausedUntil = Date.distantPast

    init(api: TmdbClient, ages: ContentAges? = nil, anime: AnimeCatalogue? = nil, imdb: ImdbSuggestions? = nil,
         language: @escaping @Sendable () -> String = { "fr-FR" },
         ageLimit: @escaping @Sendable () async -> Int? = { 0 }) {
        self.api = api
        self.ages = ages
        self.anime = anime
        self.imdb = imdb
        self.language = language
        self.ageLimit = ageLimit
    }

    /// Restriction à appliquer. Sans moyen de vérifier les âges, une restriction
    /// ne laisse rien passer (rien plutôt que tout).
    @discardableResult
    func limitNow() async throws -> Int {
        guard let limit = await ageLimit() else { throw AgeLimitUnknown() }
        return limit
    }

    /// Titres de `items` visibles pour `limit` (liste intacte sans restriction).
    private static func allowed(_ items: [MediaItem], limit: Int, ages: ContentAges?) async -> [MediaItem] {
        guard limit > 0 else { return items }
        guard let ages else { return [] }
        return await ages.keepAllowed(items, limit: limit) { TitleRef(type: $0.type, id: $0.id, adult: $0.adult) }
    }

    /// Éléments de « Reprendre » ou de Ma liste visibles pour le profil qui
    /// regarde ; restriction illisible : aucun.
    func allowedOnly<T: Sendable>(_ items: [T], ref: @escaping @Sendable (T) -> TitleRef) async -> [T] {
        guard let limit = await ageLimit() else { return [] }
        guard limit > 0, !items.isEmpty else { return items }
        guard let ages else { return [] }
        return await ages.keepAllowed(items, limit: limit, ref: ref)
    }

    /// Rangées chargées en parallèle. Une rangée en erreur vaut `failure`, les autres continuent.
    /// `missingKey` et `AgeLimitUnknown` remontent tels quels : l'écran affiche alors un message.
    /// Aucune rangée à cause d'une panne : l'erreur remonte aussi, pour ne pas dire « rien pour ce profil ».
    func load(_ specs: [RowSpec]) async throws -> [CatalogRow] {
        let api = self.api
        let ages = self.ages
        let limit = try await limitNow()
        let prefix = "\(language())|\(limit)|"
        var cached: [String: Result<[MediaItem], Error>] = [:]
        for spec in specs {
            if let hit = rowCache[prefix + spec.id], Date().timeIntervalSince(hit.at) < Catalog.rowTTL {
                cached[spec.id] = .success(hit.items)
            }
        }
        let fetched = await withTaskGroup(of: (String, Result<[MediaItem], Error>).self) { group in
            for spec in specs where spec.source == .tmdb && cached[spec.id] == nil {
                group.addTask {
                    do {
                        // `let` obligatoire : avec `try await` dans le tuple, Swift 6.4.4 (Xcode 27.3) optimisé
                        // n'écrit pas `spec.id` en cas de succès. Le groupe se croit alors fini et l'appli plante.
                        let items = try await Catalog.rowItems(spec, limit: limit, api: api, ages: ages)
                        return (spec.id, .success(items))
                    } catch {
                        return (spec.id, .failure(error))
                    }
                }
            }
            if let anime {
                for spec in specs where spec.source == .animeCatalogue && cached[spec.id] == nil {
                    group.addTask {
                        do {
                            let items = try await anime.row(spec, limit: limit) { await Catalog.allowed($0, limit: limit, ages: ages) }
                            return (spec.id, .success(items))
                        } catch {
                            return (spec.id, .failure(error))
                        }
                    }
                }
            }
            var out = cached
            for await (id, result) in group { out[id] = result }
            return out
        }
        for (id, result) in fetched where cached[id] == nil {
            if case .success(let items) = result { rowCache[prefix + id] = (Date(), items) }
        }
        if fetched.values.contains(where: { if case .failure(TmdbError.missingKey) = $0 { true } else { false } }) {
            throw TmdbError.missingKey
        }
        let rows = Catalog.assemble(specs, fetched)
        if rows.isEmpty {
            for case .failure(let error) in fetched.values { throw error }
        }
        return rows
    }

    /// Titres d'une rangée. Sans restriction : sa première page, telle quelle.
    /// Profil limité : la rangée est remplie à partir de listes déjà triées par
    /// classification (`KidCatalog`), sinon le filtre d'âge n'en laisserait que
    /// quelques titres et elle disparaîtrait.
    private static func rowItems(_ spec: RowSpec, limit: Int, api: TmdbClient, ages: ContentAges?) async throws -> [MediaItem] {
        let params = spec.resolvedParams()
        guard limit > 0 else {
            return try await api.list(path: spec.path, params: params).results.compactMap { $0.toMediaItem(fallback: spec.type) }
        }
        return try await KidCatalog.fill(
            queries: KidCatalog.queries(path: spec.path, params: params, limit: limit),
            // Un classement (Top 10) a besoin de tous ses rangs.
            enough: max(spec.limit ?? 0, KidCatalog.rowEnough),
            load: { query, page in
                let found = try await api.list(path: query.path, params: query.params, page: page)
                return ListPage(items: titles(found, query: query, spec: spec), hasMore: page < found.totalPages)
            },
            keep: { await allowed($0, limit: limit, ages: ages) },
            key: { $0.key }
        )
    }

    /// Titres affichables d'une page de `query` (avec affiche) ; leur type vient
    /// de la liste si elle le fixe, sinon de la rangée.
    private static func titles(_ found: TmdbPage, query: ListQuery, spec: RowSpec) -> [MediaItem] {
        let type = KidCatalog.typeOf(path: query.path) ?? spec.type
        return found.results.compactMap { $0.toMediaItem(fallback: type) }.filter { $0.posterPath != nil }
    }

    /// Une page de plus d'une rangée (grille « Voir tout »). Profil limité : la
    /// même page de chaque liste triée par classification, réunies puis filtrées.
    func page(_ spec: RowSpec, page: Int) async throws -> (items: [MediaItem], hasMore: Bool) {
        let limit = try await limitNow()
        if spec.source == .animeCatalogue {
            guard let anime else { return ([], false) }
            let found = try await anime.page(spec, page: page)
            return (await Catalog.allowed(found.items, limit: limit, ages: ages), found.hasMore)
        }
        let api = self.api
        let queries = KidCatalog.queries(path: spec.path, params: spec.resolvedParams(), limit: limit)
        let pages = try await withThrowingTaskGroup(of: (Int, [MediaItem], Bool).self) { group in
            for (index, query) in queries.enumerated() {
                group.addTask {
                    let found = try await api.list(path: query.path, params: query.params, page: page)
                    return (index, Catalog.titles(found, query: query, spec: spec), page < found.totalPages)
                }
            }
            var out: [(Int, [MediaItem], Bool)] = []
            for try await result in group { out.append(result) }
            return out.sorted { $0.0 < $1.0 }
        }
        let found = KidCatalog.interleave(pages.map(\.1)) { $0.key }
        let today = RowSpec.isoDay(Date())
        let released = spec.path.hasPrefix("/trending/") ? found.filter { !Catalog.upcoming($0, today: today) } : found
        // Filtres d'Explorer : une fiche sans résumé n'a rien à montrer, comme sur le site.
        let out = spec.id == DiscoverFilter.rowID ? released.filter { !$0.overview.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty } : released
        let kept = await Catalog.allowed(out, limit: limit, ages: ages)
        return (kept, pages.contains { $0.2 })
    }

    /// Fiche telle que TMDB la donne, gardée en mémoire (40 au plus).
    private func rawDetails(type: MediaType, id: Int) async throws -> Details {
        let key = "\(language())|\(type.path):\(id)"
        if let cached = detailsCache[key] { return cached }
        let details = try await api.details(type: type, id: id).toDetails(type: type)
        detailsCache[key] = details
        detailsOrder.append(key)
        if detailsOrder.count > 40 { detailsCache[detailsOrder.removeFirst()] = nil }
        // La fiche porte déjà les classifications : âge gardé pour les listes, sans requête.
        await ages?.learn(type: type, id: id, age: details.age)
        return details
    }

    /// Fiche complète ; ses titres similaires sont filtrés pour le profil qui regarde.
    func details(type: MediaType, id: Int) async throws -> Details {
        var details = try await rawDetails(type: type, id: id)
        guard let limit = await ageLimit() else {
            details.similar = []
            return details
        }
        if limit > 0 { details.similar = await Catalog.allowed(details.similar, limit: limit, ages: ages) }
        return details
    }

    /// Fiche ou lecture de `type` `id` permise au profil qui regarde ? Âge lu
    /// dans la fiche (déjà en cache le plus souvent).
    func access(type: MediaType, id: Int) async throws -> Access {
        let limit = try await limitNow()
        guard limit > 0 else { return .allowed }
        let age = try await rawDetails(type: type, id: id).age
        return AgeRules.allows(limit: limit, age: age) ? .allowed : .blocked(age: age, limit: limit)
    }

    /// Précharge la fiche du titre sélectionné : elle s'ouvrira sans attente.
    func prefetch(type: MediaType, id: Int) async {
        _ = try? await rawDetails(type: type, id: id)
    }

    func episodes(tvId: Int, season: Int) async throws -> [Episode] {
        (try await api.season(tvId: tvId, season: season).episodes ?? []).map {
            Episode(
                number: $0.episodeNumber,
                title: $0.name.flatMap { $0.isEmpty ? nil : $0 } ?? "",
                overview: $0.overview ?? "",
                stillPath: $0.stillPath,
                runtime: $0.runtime,
                airDate: $0.airDate.flatMap { $0.isEmpty ? nil : $0 }
            )
        }
    }

    /// Épisodes déjà diffusés, sans la saison 0. Une saison illisible fait échouer la liste.
    func airedEpisodes(tvId: Int, today: String = RowSpec.isoDay(Date())) async throws -> [AiredEpisode] {
        let details = try await rawDetails(type: .tv, id: tvId)
        return try await withThrowingTaskGroup(of: [AiredEpisode].self) { group in
            for season in details.seasonNumbers {
                group.addTask {
                    try await self.episodes(tvId: tvId, season: season).map {
                        AiredEpisode(season: season, episode: $0.number, airedOn: $0.airDate)
                    }
                }
            }
            var all: [AiredEpisode] = []
            for try await season in group { all += season }
            return all
                .filter { $0.airedOn.map { $0 <= today.prefix(10) } ?? details.ended }
                .sorted { ($0.season, $0.episode) < ($1.season, $1.episode) }
        }
    }

    func search(_ query: String) async throws -> [MediaItem] {
        try await searchResults(query).items
    }

    /// TMDB ne cherche que des mots entiers : « Inter » sort d'abord
    /// « inter-medium » (0 vote) et laisse Interstellar en page 2. On y ajoute
    /// les titres proposés par IMDb, convertis en titres TMDB ; les plus connus
    /// passent devant. IMDb lent ou en panne : TMDB seul. Profil limité : les
    /// titres qu'il ne peut pas voir sont retirés des deux listes.
    func searchResults(_ query: String) async throws -> SearchResults {
        let limit = try await limitNow()
        async let popular = popularOrEmpty(query)
        let found = try await api.search(query)
        let merged = Catalog.merge(query: query, popular: await popular, found: found)
        guard limit > 0 else { return merged }
        let items = await Catalog.allowed(merged.items, limit: limit, ages: ages)
        let kept = Set(items.map(\.key))
        return SearchResults(items: items, known: merged.known.filter { kept.contains($0.key) },
                             hidden: merged.items.count - items.count)
    }

    /// Délai au-delà duquel la grille n'attend plus IMDb (IMDb puis /find : plus
    /// d'une seconde sur un réseau lent).
    static let imdbTimeout: Duration = .seconds(3)
    static let imdbPause: TimeInterval = 10 * 60

    /// Réponse de `work` ; `nil` s'il échoue ou dépasse `limit`.
    static func within<T: Sendable>(_ limit: Duration, _ work: @escaping @Sendable () async throws -> T) async -> T? {
        await withTaskGroup(of: T?.self) { group in
            group.addTask { try? await work() }
            group.addTask {
                try? await Task.sleep(for: limit)
                return nil
            }
            let first = await group.next() ?? nil
            group.cancelAll()
            return first
        }
    }

    /// Titres d'IMDb ; rien s'il échoue ou dépasse `imdbTimeout`.
    private func popularOrEmpty(_ query: String) async -> [TmdbItem] {
        guard imdb != nil, Date() >= imdbPausedUntil else { return [] }
        let items = await Catalog.within(Catalog.imdbTimeout) { try await self.popular(query) }
        guard !Task.isCancelled else { return items ?? [] }
        if let items {
            imdbMisses = 0
            return items
        }
        imdbMisses += 1
        if imdbMisses >= 2 {
            imdbMisses = 0
            imdbPausedUntil = Date().addingTimeInterval(Catalog.imdbPause)
        }
        return []
    }

    private func popular(_ query: String) async throws -> [TmdbItem] {
        guard let imdb else { return [] }
        let ids = try await imdb.titles(query)
        return await withTaskGroup(of: (Int, TmdbItem?).self) { group in
            for (index, id) in ids.enumerated() {
                group.addTask { (index, try? await self.fromImdb(id)) }
            }
            var found: [(Int, TmdbItem)] = []
            for await (index, item) in group {
                if let item { found.append((index, item)) }
            }
            return found.sorted { $0.0 < $1.0 }.map(\.1)
        }
    }

    private func fromImdb(_ imdbId: String) async throws -> TmdbItem? {
        if let hit = imdbCache[imdbId] { return hit }
        let item = try await api.find(imdbId: imdbId).firstTitle
        if imdbCache.updateValue(item, forKey: imdbId) == nil {
            imdbOrder.append(imdbId)
            if imdbOrder.count > 300 { imdbCache[imdbOrder.removeFirst()] = nil }
        }
        return item
    }

    // MARK: - Personnes

    /// Rôles vérifiés par rangée (films, séries) pour un profil limité : un
    /// acteur prolifique en a des centaines, un âge à vérifier chacun.
    static let personChecked = 40

    /// Écran d'une personne ; profil limité : ses rôles les plus connus qu'il peut voir.
    func person(id: Int) async throws -> PersonPage {
        let limit = try await limitNow()
        let page = try await rawPerson(id: id)
        guard limit > 0 else { return page }
        let movies = Array(page.movies.prefix(Catalog.personChecked))
        let series = Array(page.series.prefix(Catalog.personChecked))
        let made = Array(page.made.prefix(Catalog.personChecked))
        let kept = Set(await Catalog.allowed((movies + series + made).map(\.item), limit: limit, ages: ages).map(\.key))
        var filtered = page
        filtered.movies = movies.filter { kept.contains($0.item.key) }
        filtered.series = series.filter { kept.contains($0.item.key) }
        filtered.made = made.filter { kept.contains($0.item.key) }
        return filtered
    }

    /// Filmographie telle que TMDB la donne, gardée en mémoire (20 au plus).
    private func rawPerson(id: Int) async throws -> PersonPage {
        let key = "\(language())|\(id)"
        if let cached = personCache[key] { return cached }
        let page = try await api.person(id: id).toPersonPage()
        personCache[key] = page
        personOrder.append(key)
        if personOrder.count > 20 { personCache[personOrder.removeFirst()] = nil }
        return page
    }

    // MARK: - Règles pures (testées)

    /// Votes TMDB à partir desquels un résultat de recherche est « connu » et passe devant.
    static let knownVotes = 50
    /// Même seuil pour les titres d'IMDb, qui les a déjà triés : quelques votes
    /// écartent ses inconnus sans perdre les séries françaises, peu notées sur TMDB.
    static let imdbKnownVotes = 10

    /// Résultats TMDB seuls (voir `merge`).
    static func rankSearch(query: String, found: [TmdbItem]) -> [MediaItem] {
        merge(query: query, popular: [], found: found).items
    }

    /// Grille : le titre exact d'abord s'il est connu, puis les titres connus
    /// (ceux d'IMDb dans son ordre, puis ceux de TMDB), puis le reste ; titres
    /// avec affiche seulement. `known` : les connus, jamais un inconnu qui a
    /// juste le mot tapé dans son titre.
    static func merge(query: String, popular: [TmdbItem], found: [TmdbItem]) -> SearchResults {
        var seen = Set<String>()
        func rated(_ list: [TmdbItem], minVotes: Int) -> [(MediaItem, Bool)] {
            list.compactMap { raw in
                guard let item = raw.toMediaItem(fallback: .movie), item.posterPath != nil,
                      seen.insert(item.key).inserted else { return nil }
                return (item, (raw.voteCount ?? 0) >= minVotes)
            }
        }
        let all = rated(popular, minVotes: imdbKnownVotes) + rated(found, minVotes: knownVotes)
        let known = all.filter(\.1).map(\.0)
        let exact = fold(query)
        var out: [MediaItem] = []
        var added = Set<String>()
        for item in known.filter({ fold($0.title) == exact }) + known + all.map(\.0) where added.insert(item.key).inserted {
            out.append(item)
        }
        return SearchResults(items: out, known: known)
    }

    /// « Spider-Man » et « spider man », « L'Été » et « l'ete » : même forme.
    static func fold(_ text: String) -> String {
        let plain = text.folding(options: [.caseInsensitive, .diacriticInsensitive], locale: Locale(identifier: "fr"))
        return plain.lowercased()
            .components(separatedBy: CharacterSet.alphanumerics.inverted)
            .filter { !$0.isEmpty }
            .joined(separator: " ")
    }

    /// Film dont la sortie est annoncée pour plus tard.
    static func upcoming(_ item: MediaItem, today: String) -> Bool {
        item.type == .movie && (item.releasedOn ?? "") > today
    }

    /// Assemble les rangées dans l'ordre d'affichage (voir `CatalogRepository.assemble` côté Android) :
    /// - titres sans affiche écartés ;
    /// - un titre déjà montré plus haut est retiré, mais une rangée garde au moins
    ///   `minRowItems` titres (les doublons reviennent) ;
    /// - une rangée exemptée (`dedupe == false`, un classement) garde ses rangs ;
    /// - une rangée de moins de `hideBelow` titres (`hideRankBelow` pour un classement), ou en erreur, disparaît ;
    /// - des tendances, les films pas encore sortis sont écartés.
    static func assemble(_ specs: [RowSpec], _ fetched: [String: Result<[MediaItem], Error>], today: String = RowSpec.isoDay(Date())) -> [CatalogRow] {
        var seen = Set<String>()
        var rows: [CatalogRow] = []
        for spec in specs {
            guard case .success(let all)? = fetched[spec.id] else { continue }
            let trending = spec.path.hasPrefix("/trending/")
            var unique = Set<String>()
            let withPoster = all.filter { $0.posterPath != nil && !(trending && upcoming($0, today: today)) && unique.insert($0.key).inserted }
            var items: [MediaItem]
            if !spec.dedupe {
                items = withPoster
            } else {
                let fresh = withPoster.filter { !seen.contains($0.key) }
                if fresh.count >= minRowItems {
                    items = fresh
                } else {
                    let refill = Set(withPoster.filter { seen.contains($0.key) }.prefix(minRowItems - fresh.count).map(\.key))
                    items = withPoster.filter { !seen.contains($0.key) || refill.contains($0.key) }
                }
            }
            if let limit = spec.limit { items = Array(items.prefix(limit)) }
            items.forEach { seen.insert($0.key) }
            if items.count >= (spec.layout == .rank ? hideRankBelow : hideBelow) { rows.append(CatalogRow(spec: spec, items: items)) }
        }
        return rows
    }
}
