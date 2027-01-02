import Foundation

/// Mots-clés TMDB du CinéGraph : ceux qui ne disent rien de l'histoire, et les
/// libellés français des autres (TMDB ne les traduit pas). Listes du site
/// (src/services/cineGraph/keywords.ts), exportées par scripts/export-keywords.py.
nonisolated enum CineKeywords {
    private struct Lists: Decodable {
        var ignored: Set<String> = []
        var fr: [String: String] = [:]
    }

    private static let lists: Lists = {
        guard let url = Bundle.main.url(forResource: "keywords", withExtension: "json"), let data = try? Data(contentsOf: url) else { return Lists() }
        return (try? JSONDecoder().decode(Lists.self, from: data)) ?? Lists()
    }()

    private static func key(_ name: String) -> String { name.trimmingCharacters(in: .whitespacesAndNewlines).lowercased() }

    /// Vrai pour un mot-clé qui ne dit rien du thème : production, source, ton, genre répété.
    static func isMeta(_ name: String) -> Bool {
        let key = key(name)
        return key.isEmpty || key.hasPrefix("based on ") || key.hasPrefix("inspired by ") || key.hasSuffix(" adaptation")
            || lists.ignored.contains(key)
    }

    static func label(_ name: String, language: String) -> String {
        let name = name.trimmingCharacters(in: .whitespacesAndNewlines)
        guard language.lowercased().hasPrefix("fr") else { return name }
        let key = key(name)
        if let label = lists.fr[key] { return label }
        // « 1980s », « 19th century » : une règle couvre toutes les décennies et tous les siècles.
        if let match = key.wholeMatch(of: /(\d{3}0)s/) { return "années \(match.1)" }
        if let match = key.wholeMatch(of: /(\d{1,2})(?:st|nd|rd|th) century/), let century = Int(match.1), let roman = roman(century) {
            return century == 1 ? "Ier siècle" : "\(roman)e siècle"
        }
        return name
    }

    private static func roman(_ number: Int) -> String? {
        guard (1...21).contains(number) else { return nil }
        let units = ["", "I", "II", "III", "IV", "V", "VI", "VII", "VIII", "IX"]
        return String(repeating: "X", count: number / 10) + units[number % 10]
    }
}
