import Foundation
import Testing
@testable import MovixTV

struct SearchHistoryTests {
    @Test func pushPutsTheQueryFirstWithoutDuplicates() {
        var recent = ["Dune", "Amélie"]
        recent = SearchHistory.push(recent, "  amelie ")
        #expect(recent == ["amelie", "Dune"])
        recent = SearchHistory.push(recent, "a")
        #expect(recent == ["amelie", "Dune"])
        let full = (1...10).reduce([String]()) { SearchHistory.push($0, "titre \($1)") }
        #expect(full.count == SearchHistory.maxRecent)
        #expect(full.first == "titre 10")
    }

    @Test func suggestionsCompleteTheTypedWords() {
        let titles = ["Entretien avec un vampire", "Interstellar", "The Internship", "Inter", "Interstellar", "Inside Out"]
        #expect(SearchHistory.suggestions("inter", titles: titles) == ["Interstellar", "The Internship"])
        #expect(SearchHistory.suggestions("le bur", titles: ["Le Bureau des légendes", "Bureau"]) == ["Le Bureau des légendes"])
        #expect(SearchHistory.suggestions("ete", titles: ["L'Été dernier"]) == ["L'Été dernier"])
        #expect(SearchHistory.suggestions(" ", titles: titles).isEmpty)
        let many = (1...10).map { "Star \($0)" }
        #expect(SearchHistory.suggestions("sta", titles: many).count == SearchHistory.maxSuggestions)
    }

    @Test func historyIsKeptPerProfile() throws {
        let suite = "SearchHistoryTests-\(UUID().uuidString)"
        let defaults = try #require(UserDefaults(suiteName: suite))
        defer { defaults.removePersistentDomain(forName: suite) }
        SearchHistory.save(["Dune"], scope: "u_p1", defaults: defaults)
        SearchHistory.save(["Bluey"], scope: "u_kids", defaults: defaults)
        #expect(SearchHistory.recent(scope: "u_p1", defaults: defaults) == ["Dune"])
        #expect(SearchHistory.recent(scope: "u_kids", defaults: defaults) == ["Bluey"])
        #expect(SearchHistory.recent(scope: nil, defaults: defaults).isEmpty)
        SearchHistory.save([], scope: "u_p1", defaults: defaults)
        #expect(SearchHistory.recent(scope: "u_p1", defaults: defaults).isEmpty)
    }
}
