import Foundation

nonisolated struct CatalogRow: Sendable, Identifiable {
    var spec: RowSpec
    var items: [MediaItem]

    var id: String { spec.id }
}

/// La restriction d'âge du profil n'a pas pu être lue (serveur injoignable) : on ne montre rien.
nonisolated struct AgeLimitUnknown: Error {}

/// Fiche ou lecture permise au profil qui regarde ?
nonisolated enum Access: Sendable, Equatable {
    case allowed
    case blocked(age: Int?, limit: Int)
}

/// Point de passage des titres affichés. Port de `CatalogRepository.kt`, sans
/// les suggestions IMDb. Avec un profil limité, chaque liste rendue ici est
/// déjà filtrée selon les règles du site (`AgeRules`) : un écran ne peut pas
/// l'oublier. Sans restriction, rien ne change (aucune requête de plus).
actor Catalog {
    static let minRowItems = 8
    static let hideBelow = 6

    private let api: TmdbClient
    private let ages: ContentAges?
    /// Rangées d'anime-sama (Main API) ; sans lui, elles restent vides.
    private let anime: AnimeCatalogue?
    private let language: @Sendable () -> String
    /// Restriction du profil (0 : aucune ; `nil` : illisible, même après l'avoir demandée).
    private let ageLimit: @Sendable () async -> Int?
    private var detailsCache: [String: Details] = [:]
    private var detailsOrder: [String] = []
    /// Rangées déjà reçues, par langue et restriction : la deuxième vague de
    /// l'accueil et le retour sur une page ne redemandent rien pendant `rowTTL`.
    private var rowCache: [String: (at: Date, items: [MediaItem])] = [:]
    static let rowTTL: TimeInterval = 10 * 60

    init(api: TmdbClient, ages: ContentAges? = nil, anime: AnimeCatalogue? = nil,
         language: @escaping @Sendable () -> String = { "fr-FR" },
         ageLimit: @escaping @Sendable () async -> Int? = { 0 }) {
        self.api = api
        self.ages = ages
        self.anime = anime
        self.language = language
        self.ageLimit = ageLimit
    }

    /// Restriction à appliquer. Sans moyen de vérifier les âges, une restriction
    /// ne laisse rien passer (rien plutôt que tout).
    private func limitNow() async throws -> Int {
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
                        return (spec.id, .success(try await Catalog.rowItems(spec, limit: limit, api: api, ages: ages)))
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
        return Catalog.assemble(specs, fetched)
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
        let kept = await Catalog.allowed(found, limit: limit, ages: ages)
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
                runtime: $0.runtime
            )
        }
    }

    func search(_ query: String) async throws -> [MediaItem] {
        let limit = try await limitNow()
        let found = Catalog.rankSearch(query: query, found: try await api.search(query))
        return await Catalog.allowed(found, limit: limit, ages: ages)
    }

    // MARK: - Règles pures (testées)

    /// Votes à partir desquels un résultat de recherche est « connu » et passe devant.
    static let knownVotes = 50

    /// Résultats avec affiche : le titre exact d'abord s'il est connu, puis les connus, puis le reste.
    static func rankSearch(query: String, found: [TmdbItem]) -> [MediaItem] {
        var seen = Set<String>()
        let rated: [(MediaItem, Bool)] = found.compactMap { raw in
            guard let item = raw.toMediaItem(fallback: .movie), item.posterPath != nil,
                  seen.insert(item.key).inserted else { return nil }
            return (item, (raw.voteCount ?? 0) >= knownVotes)
        }
        let known = rated.filter(\.1).map(\.0)
        let exact = fold(query)
        var out: [MediaItem] = []
        var added = Set<String>()
        for item in known.filter({ fold($0.title) == exact }) + known + rated.map(\.0) where added.insert(item.key).inserted {
            out.append(item)
        }
        return out
    }

    /// « Spider-Man » et « spider man », « L'Été » et « l'ete » : même forme.
    static func fold(_ text: String) -> String {
        let plain = text.folding(options: [.caseInsensitive, .diacriticInsensitive], locale: Locale(identifier: "fr"))
        return plain.lowercased()
            .components(separatedBy: CharacterSet.alphanumerics.inverted)
            .filter { !$0.isEmpty }
            .joined(separator: " ")
    }

    /// Assemble les rangées dans l'ordre d'affichage (voir `CatalogRepository.assemble` côté Android) :
    /// - titres sans affiche écartés ;
    /// - un titre déjà montré plus haut est retiré, mais une rangée garde au moins
    ///   `minRowItems` titres (les doublons reviennent) ;
    /// - une rangée exemptée (`dedupe == false`, un classement) garde ses rangs ;
    /// - une rangée de moins de `hideBelow` titres, ou en erreur, disparaît.
    static func assemble(_ specs: [RowSpec], _ fetched: [String: Result<[MediaItem], Error>]) -> [CatalogRow] {
        var seen = Set<String>()
        var rows: [CatalogRow] = []
        for spec in specs {
            guard case .success(let all)? = fetched[spec.id] else { continue }
            var unique = Set<String>()
            let withPoster = all.filter { $0.posterPath != nil && unique.insert($0.key).inserted }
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
            if items.count >= hideBelow { rows.append(CatalogRow(spec: spec, items: items)) }
        }
        return rows
    }
}
