import Foundation

/// Rangées de l'accueil choisies par l'utilisateur, au format JSON de
/// `HomeRows` d'Android : `order` (ids de rangées dans l'ordre voulu, les
/// autres suivent dans l'ordre par défaut) et `hidden` (ids cachés).
/// Vide = disposition par défaut.
nonisolated struct HomeRows: Codable, Equatable, Hashable, Sendable {
    var order: [String] = []
    var hidden: Set<String> = []

    init(order: [String] = [], hidden: Set<String> = []) {
        self.order = order
        self.hidden = hidden
    }

    init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        order = (try? c.decodeIfPresent([String].self, forKey: .order)) ?? []
        hidden = (try? c.decodeIfPresent(Set<String>.self, forKey: .hidden)) ?? []
    }

    func encode(to encoder: Encoder) throws {
        var c = encoder.container(keyedBy: CodingKeys.self)
        try c.encode(order, forKey: .order)
        try c.encode(hidden.sorted(), forKey: .hidden)
    }

    private enum CodingKeys: String, CodingKey { case order, hidden }
}

/// Rangées de l'accueil et entrées du rail, dans UserDefaults.
nonisolated enum HomePrefs {
    static let rowsKey = "movix_tv_home_rows"
    static let railHiddenKey = "movix_tv_rail_hidden"

    static func rows(defaults: UserDefaults = .standard) -> HomeRows {
        guard let raw = defaults.string(forKey: rowsKey) else { return HomeRows() }
        return (try? JSONDecoder().decode(HomeRows.self, from: Data(raw.utf8))) ?? HomeRows()
    }

    /// `nil` ou vide : retour à la disposition par défaut (clé effacée).
    static func saveRows(_ rows: HomeRows?, defaults: UserDefaults = .standard) {
        guard let rows, rows != HomeRows(),
              let data = try? JSONEncoder().encode(rows) else {
            defaults.removeObject(forKey: rowsKey)
            return
        }
        defaults.set(String(decoding: data, as: UTF8.self), forKey: rowsKey)
    }

    /// Noms d'entrées cachées, tels qu'écrits (noms de `Section` d'Android, en majuscules).
    static func railHiddenNames(defaults: UserDefaults = .standard) -> Set<String> {
        let raw = defaults.string(forKey: railHiddenKey) ?? ""
        return Set(raw.split(separator: ",").map { $0.trimmingCharacters(in: .whitespaces).uppercased() }.filter { !$0.isEmpty })
    }

    static func saveRailHidden(_ names: Set<String>, defaults: UserDefaults = .standard) {
        if names.isEmpty {
            defaults.removeObject(forKey: railHiddenKey)
        } else {
            defaults.set(names.sorted().joined(separator: ","), forKey: railHiddenKey)
        }
    }
}

extension Section {
    /// Entrées du rail que l'on peut cacher (Réglages ne l'est jamais), dans l'ordre du rail.
    static var hideable: [Section] { allCases.filter { $0 != .settings } }

    /// Nom écrit dans le réglage, celui de `Section` côté Android.
    var prefName: String { rawValue.uppercased() }

    /// Entrées cachées d'après le réglage. Noms inconnus ignorés ; tout caché
    /// ne compte pas (le rail garderait Réglages seul).
    static func railHidden(defaults: UserDefaults = .standard) -> Set<Section> {
        effectiveHidden(names: HomePrefs.railHiddenNames(defaults: defaults))
    }

    static func effectiveHidden(names: Set<String>) -> Set<Section> {
        let hidden = Set(hideable.filter { names.contains($0.prefName) })
        return hidden.count >= hideable.count ? [] : hidden
    }

    /// Première entrée visible du rail, Accueil en tête s'il l'est.
    static func firstVisible(hidden: Set<Section>) -> Section {
        if !hidden.contains(.home) { return .home }
        return hideable.first { !hidden.contains($0) } ?? .settings
    }
}

nonisolated extension RowRegistry {
    /// Rangées que l'on peut ajouter à l'accueil en plus des siennes.
    var homeExtras: [RowSpec] { (pages["homeExtras"] ?? []).compactMap { all[$0] } }

    /// Toutes les rangées proposées pour l'accueil : les siennes, puis les extras.
    var homeChoices: [RowSpec] {
        var seen = Set<String>()
        return ((pages[BrowsePage.home.rawValue] ?? []).compactMap { all[$0] } + homeExtras)
            .filter { seen.insert($0.id).inserted }
    }

    /// Rangées de l'accueil selon le réglage, même règle qu'Android :
    /// - jamais personnalisé (`order` vide) : celles de l'accueil hors `hidden`,
    ///   limitées aux `defaultVisibleRows` premières ;
    /// - sinon : les rangées connues de `order` dans cet ordre, puis les autres
    ///   de l'accueil dans l'ordre par défaut, sans `hidden`, toutes affichées.
    /// Jamais vide : à défaut, la disposition par défaut.
    func homeRows(_ prefs: HomeRows) -> [RowSpec] {
        let home = (pages[BrowsePage.home.rawValue] ?? []).compactMap { all[$0] }
        let rows: [RowSpec]
        if prefs.order.isEmpty {
            rows = Array(home.filter { !prefs.hidden.contains($0.id) }.prefix(defaultVisibleRows))
        } else {
            let choices = Dictionary(homeChoices.map { ($0.id, $0) }, uniquingKeysWith: { first, _ in first })
            var seen = Set<String>()
            let picked = prefs.order.filter { seen.insert($0).inserted }.compactMap { choices[$0] }
            let pickedIds = Set(picked.map(\.id))
            let rest = home.filter { !pickedIds.contains($0.id) }
            rows = (picked + rest).filter { !prefs.hidden.contains($0.id) }
        }
        return rows.isEmpty ? Array(home.prefix(defaultVisibleRows)) : rows
    }

    /// Ordre complet montré dans les réglages : celui du réglage, puis les autres rangées proposées.
    func homeOrder(_ prefs: HomeRows) -> [String] {
        let known = Set(homeChoices.map(\.id))
        var seen = Set<String>()
        let ordered = prefs.order.filter { known.contains($0) && seen.insert($0).inserted }
        return ordered + homeChoices.map(\.id).filter { !seen.contains($0) }
    }

    /// Réglage qui donne exactement `order` avec les seules rangées de `visible`.
    static func customRows(order: [String], visible: Set<String>) -> HomeRows {
        HomeRows(order: order, hidden: Set(order.filter { !visible.contains($0) }))
    }
}
