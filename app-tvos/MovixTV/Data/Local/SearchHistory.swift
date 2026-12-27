import Foundation

/// Recherches récentes et titres proposés sous le clavier. Règles de
/// app-tv/.../ui/search/SearchInput.kt ; l'historique est rangé par profil
/// (un profil enfant ne voit pas les recherches des autres).
nonisolated enum SearchHistory {
    static let maxLength = 80
    static let minQuery = 2
    static let maxRecent = 8
    static let maxSuggestions = 4
    static let baseKey = "movix_tv_search_recent"

    // MARK: Règles

    /// Texte recherché, espaces réduits ; moins de 2 caractères utiles : rien.
    static func searchable(_ query: String) -> String? {
        let q = collapse(query)
        return q.count >= minQuery ? q : nil
    }

    /// Forme de comparaison : minuscules sans accents ni espaces superflus,
    /// pour que « Amélie » et « amelie » ne fassent qu'une entrée.
    static func fold(_ text: String) -> String {
        collapse(text).folding(options: [.caseInsensitive, .diacriticInsensitive], locale: Locale(identifier: "fr")).lowercased()
    }

    /// Recherche ouverte en tête de l'historique, sans doublon.
    static func push(_ recent: [String], _ query: String) -> [String] {
        guard let q = searchable(query).map({ String($0.prefix(maxLength)) }) else { return recent }
        let key = fold(q)
        return Array(([q] + recent.filter { fold($0) != key }).prefix(maxRecent))
    }

    /// Titres proposés, pris parmi les titres connus (les plus connus d'abord) :
    /// seulement ceux qui complètent vraiment le texte tapé (chaque mot tapé
    /// commence un mot du titre, dans l'ordre). IMDb propose aussi des titres
    /// sans rapport en français (« inter » → « Entretien avec un vampire ») :
    /// ils restent dans la grille, pas ici. Le titre qui commence par le texte
    /// passe devant ; sinon l'ordre reçu est gardé.
    static func suggestions(_ query: String, titles: [String]) -> [String] {
        let q = fold(query)
        let tokens = words(q)
        guard !tokens.isEmpty else { return [] }
        var seen = Set<String>()
        let matching = titles.map(collapse).filter { title in
            let f = fold(title)
            return !title.isEmpty && seen.insert(f).inserted && f != q && completes(tokens, words(f))
        }
        let starting = matching.filter { fold($0).hasPrefix(q) }
        let others = matching.filter { !fold($0).hasPrefix(q) }
        return Array((starting + others).prefix(maxSuggestions))
    }

    /// Chaque mot tapé est le début d'un mot du titre, dans le même ordre.
    private static func completes(_ tokens: [String], _ titleWords: [String]) -> Bool {
        var i = 0
        for token in tokens {
            while i < titleWords.count && !titleWords[i].hasPrefix(token) { i += 1 }
            if i == titleWords.count { return false }
            i += 1
        }
        return true
    }

    private static func words(_ folded: String) -> [String] {
        folded.components(separatedBy: CharacterSet.alphanumerics.inverted).filter { !$0.isEmpty }
    }

    private static func collapse(_ text: String) -> String {
        text.split(whereSeparator: \.isWhitespace).joined(separator: " ")
    }

    // MARK: Stockage (UserDefaults, propre à la télé)

    /// Clé du profil (`PlaybackSettings.scope`), ou de la télé sans compte relié.
    static func key(_ scope: String?) -> String {
        scope.map { "\(baseKey)_\($0)" } ?? baseKey
    }

    static func recent(scope: String?, defaults: UserDefaults = .standard) -> [String] {
        defaults.stringArray(forKey: key(scope)) ?? []
    }

    static func save(_ recent: [String], scope: String?, defaults: UserDefaults = .standard) {
        if recent.isEmpty {
            defaults.removeObject(forKey: key(scope))
        } else {
            defaults.set(Array(recent.prefix(maxRecent)), forKey: key(scope))
        }
    }
}
