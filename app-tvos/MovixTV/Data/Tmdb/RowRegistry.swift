import Foundation

nonisolated enum RowLayout: String, Decodable, Sendable {
    case poster, still, rank
}

nonisolated enum RowSource: String, Decodable, Sendable {
    /// Liste TMDB (`path` + `params`).
    case tmdb
    /// Catalogue d'anime-sama de la Main API (`AnimeCatalogue`).
    case animeCatalogue
}

/// Une rangée du registre. Voir `RowSpec.kt` côté Android pour le sens de chaque champ.
nonisolated struct RowSpec: Decodable, Sendable, Identifiable, Hashable {
    var id: String
    var title: String
    var path: String
    var type: MediaType
    var tier: Int
    /// Valeurs brutes ; `@daysAgo:N` et `@today` sont résolus par `resolvedParams`.
    var params: [String: String]
    var layout: RowLayout = .poster
    var limit: Int?
    var dedupe: Bool = true
    var collection: Bool = false
    var source: RowSource = .tmdb

    enum CodingKeys: String, CodingKey {
        case id, title, path, type, tier, params, layout, limit, dedupe, collection, source
    }

    init(id: String, title: String, path: String, type: MediaType, tier: Int = 1, params: [String: String] = [:],
         layout: RowLayout = .poster, limit: Int? = nil, dedupe: Bool = true) {
        self.id = id
        self.title = title
        self.path = path
        self.type = type
        self.tier = tier
        self.params = params
        self.layout = layout
        self.limit = limit
        self.dedupe = dedupe
    }

    init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        id = try c.decode(String.self, forKey: .id)
        title = try c.decode(String.self, forKey: .title)
        path = try c.decode(String.self, forKey: .path)
        type = try c.decode(MediaType.self, forKey: .type)
        tier = try c.decode(Int.self, forKey: .tier)
        params = try c.decodeIfPresent([String: String].self, forKey: .params) ?? [:]
        layout = try c.decodeIfPresent(RowLayout.self, forKey: .layout) ?? .poster
        limit = try c.decodeIfPresent(Int.self, forKey: .limit)
        dedupe = try c.decodeIfPresent(Bool.self, forKey: .dedupe) ?? true
        collection = try c.decodeIfPresent(Bool.self, forKey: .collection) ?? false
        source = try c.decodeIfPresent(RowSource.self, forKey: .source) ?? .tmdb
    }

    /// Paramètres prêts à envoyer : les dates glissantes sont recalculées à chaque appel.
    func resolvedParams(now: Date = Date()) -> [String: String] {
        params.mapValues { value in
            if value == "@today" { return RowSpec.isoDay(now) }
            if value.hasPrefix("@daysAgo:"), let days = Int(value.dropFirst("@daysAgo:".count)) {
                return RowSpec.isoDay(now.addingTimeInterval(-Double(days) * 86_400))
            }
            return value
        }
    }

    /// Jour de la date, à l'heure de l'appareil : en UTC, la soirée serait déjà demain en Amérique.
    static func isoDay(_ date: Date, in zone: TimeZone = .current) -> String {
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = zone
        let c = calendar.dateComponents([.year, .month, .day], from: date)
        return String(format: "%04d-%02d-%02d", c.year!, c.month!, c.day!)
    }
}

/// Pages du catalogue, dans l'ordre du rail.
nonisolated enum BrowsePage: String, Sendable, CaseIterable {
    case home, movies, series, anime
}

/// Registre des rangées, exporté du registre Android par `scripts/export-rows.py`.
nonisolated struct RowRegistry: Sendable {
    let all: [String: RowSpec]
    let pages: [String: [String]]
    let defaultVisibleRows: Int

    private struct File: Decodable {
        var defaultVisibleRows: Int
        var pages: [String: [String]]
        var rows: [RowSpec]
    }

    init(data: Data) throws {
        let file = try JSONDecoder().decode(File.self, from: data)
        all = Dictionary(file.rows.map { ($0.id, $0) }, uniquingKeysWith: { first, _ in first })
        pages = file.pages
        defaultVisibleRows = file.defaultVisibleRows
    }

    static let bundled: RowRegistry = {
        guard let url = Bundle.main.url(forResource: "rows", withExtension: "json"),
              let data = try? Data(contentsOf: url),
              let registry = try? RowRegistry(data: data) else {
            fatalError("rows.json absent ou illisible : relancer scripts/export-rows.py")
        }
        return registry
    }()

    func rows(for page: BrowsePage) -> [RowSpec] {
        let ids = pages[page.rawValue] ?? []
        let specs = ids.compactMap { all[$0] }
        // Accueil : les premières rangées seulement, comme Android sans réglage personnalisé.
        return page == .home ? Array(specs.prefix(defaultVisibleRows)) : specs
    }
}
