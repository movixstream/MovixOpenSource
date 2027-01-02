import Foundation

/// Titres à tirer « Au hasard », la règle du site : `tests/fixtures/explorer.json`.
nonisolated enum Lucky {
    enum Failure { case down, nothing }

    /// Une page en panne vaut `nil`. Sans titre : la panne d'abord, sinon rien n'est permis à ce profil.
    static func pool(_ pages: [[MediaItem]?]) -> (titles: [MediaItem], failure: Failure?) {
        var seen = Set<String>()
        let titles = pages.compactMap { $0 }.joined().filter { item in
            !item.overview.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
                && (item.posterPath ?? item.backdropPath) != nil && seen.insert(item.key).inserted
        }
        return (titles, titles.isEmpty ? (pages.contains { $0 == nil } ? .down : .nothing) : nil)
    }
}
