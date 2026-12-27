import Foundation

nonisolated struct CatalogRow: Sendable, Identifiable {
    var spec: RowSpec
    var items: [MediaItem]

    var id: String { spec.id }
}

/// Point de passage des titres affichés. Port de `CatalogRepository.kt`, sans
/// la restriction d'âge des profils (phase 4) ni les suggestions IMDb.
actor Catalog {
    static let minRowItems = 8
    static let hideBelow = 6

    private let api: TmdbClient
    private let language: @Sendable () -> String
    private var detailsCache: [String: Details] = [:]
    private var detailsOrder: [String] = []
    /// Rangées déjà reçues, par langue : la deuxième vague de l'accueil et le
    /// retour sur une page ne redemandent rien pendant `rowTTL`.
    private var rowCache: [String: (at: Date, items: [MediaItem])] = [:]
    static let rowTTL: TimeInterval = 10 * 60

    init(api: TmdbClient, language: @escaping @Sendable () -> String = { "fr-FR" }) {
        self.api = api
        self.language = language
    }

    /// Rangées chargées en parallèle. Une rangée en erreur vaut `failure`, les autres continuent.
    /// `missingKey` remonte tel quel : l'écran affiche alors l'invitation aux réglages.
    func load(_ specs: [RowSpec]) async throws -> [CatalogRow] {
        let api = self.api
        let lang = language()
        var cached: [String: Result<[MediaItem], Error>] = [:]
        for spec in specs {
            if let hit = rowCache["\(lang)|\(spec.id)"], Date().timeIntervalSince(hit.at) < Catalog.rowTTL {
                cached[spec.id] = .success(hit.items)
            }
        }
        let fetched = await withTaskGroup(of: (String, Result<[MediaItem], Error>).self) { group in
            for spec in specs where spec.source == .tmdb && cached[spec.id] == nil {
                group.addTask {
                    do {
                        let page = try await api.list(path: spec.path, params: spec.resolvedParams())
                        return (spec.id, .success(page.results.compactMap { $0.toMediaItem(fallback: spec.type) }))
                    } catch {
                        return (spec.id, .failure(error))
                    }
                }
            }
            var out = cached
            for await (id, result) in group { out[id] = result }
            return out
        }
        for (id, result) in fetched where cached[id] == nil {
            if case .success(let items) = result { rowCache["\(lang)|\(id)"] = (Date(), items) }
        }
        if fetched.values.contains(where: { if case .failure(TmdbError.missingKey) = $0 { true } else { false } }) {
            throw TmdbError.missingKey
        }
        return Catalog.assemble(specs, fetched)
    }

    /// Une page de plus d'une rangée (grille « Voir tout »).
    func page(_ spec: RowSpec, page: Int) async throws -> (items: [MediaItem], hasMore: Bool) {
        let found = try await api.list(path: spec.path, params: spec.resolvedParams(), page: page)
        let items = found.results.compactMap { $0.toMediaItem(fallback: spec.type) }.filter { $0.posterPath != nil }
        return (items, page < found.totalPages)
    }

    func details(type: MediaType, id: Int) async throws -> Details {
        let key = "\(language())|\(type.path):\(id)"
        if let cached = detailsCache[key] { return cached }
        let details = try await api.details(type: type, id: id).toDetails(type: type)
        detailsCache[key] = details
        detailsOrder.append(key)
        if detailsOrder.count > 40 { detailsCache[detailsOrder.removeFirst()] = nil }
        return details
    }

    /// Précharge la fiche du titre sélectionné : elle s'ouvrira sans attente.
    func prefetch(type: MediaType, id: Int) async {
        _ = try? await details(type: type, id: id)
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
        Catalog.rankSearch(query: query, found: try await api.search(query))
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
