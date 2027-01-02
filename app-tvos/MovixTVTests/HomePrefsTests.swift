import Foundation
import Testing
@testable import MovixTV

struct HomePrefsTests {
    private func defaults() -> UserDefaults {
        UserDefaults(suiteName: "home-tests-\(UUID().uuidString)")!
    }

    private let registry = RowRegistry.bundled
    private var home: [String] { registry.pages["home"] ?? [] }

    @Test func readsAndroidJsonAndSavesItBack() throws {
        let d = defaults()
        d.set(#"{"order":["films","tendances"],"hidden":["series"],"extra":1}"#, forKey: HomePrefs.rowsKey)
        let rows = HomePrefs.rows(defaults: d)
        #expect(rows.order == ["films", "tendances"] && rows.hidden == ["series"])
        HomePrefs.saveRows(rows, defaults: d)
        #expect(HomePrefs.rows(defaults: d) == rows)
        // Valeur illisible : disposition par défaut.
        d.set("pas du json", forKey: HomePrefs.rowsKey)
        #expect(HomePrefs.rows(defaults: d) == HomeRows())
        HomePrefs.saveRows(nil, defaults: d)
        #expect(d.object(forKey: HomePrefs.rowsKey) == nil)
    }

    @Test func defaultLayoutShowsEveryRowOfTheSeason() {
        #expect(registry.homeRows(HomeRows(), month: nil).map(\.id) == home)
        #expect(registry.homeRows(HomeRows(hidden: [home[0]]), month: nil).map(\.id) == Array(home.dropFirst()))
        #expect(registry.homeRows(HomeRows(), month: 12).map(\.id) == home.filter { $0 != "halloween" })
        #expect(registry.homeRows(HomeRows(), month: 10).map(\.id) == home.filter { $0 != "noel" })
        #expect(registry.homeRows(HomeRows(), month: 5).map(\.id) == home.filter { $0 != "noel" && $0 != "halloween" })
    }

    @Test func customOrderPutsPickedRowsFirstThenTheRest() throws {
        let extra = try #require(registry.homeExtras.first?.id)
        let rows = HomeRows(order: [extra, home[2], "inconnue", extra], hidden: [home[0]])
        let ids = registry.homeRows(rows, month: nil).map(\.id)
        #expect(ids.prefix(2) == [extra, home[2]])
        #expect(!ids.contains(home[0]) && !ids.contains("inconnue"))
        #expect(ids.count == home.count - 1 + 1)
    }

    @Test func emptyHomeFallsBackToDefaults() {
        let all = registry.homeOrder(HomeRows())
        let rows = RowRegistry.customRows(order: all, visible: [])
        #expect(registry.homeRows(rows, month: nil).map(\.id) == home)
    }

    @Test func settingsOrderListsEveryChoiceOnce() {
        let order = registry.homeOrder(HomeRows(order: [home[3], home[3], "inconnue"]))
        #expect(order.first == home[3])
        #expect(Set(order) == Set(registry.homeChoices.map(\.id)))
        #expect(order.count == registry.homeChoices.count)
        // Le réglage produit par l'écran redonne exactement ce qui est visible.
        let visible: Set<String> = [order[1], order[5]]
        let rows = RowRegistry.customRows(order: order, visible: visible)
        #expect(Set(registry.homeRows(rows, month: nil).map(\.id)) == visible)
    }

    @Test func railHiddenUsesAndroidNamesAndKeepsOneEntry() {
        let d = defaults()
        d.set("HOME, movies,SETTINGS,unknown", forKey: HomePrefs.railHiddenKey)
        #expect(Section.railHidden(defaults: d) == [.home, .movies])
        HomePrefs.saveRailHidden(Set(Section.hideable.map(\.prefName)), defaults: d)
        #expect(Section.railHidden(defaults: d).isEmpty)
        HomePrefs.saveRailHidden(["SEARCH", "WATCHLIST"], defaults: d)
        #expect(d.string(forKey: HomePrefs.railHiddenKey) == "SEARCH,WATCHLIST")
        HomePrefs.saveRailHidden([], defaults: d)
        #expect(d.object(forKey: HomePrefs.railHiddenKey) == nil)
        // Android écrit PARTY et LIVE : mêmes noms ici.
        d.set("PARTY,LIVE", forKey: HomePrefs.railHiddenKey)
        #expect(Section.railHidden(defaults: d) == [.party, .live])
        #expect(Section.firstVisible(hidden: [.search]) == .home)
        #expect(Section.firstVisible(hidden: [.search, .home]) == .movies)
        // La recherche en dernier choix.
        #expect(Section.firstVisible(hidden: [.home]) == .movies)
        #expect(Section.firstVisible(hidden: Set(Section.hideable).subtracting([.search])) == .search)
        #expect(Section.firstVisible(hidden: Set(Section.hideable)) == .settings)
    }

    @Test func accentReadsAndroidIdsAndForgetsRed() {
        let d = defaults()
        #expect(AccentColor.of(nil) == .red && AccentColor.of("inconnu") == .red)
        let appearance = Appearance(defaults: d)
        appearance.setAccent(.blue)
        #expect(d.string(forKey: Appearance.accentKey) == "blue")
        #expect(Appearance(defaults: d).accent == .blue)
        appearance.setAccent(.red)
        #expect(d.object(forKey: Appearance.accentKey) == nil)
        #expect(AccentColor.purple.hex == 0x9333EA)
    }
}
