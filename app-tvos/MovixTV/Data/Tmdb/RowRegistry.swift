import Foundation
import SwiftUI

nonisolated enum RowLayout: Sendable {
    case poster, rank
}

nonisolated enum RowSource: String, Sendable {
    /// Liste TMDB (`path` + `params`).
    case tmdb
    /// Catalogue d'anime-sama de la Main API (`AnimeCatalogue`).
    case animeCatalogue
    /// Accueil : plateformes, sagas, et recommandations du profil données par le serveur.
    case providers, sagas, because, genres, also
}

/// Une rangée du registre.
nonisolated struct RowSpec: Sendable, Identifiable, Hashable {
    var id: String
    /// Français, ou clé du catalogue de textes quand `english` manque.
    var title: String
    var english: String?
    var path: String
    var type: MediaType
    /// Valeurs brutes ; `-120` (il y a 120 jours) est résolu par `resolvedParams`.
    var params: [String: String]
    var layout: RowLayout = .poster
    var limit: Int?
    var dedupe: Bool = true
    var source: RowSource = .tmdb
    /// La rangée n'existe que ce mois-là.
    var month: Int?

    init(id: String, title: String, path: String, type: MediaType, params: [String: String] = [:],
         layout: RowLayout = .poster, limit: Int? = nil, dedupe: Bool = true) {
        self.id = id
        self.title = title
        self.path = path
        self.type = type
        self.params = params
        self.layout = layout
        self.limit = limit
        self.dedupe = dedupe
    }

    /// Titre dans la langue de l'appli.
    var name: Text {
        guard let english else { return Text(LocalizedStringKey(title)) }
        return Text(verbatim: L10n.language == .en ? english : title)
    }

    /// Paramètres prêts à envoyer : les dates glissantes sont recalculées à chaque appel.
    func resolvedParams(now: Date = Date()) -> [String: String] {
        params.mapValues { value in
            guard value.hasPrefix("-"), let days = Int(value.dropFirst()) else { return value }
            return RowSpec.isoDay(now.addingTimeInterval(-Double(days) * 86_400))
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

/// Registre des rangées : `src/data/rows.json`, la liste commune à toutes les applis.
nonisolated struct RowRegistry: Sendable {
    let all: [String: RowSpec]
    let pages: [String: [String]]
    let homeExtraIds: [String]
    /// Plateformes de l'accueil (identifiants TMDB), dans l'ordre.
    let providers: [Int]
    let sagas: [Int]
    /// Titre de chaque groupe d'une rangée de recommandations, avec `{{name}}`.
    let groupTitles: [String: RowText]

    nonisolated struct RowText: Decodable, Sendable {
        var fr: String
        var en: String
    }

    private struct File: Decodable {
        var rows: [String: Row]
        var pages: [String: [String]]
        var homeExtras: [String]
        var providers: [Int]?
        var sagas: [Int]
    }

    private struct Row: Decodable {
        var fr: String
        var en: String
        var kind: String?
        var path: String?
        var type: MediaType?
        var params: [String: String]?
        var rank: Bool?
        var anime: Bool?
        var month: Int?
        var each: RowText?
    }

    init(data: Data) throws {
        let file = try JSONDecoder().decode(File.self, from: data)
        var all: [String: RowSpec] = [:]
        for (id, row) in file.rows {
            let ranked = row.rank == true
            var spec = RowSpec(id: id, title: row.fr, path: row.path ?? "", type: row.type ?? .movie, params: row.params ?? [:],
                               layout: ranked ? .rank : .poster, limit: ranked ? 10 : nil, dedupe: !ranked)
            spec.english = row.en
            spec.month = row.month
            if let kind = row.kind {
                // Rangée d'un genre que cette version ne connaît pas : absente, les autres restent.
                guard let source = RowSource(rawValue: kind) else { continue }
                spec.source = source
            } else if row.anime == true {
                spec.source = .animeCatalogue
            }
            all[id] = spec
        }
        self.all = all
        pages = file.pages
        homeExtraIds = file.homeExtras
        providers = file.providers ?? []
        sagas = file.sagas
        groupTitles = file.rows.compactMapValues(\.each)
    }

    static let bundled: RowRegistry = {
        guard let url = Bundle.main.url(forResource: "rows", withExtension: "json"),
              let data = try? Data(contentsOf: url),
              let registry = try? RowRegistry(data: data) else {
            fatalError("rows.json absent ou illisible")
        }
        return registry
    }()

    func rows(for page: BrowsePage) -> [RowSpec] {
        (pages[page.rawValue] ?? []).compactMap { all[$0] }
    }
}
