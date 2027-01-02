import Foundation

/// Titres retirés de « Reprendre » sur cette télé, par profil relié : clé
/// `movie:id` ou `tv:id` → date du retrait. Le titre revient s'il est relu
/// après, comme sur le site (`DELETE /api/history/continue/:type/:id`).
nonisolated enum ContinueHidden {
    static let baseKey = "movix_tv_continue_hidden"
    /// Au-delà, les plus anciens retraits sont oubliés.
    static let maxEntries = 200

    static func key(_ scope: String?) -> String {
        scope.map { "\(baseKey)_\($0)" } ?? baseKey
    }

    static func load(scope: String?, defaults: UserDefaults = .standard) -> [String: String] {
        defaults.dictionary(forKey: key(scope)) as? [String: String] ?? [:]
    }

    static func hide(_ mediaKey: String, at date: String = Library.now(), scope: String?, defaults: UserDefaults = .standard) {
        var all = load(scope: scope, defaults: defaults)
        all[mediaKey] = date
        if all.count > maxEntries {
            for old in all.sorted(by: { $0.value < $1.value }).prefix(all.count - maxEntries) { all[old.key] = nil }
        }
        defaults.set(all, forKey: key(scope))
    }

    /// Retiré, et pas rouvert depuis.
    static func isHidden(_ entry: ContinueEntry, in hidden: [String: String]) -> Bool {
        guard let at = hidden[entry.mediaKey].flatMap(date) else { return false }
        let seen = [entry.progress.timestamp, entry.openedAt ?? ""].compactMap(date).max()
        return seen.map { $0 <= at } ?? true
    }

    static func date(_ raw: String) -> Date? {
        let f = ISO8601DateFormatter()
        f.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
        if let d = f.date(from: raw) { return d }
        f.formatOptions = [.withInternetDateTime]
        return f.date(from: raw)
    }
}
