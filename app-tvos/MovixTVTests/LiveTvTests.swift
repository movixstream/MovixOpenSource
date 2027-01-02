import Foundation
import Testing
@testable import MovixTV

/// TV en direct : listes, regroupement des serveurs, flux et favoris.
struct LiveTvTests {
    private let france = LiveCatalog(id: "vavoo_france", name: "France")
    private func server(_ name: String) -> String { String(localized: "Serveur \(name)", bundle: L10n.bundle) }

    @Test func onlyReadableCatalogsAreListed() {
        let data = Data(#"{"catalogs":[{"id":"vavoo_france","name":"France"},{"id":"northlive_sport","name":"Sport"},{"id":"matches_football","name":"Football"},{"id":"streamed_all","name":"X"}]}"#.utf8)
        #expect(LiveTv.catalogs(data, vip: false).map(\.id) == ["vavoo_france"])
        #expect(LiveTv.catalogs(data, vip: true).map(\.id) == ["vavoo_france", "matches_football"])
        #expect(LiveTv.catalogs(Data("<html>".utf8), vip: true).isEmpty)
    }

    @Test func serversOfAChannelAreGathered() {
        let data = Data(#"""
        {"metas":[{"id":"vavoo_1","name":"TF1 (1)","description":"General"},{"id":"vavoo_2","name":"TF1 FHD (7)","logo":"https://l/tf1.png"},
        {"id":"vavoo_3","name":"TF1 HD (BACKUP) (7)"},{"id":"vavoo_4","name":"CANAL+ HD"},{"id":"vavoo_5","name":"Canal + SD .b"},
        {"id":"vavoo_6","name":"BEIN SPORTS 1 HD [LIVE DURING EVENTS ONLY] (7)"},{"name":"sans identifiant"}]}
        """#.utf8)
        let channels = LiveTv.channels(data, catalog: france)
        #expect(channels.map(\.name) == ["TF1", "CANAL+", "BEIN SPORTS 1"])
        let tf1 = channels[0]
        #expect(tf1.id == "vavoo_2")
        #expect(tf1.variants.map(\.label) == ["FHD · \(server("7"))", "HD · \(server("7"))", server("1")])
        #expect(tf1.variants[1].backup)
        #expect(tf1.logo == "https://l/tf1.png" && tf1.genre == "General")
        #expect(channels[1].variants.map(\.label) == ["HD", "SD · \(server("B"))"])
        // Le nom donné par le serveur se cherche aussi.
        #expect(LiveTv.search(channels, "during events").map(\.name) == ["BEIN SPORTS 1"])
        #expect(channels[2].variants[0].limited)
        // Une chaîne nommée par un nombre garde son nom.
        #expect(LiveTv.group([LiveChannel(id: "a", name: "RMC SPORT 4 (1)")]).first?.name == "RMC SPORT 4")
    }

    @Test func eventsNeedAServer() {
        let data = Data(#"{"metas":[{"id":"match_1","name":"A vs B","_timestamp":1798583400000,"_competition":"NCAA","_isLive":true,"_serverCount":2},{"id":"match_2","name":"C vs D","_serverCount":0}]}"#.utf8)
        let events = LiveTv.channels(data, catalog: LiveCatalog(id: "matches_all", name: "Tous"))
        #expect(events.map(\.playable) == [true, false])
        #expect(events[0].event?.live == true && events[0].event?.competition == "NCAA")
        #expect(events[0].event?.start == Date(timeIntervalSince1970: 1_798_583_400))
    }

    @Test func embedsAndEmptyStreamsAreSkipped() {
        let data = Data(#"""
        {"streams":[{"title":"Web","url":"https://e/embed","_isEmbed":true},{"title":"Local","url":""},{"title":"Relais","url":"https://d/x.m3u8","proxyUrl":"https://p/x"},
        {"title":"Direct","url":"http://d/i.m3u8"},{"title":"En-têtes","url":"https://d/y.m3u8","referer":"https://r.tv/page","userAgent":"UA"}]}
        """#.utf8)
        let streams = LiveTv.streams(data)
        #expect(streams.map(\.url) == ["https://p/x", "http://d/i.m3u8", "https://d/y.m3u8"])
        #expect(streams[1].headers.isEmpty)
        #expect(streams[2].headers == ["Referer": "https://r.tv/page", "Origin": "https://r.tv", "User-Agent": "UA"])
    }

    @Test func searchIgnoresAccentsAndPunctuation() {
        let channels = ["PLANÈTE+", "CINE+ PREMIER", "FRANCE 2", "RADIO FRANCE"].map { LiveChannel(id: $0, name: $0) }
        #expect(LiveTv.search(channels, "planete +").map(\.name) == ["PLANÈTE+"])
        // Les noms qui commencent par la recherche passent devant.
        #expect(LiveTv.search(channels, "france").map(\.name) == ["FRANCE 2", "RADIO FRANCE"])
        #expect(LiveTv.search(channels, " ").count == 4)
    }

    @Test func lateOnlyBeyondTheUsualGap() {
        #expect(!LiveEdge.isLate(gap: 20, usual: 12) && LiveEdge.isLate(gap: 40, usual: 12))
        #expect(LiveEdge.isKept(100, from: 90) && !LiveEdge.isKept(80, from: 90))
    }

    @Test func favoritesCoverEveryServer() throws {
        let channel = LiveTv.group([LiveChannel(id: "vavoo_1", name: "TF1 (1)"), LiveChannel(id: "vavoo_2", name: "TF1 FHD (7)")])[0]
        // Ajoutée sur le site par un autre serveur, avec un favori que l'appli ne lit pas.
        let site = #"[{"key":"northlive:x","source":"northlive","id":"x"},{"key":"vavoo:vavoo_1","source":"vavoo","id":"vavoo_1","name":"TF1"}]"#
        var values = [Library.liveFavoritesKey: site]
        #expect(SyncMerge.isSynced(Library.liveFavoritesKey))
        #expect(Library.isLiveFavorite(values, channel))
        values[Library.liveFavoritesKey] = try #require(Library.toggleLiveFavorite(values, channel)[Library.liveFavoritesKey] ?? nil)
        #expect(!Library.isLiveFavorite(values, channel))
        #expect(values[Library.liveFavoritesKey]?.contains("northlive:x") == true)
        values[Library.liveFavoritesKey] = try #require(Library.toggleLiveFavorite(values, channel)[Library.liveFavoritesKey] ?? nil)
        #expect(Library.liveFavorites(values).map(\.id) == ["vavoo_2"])
    }

    @Test func favoritesOfEveryListComeBackWithTheirServers() throws {
        var values: [String: String] = [:]
        var french = LiveTv.group([LiveChannel(id: "vavoo_1", name: "TF1 (1)", catalog: "vavoo_france"),
                                   LiveChannel(id: "vavoo_2", name: "TF1 FHD (7)", catalog: "vavoo_france")])[0]
        let russian = LiveChannel(id: "vavoo_9", name: "TNT", catalog: "vavoo_russia")
        for channel in [french, russian] {
            values[Library.liveFavoritesKey] = try #require(Library.toggleLiveFavorite(values, channel)[Library.liveFavoritesKey] ?? nil)
        }
        #expect(Library.liveFavorites(values).map(\.catalog) == ["vavoo_russia", "vavoo_france"])
        // Un autre serveur est passé devant depuis : la même chaîne quand même. TNT a disparu de sa liste.
        french.id = "vavoo_1"
        let found = Library.liveFavorites(values, in: [french])
        #expect(found.map(\.id) == ["vavoo_9", "vavoo_1"])
        #expect(found.map(\.variants.count) == [1, 2])
    }
}
