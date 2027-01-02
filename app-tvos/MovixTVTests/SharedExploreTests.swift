import Foundation
import Testing
@testable import MovixTV

/// Cas communs à toutes les plateformes, lus à la racine du dépôt.
private func cases(_ file: String) throws -> [String: [[String: Any]]] {
    let root = URL(filePath: #filePath).deletingLastPathComponent().deletingLastPathComponent().deletingLastPathComponent()
    return try #require(JSONSerialization.jsonObject(with: SharedList.repaired(Data(contentsOf: root.appending(path: "tests/fixtures/\(file)")))) as? [String: [[String: Any]]])
}

private func text(_ value: Any?) -> String? {
    guard let value, !(value is NSNull) else { return nil }
    return (try? JSONSerialization.data(withJSONObject: value, options: [.sortedKeys, .fragmentsAllowed])).map { String(decoding: $0, as: UTF8.self) }
}

private func parsed(_ raw: String?) -> Any? { raw.flatMap { try? JSONSerialization.jsonObject(with: Data($0.utf8), options: .fragmentsAllowed) } }

private func date(_ raw: Any?) throws -> Date {
    let raw = try #require(raw as? String)
    return try #require(try? Date(raw, strategy: raw.contains(".") ? Date.ISO8601FormatStyle(includingFractionalSeconds: true) : .iso8601))
}

private func title(_ raw: [String: Any]) -> MediaItem {
    MediaItem(id: raw["id"] as? Int ?? 0, type: raw["type"] as? String == "tv" ? .tv : .movie, title: raw["title"] as? String ?? "",
              posterPath: raw["poster"] as? String, backdropPath: nil, overview: "", rating: nil, year: nil,
              releasedOn: (raw["date"] as? String).flatMap { $0.isEmpty ? nil : $0 })
}

/// « Explorer » : `tests/fixtures/explorer.json`.
struct SharedExploreTests {
    private let rules: [String: [[String: Any]]]

    init() throws { rules = try cases("explorer.json") }

    private func filter(_ raw: Any?) throws -> DiscoverFilter {
        let raw = try #require(raw as? [String: Any])
        var f = DiscoverFilter(type: raw["type"] as? String == "tv" ? .tv : .movie, genres: Set(raw["genres"] as? [Int] ?? []))
        if let sort = raw["sort"] as? String { f.sort = try #require(DiscoverSort(rawValue: sort)) }
        if let years = raw["years"] as? [Int] { f.years = years[0]...years[1] }
        f.minRating = raw["minRating"] as? Int ?? 0
        f.origin = (raw["origin"] as? String).flatMap(DiscoverOrigin.init)
        f.provider = raw["provider"] as? Int
        f.anime = raw["keyword"] as? Int == 210024
        return f
    }

    @Test func discover() throws {
        for c in try #require(rules["discover"]) {
            let now = try date(c["now"]), spec = try filter(c["filter"]).spec(at: now)
            #expect(spec.path == c["path"] as? String, "\(c["name"] ?? "")")
            #expect(spec.resolvedParams(now: now) == c["params"] as? [String: String], "\(c["name"] ?? "")")
        }
        for c in try #require(rules["withType"]) {
            let next = try filter(c["filter"]).with(type: c["type"] as? String == "tv" ? .tv : .movie)
            #expect(next.genres.sorted() == (c["genres"] as? [Int])?.sorted(), "\(c["name"] ?? "")")
        }
    }

    @Test func sagas() throws {
        for c in try #require(rules["sagaOrder"]) {
            let parts = try #require(c["parts"] as? [[String: Any]]).map { $0.merging(["title": "F"]) { $1 } }
            let json = try JSONSerialization.data(withJSONObject: ["id": 1, "parts": parts])
            #expect(try JSONDecoder().decode(TmdbSaga.self, from: json).saga.films.map(\.id) == c["ids"] as? [Int], "\(c["name"] ?? "")")
        }
        for c in try #require(rules["sagaName"]) {
            #expect(Saga(id: 1, name: c["full"] as? String ?? "").title == c["shown"] as? String, "\(c["name"] ?? "")")
        }
        for c in try #require(rules["sagaFacts"]) {
            let facts = SagaFacts(try #require(c["films"] as? [[String: Any]]).map { raw in
                var film = title(raw)
                film.year = film.releasedOn.map { String($0.prefix(4)) }
                film.rating = raw["rating"] as? Double
                return film
            })
            #expect(facts.years == c["years"] as? String && facts.rating == c["rating"] as? Double, "\(c["name"] ?? "")")
        }
        for c in try #require(rules["sagaProgress"]) {
            let found = SagaProgress(try #require(c["films"] as? [[String: Any]]).map(title), values: c["values"] as? [String: String] ?? [:],
                                     today: RowSpec.isoDay(try date(c["now"])))
            #expect(found.watched.sorted() == c["watched"] as? [Int], "\(c["name"] ?? "")")
            #expect(found.next?.id == c["next"] as? Int, "\(c["name"] ?? "")")
        }
    }

    @Test func calendar() throws {
        for c in try #require(rules["calendar"]) {
            let lists = try #require(c["lists"] as? [[[String: Any]]]).map { list in
                list.map { e in
                    let kind: CalendarEvent.Kind = switch e["kind"] as? String {
                    case "digital": .digital
                    case "episode": .episode(season: e["season"] as? Int ?? 0, number: e["episode"] as? Int ?? 0, name: "")
                    case "series": .series
                    case "anime": .anime(id: "a", note: nil, time: nil, label: "\(e["label"] ?? "") · \(e["lang"] ?? "")")
                    default: .cinema
                    }
                    return CalendarEvent(day: e["day"] as? String ?? "", item: title(e), kind: kind, mine: e["mine"] as? Bool ?? false)
                }
            }
            let days = ReleaseCalendar.merge(lists, from: c["from"] as? String ?? "", to: c["to"] as? String ?? "")
            let wanted = try #require(c["days"] as? [[String: Any]])
            #expect(days.map(\.day) == wanted.map { $0["day"] as? String }, "\(c["name"] ?? "")")
            #expect(days.map { $0.events.map(\.item.id) } == wanted.map { $0["ids"] as? [Int] ?? [] }, "\(c["name"] ?? "")")
            for (day, raw) in zip(days, wanted) {
                guard let episodes = raw["episodes"] as? [[Int]] else { continue }
                let shown = day.events.map { event -> [Int] in
                    guard case .episode(_, let first, _, let last) = event.kind else { return [] }
                    return [first] + (last.map { [$0] } ?? [])
                }
                #expect(shown == episodes, "\(c["name"] ?? "")")
            }
        }
    }

    @Test func airing() throws {
        for c in try #require(rules["airingShows"]) {
            func shows(_ key: String) throws -> [TmdbItem] {
                try JSONDecoder().decode([TmdbItem].self, from: JSONSerialization.data(withJSONObject: try #require(c[key])))
            }
            let found = ReleaseCalendar.airingShows(today: try shows("today"), week: try shows("week"), airing: try shows("airing"), known: try shows("known"))
            #expect(found == c["ids"] as? [Int], "\(c["name"] ?? "")")
        }
        for c in try #require(rules["readableTitle"]) {
            #expect(ReleaseCalendar.isReadable(c["title"] as? String ?? "") == c["readable"] as? Bool, "\(c["name"] ?? "")")
        }
    }

    @Test func animes() throws {
        for c in try #require(rules["animeReleases"]) {
            // Les cas ne donnent que les champs de la règle.
            let raw = try #require(c["entries"] as? [[String: Any]]).map { $0.merging(["slug": "a", "seasonPath": "s"]) { $1 } }
            let entries = try JSONDecoder().decode([AnimePlanning.Entry].self, from: JSONSerialization.data(withJSONObject: raw))
            let events = entries.compactMap { $0.event(from: c["from"] as? String ?? "", to: c["to"] as? String ?? "", in: .gmt) }
            let wanted = try #require(c["events"] as? [[String: Any]])
            #expect(events.map(\.day) == wanted.map { $0["day"] as? String } && events.map(\.item.id) == wanted.map { $0["id"] as? Int }, "\(c["name"] ?? "")")
            for (event, raw) in zip(events, wanted) {
                guard case .anime(_, let note, let time, let label) = event.kind else { Issue.record("pas un animé"); continue }
                #expect(event.item.type.path == raw["type"] as? String && time == raw["time"] as? String)
                #expect(label == "\(raw["label"] ?? "") · \(raw["lang"] ?? "")")
                #expect(note == (raw["delayed"] as? Bool == true ? .delayed : raw["estimated"] as? Bool == true ? .estimated : nil))
            }
        }
    }

    @MainActor @Test func pages() throws {
        let known: [(String, ExplorePage)] = [("topten", .topTen), ("sagas", .sagas), ("calendar", .calendar), ("surprise", .surprise),
                                              ("cinegraph", .cineGraph(nil)), ("shared", .sharedLists), ("year", .year), ("requests", .requests)]
        for c in try #require(rules["pages"]) {
            let open = known.filter { $0.1.isOpen(ageLimit: c["age"] as? Int ?? 0) }.map(\.0)
            #expect(open == c["pages"] as? [String], "\(c["name"] ?? "")")
        }
    }

    @Test func filters() throws {
        for c in try #require(rules["filterGenres"]) {
            let genres = c["type"] as? String == "tv" ? DiscoverFilter.tvGenres : DiscoverFilter.movieGenres
            #expect(genres.sorted() == c["ids"] as? [Int], "\(c["name"] ?? "")")
        }
        for c in try #require(rules["region"]) {
            #expect(ReleaseCalendar.region(c["language"] as? String ?? "") == c["region"] as? String, "\(c["name"] ?? "")")
        }
    }

    @Test func lucky() throws {
        for c in try #require(rules["lucky"]) {
            let pages = try #require(c["pages"] as? [Any]).map { page in
                (page as? [[String: Any]])?.map { raw in
                    var item = title(raw)
                    item.overview = raw["overview"] as? String ?? ""
                    item.backdropPath = raw["backdrop"] as? String
                    // Un cas qui ne parle pas d'image en a une.
                    if item.posterPath == nil, item.backdropPath == nil, raw["bare"] == nil { item.posterPath = "/a.jpg" }
                    return item
                }
            }
            let drawn = Lucky.pool(pages)
            #expect(drawn.titles.map(\.id) == c["ids"] as? [Int], "\(c["name"] ?? "")")
            #expect(drawn.failure == (c["error"] as? String).map { $0 == "down" ? .down : .nothing }, "\(c["name"] ?? "")")
        }
    }

    @Test func alerts() throws {
        for c in try #require(rules["toggleAlert"]) {
            let raw = try #require(c["episode"] as? [String: Any])
            let episode = Episode(number: raw["number"] as? Int ?? 0, title: raw["title"] as? String ?? "", overview: "")
            let changes = Library.toggleAlert([Library.alertsKey: text(c["before"]) ?? "{}"], show: title(try #require(c["show"] as? [String: Any])),
                                              season: c["season"] as? Int ?? 0, episode: episode, airDate: c["airDate"] as? String ?? "",
                                              now: c["now"] as? String ?? "")
            #expect(text(parsed(changes[Library.alertsKey] ?? nil)) == text(c["after"]), "\(c["name"] ?? "")")
        }
        for c in try #require(rules["dueAlerts"]) {
            // Les cas ne donnent que les champs de la règle : série et épisode se lisent dans la clé.
            let map = try #require(c["alerts"] as? [String: [String: Any]]).reduce(into: [String: [String: Any]]()) { all, alert in
                let ids = alert.key.split(whereSeparator: { !$0.isNumber }).compactMap { Int($0) }
                all[alert.key] = alert.value.merging(["showId": ids[0], "season": ids[1], "episode": ids[2]]) { $1 }
            }
            let values = [Library.alertsKey: try #require(text(map))]
            let (due, changes) = Library.dueAlerts(values, now: try date(c["now"]), in: .gmt)
            #expect(due.map(\.airDate) == c["due"] as? [String], "\(c["name"] ?? "")")
            let kept = parsed(changes[Library.alertsKey] ?? values[Library.alertsKey]) as? [String: Any]
            #expect(kept?.keys.sorted() == c["kept"] as? [String], "\(c["name"] ?? "")")
        }
        for c in try #require(rules["alertEvents"]) {
            let found = Library.alerts(c["values"] as? [String: String] ?? [:]).map { ["day": $0.airDate, "id": $0.showId, "season": $0.season, "episode": $0.episode] as [String: Any] }
            #expect(text(found) == text(c["events"]), "\(c["name"] ?? "")")
        }
        for c in try #require(rules["followedShows"]) {
            #expect(Library.followedShows(c["values"] as? [String: String] ?? [:]) == c["ids"] as? [Int], "\(c["name"] ?? "")")
        }
    }
}

/// Listes des membres : `tests/fixtures/listes-partagees.json`. Bilan : `annee-demandes.json`.
struct SharedMembersTests {
    private func list(_ raw: Any?) throws -> SharedList {
        try JSONDecoder().decode(SharedList.self, from: JSONSerialization.data(withJSONObject: try #require(raw)))
    }

    @Test func lists() throws {
        let rules = try cases("listes-partagees.json")
        for c in try #require(rules["code"]) {
            #expect(SharedList.code(in: c["text"] as? String ?? "") == c["code"] as? String, "\(c["name"] ?? "")")
        }
        for c in try #require(rules["read"]) {
            let found = try list(c["list"])
            // Les sagas ont leur propre rangée sur Apple TV.
            let titles = found.titles.map(\.key) + found.sagas.map { "collection:\($0.id)" }
            #expect(found.items.count == c["items"] as? Int && titles == c["titles"] as? [String] && found.likes == c["likes"] as? Int, "\(c["name"] ?? "")")
            if let texts = c["texts"] as? [String] { #expect([found.name, found.author, found.items.first?.title] == texts, "\(c["name"] ?? "")") }
        }
        for c in try #require(rules["images"]) {
            let found = try list(["shareCode": "abcd", "avatar": c["avatar"] ?? NSNull(), "items": [["id": 1, "type": "movie", "poster_path": c["poster"] ?? NSNull()]]])
            #expect(found.avatar == c["keptAvatar"] as? String && found.items.first?.posterPath == c["keptPoster"] as? String, "\(c["name"] ?? "")")
        }
        for c in try #require(rules["copy"]) {
            #expect((Library.createList([:], name: c["list"] as? String ?? "") != nil) == c["copied"] as? Bool, "\(c["name"] ?? "")")
        }
        let known = [SharedList(code: "codea", name: "Soirée", author: "Camille", avatar: nil, items: []),
                     SharedList(code: "codeb", name: "Week-end", author: "Noé", avatar: nil, items: [.init(id: 1, type: "movie", title: "Matrix")])]
        for c in try #require(rules["search"]) {
            #expect(SharedList.search(known, c["query"] as? String ?? "").map(\.code) == c["codes"] as? [String], "\(c["name"] ?? "")")
        }
        for c in try #require(rules["order"]) {
            #expect(SharedList.catalog(try #require(c["lists"] as? [Any]).map(list)).map(\.code) == c["codes"] as? [String], "\(c["name"] ?? "")")
        }
    }

    @Test func brokenCharacterKeepsTheRest() throws {
        let raw = Data(#"{"shareCode":"abcd","listName":"a\ud800b \ud83d\ude00 \\ud800"}"#.utf8)
        #expect(try JSONDecoder().decode(SharedList.self, from: SharedList.repaired(raw)).name == "a\u{FFFD}b 😀 \\ud800")
    }

    @Test func topPercent() throws {
        for c in try #require(try cases("annee-demandes.json")["topPercent"]) {
            let stats = YearReview.Stats(totalMinutes: 0, uniqueTitles: 0, percentile: c["percentile"] as? Int)
            #expect(stats.topPercent == c["top"] as? Int, "\(c["name"] ?? "")")
        }
    }
}

/// Étagères et listes perso : `tests/fixtures/listes.json`.
struct SharedListsTests {
    private let rules: [String: [[String: Any]]]

    init() throws { rules = try cases("listes.json") }

    /// Entrée au format des cas : identifiant, type, titre, affiche.
    private func shown(_ id: Int, _ type: String, _ title: String, _ poster: String?) -> [String: Any] {
        ["id": id, "type": type, "title": title, "poster": (poster?.isEmpty == false ? poster : nil) as Any? ?? NSNull()]
    }

    private func item(_ raw: [String: Any]) -> CustomList.Item {
        CustomList.Item(id: raw["id"] as? Int ?? 0, type: raw["type"] as? String ?? "", title: raw["title"] as? String ?? "", posterPath: raw["poster"] as? String)
    }

    @Test func shelves() throws {
        for c in try #require(rules["entries"]) {
            let shelf = try #require(Shelf(rawValue: c["shelf"] as? String ?? ""))
            let values = try #require(c["values"] as? [String: Any]).compactMapValues(text)
            let titles = [MediaType.movie, .tv].flatMap { type in
                Library.entries(values, shelf, type).map { ($0.addedAt, shown($0.id, type.path, $0.title, $0.poster_path)) }
            }.sorted { $0.0 > $1.0 }.map(\.1)
            // Les sagas ont leur propre rangée sur Apple TV.
            let wanted = try #require(c["expected"] as? [[String: Any]]).filter { $0["type"] as? String != "collection" }
            #expect(text(titles) == text(wanted), "\(c["name"] ?? "")")
        }
        for c in try #require(rules["toggle"]) {
            let shelf = try #require(Shelf(rawValue: c["shelf"] as? String ?? "")), key = try #require(c["key"] as? String)
            let before = text(c["before"]).map { [key: $0] } ?? [:]
            let changes = Library.toggle(before, shelf, title(try #require(c["item"] as? [String: Any])), now: c["now"] as? String ?? "")
            let after = (parsed(changes[key] ?? nil) as? [[String: Any]] ?? []).map { $0.filter { !($0.value is NSNull) } }
            let wanted = try #require(c["expected"] as? [[String: Any]]).map { $0.filter { !($0.value is NSNull) } }
            #expect(text(after) == text(wanted), "\(c["name"] ?? "")")
        }
    }

    @Test func customLists() throws {
        func after(_ c: [String: Any], _ change: ([String: String], String) throws -> [String: String?]) throws {
            let before = [Library.customListsKey: try #require(text(c["before"]))]
            let raw = try change(before, c["list"] as? String ?? "")[Library.customListsKey] ?? before[Library.customListsKey]
            #expect(text(parsed(raw ?? nil)) == text(c["expected"]), "\(c["name"] ?? "")")
        }
        for c in try #require(rules["lists"]) {
            let found = Library.customLists([Library.customListsKey: try #require(text(c["before"]))]).map { list in
                ["id": list.id, "name": list.name, "items": list.items.map { shown($0.id, $0.type, $0.title, $0.posterPath) }] as [String: Any]
            }
            #expect(text(found) == text(c["expected"]), "\(c["name"] ?? "")")
        }
        for c in try #require(rules["toggleInList"]) {
            try after(c) { Library.toggleListItem($0, list: $1, item(try #require(c["item"] as? [String: Any])), now: c["now"] as? String ?? "") }
        }
        for c in try #require(rules["createList"]) {
            try after(c) { values, _ in
                Library.createList(values, name: c["input"] as? String ?? "", items: (c["items"] as? [[String: Any]] ?? [c["item"] as? [String: Any]].compactMap { $0 }).map(item), date: try date(c["now"])) ?? [:]
            }
        }
        for c in try #require(rules["renameList"]) { try after(c) { Library.renameList($0, $1, name: c["input"] as? String ?? "") } }
        for c in try #require(rules["deleteList"]) { try after(c) { Library.deleteList($0, $1) } }
    }
}

/// TV en direct : `tests/fixtures/tv-direct.json`.
struct SharedLiveTests {
    private let rules: [String: [[String: Any]]]

    init() throws { rules = try cases("tv-direct.json") }

    private func answer(_ c: [String: Any]) throws -> Data { try JSONSerialization.data(withJSONObject: try #require(c["answer"])) }

    private func channel(_ raw: Any?) throws -> LiveChannel {
        let raw = try #require(raw as? [String: Any])
        return LiveChannel(id: raw["id"] as? String ?? "", name: raw["name"] as? String ?? "", logo: raw["logo"] as? String,
                           variants: (raw["servers"] as? [String] ?? []).map { .init(id: $0, label: "", rank: 0, backup: false, limited: false) },
                           catalog: raw["catalog"] as? String)
    }

    @Test func lists() throws {
        for c in try #require(rules["catalogs"]) {
            #expect(LiveTv.catalogs(try answer(c), vip: c["vip"] as? Bool ?? false).map(\.id) == c["expected"] as? [String], "\(c["name"] ?? "")")
        }
        for c in try #require(rules["channels"]) {
            let found = LiveTv.channels(try answer(c), catalog: LiveCatalog(id: c["catalog"] as? String ?? "", name: ""))
            let wanted = try #require(c["expected"] as? [[String: Any]])
            #expect(found.map(\.id) == wanted.map { $0["id"] as? String }, "\(c["name"] ?? "")")
            for (one, raw) in zip(found, wanted) {
                #expect(one.name == raw["name"] as? String && one.logo == raw["logo"] as? String && one.genre == raw["genre"] as? String, "\(one.id)")
                #expect(one.playable == raw["playable"] as? Bool, "\(one.id)")
                // Une rencontre n'a pas de serveurs à choisir.
                if one.event == nil {
                    let server = String(localized: "Serveur \("")", bundle: L10n.bundle)
                    let servers = (raw["servers"] as? [[String: String]])?.map { ["id": $0["id"] ?? "", "label": ($0["label"] ?? "").replacingOccurrences(of: "#", with: server), "name": $0["name"] ?? ""] }
                    #expect(text(one.variants.map { ["id": $0.id, "label": $0.label, "name": $0.original] }) == text(servers), "\(one.id)")
                }
                let event = raw["event"] as? [String: Any]
                #expect((one.event == nil) == (event == nil) && one.event?.live == event?["live"] as? Bool, "\(one.id)")
                #expect(one.event?.score == event?["score"] as? String, "\(one.id)")
                #expect(one.event?.start.map { $0.timeIntervalSince1970 * 1000 } == event?["start"] as? Double, "\(one.id)")
            }
        }
    }

    @Test func streams() throws {
        for c in try #require(rules["streams"]) {
            let found = LiveTv.streams(try answer(c)).map { ["title": $0.title, "url": $0.url, "headers": $0.headers] as [String: Any] }
            #expect(text(found) == text(c["expected"]), "\(c["name"] ?? "")")
        }
    }

    @Test func search() throws {
        for c in try #require(rules["search"]) {
            let servers = (c["servers"] as? [String] ?? []).map { LiveChannel.Variant(id: $0, label: "", rank: 0, backup: false, limited: false, original: $0) }
            let channels = try #require(c["names"] as? [String]).map { LiveChannel(id: $0, name: $0, variants: servers) }
            #expect(LiveTv.search(channels, c["query"] as? String ?? "").map(\.name) == c["expected"] as? [String], "\(c["name"] ?? "")")
        }
        for c in try #require(rules["genres"]) {
            let channels = try #require(c["genres"] as? [Any]).map { LiveChannel(id: "x", name: "x", genre: $0 as? String) }
            #expect(LiveTv.genres(channels) == c["expected"] as? [String], "\(c["name"] ?? "")")
        }
    }

    @Test func favorites() throws {
        for c in try #require(rules["toggleFavorite"]) {
            let before = [Library.liveFavoritesKey: try #require(text(c["before"]))]
            let after = Library.toggleLiveFavorite(before, try channel(c["channel"]), now: c["now"] as? String ?? "")
            #expect(text(parsed(after[Library.liveFavoritesKey] ?? nil)) == text(c["expected"]), "\(c["name"] ?? "")")
        }
        for c in try #require(rules["favorites"]) {
            let found = Library.liveFavorites([Library.liveFavoritesKey: try #require(text(c["saved"]))],
                                              in: try #require(c["channels"] as? [Any]).map { try channel($0) })
            #expect(text(found.map { ["id": $0.id, "servers": $0.variants.map(\.id)] as [String: Any] }) == text(c["expected"]), "\(c["name"] ?? "")")
        }
    }

    @Test func serversFollowTheirNumber() {
        let found = LiveTv.group(["A (10)", "A (9)", "A .b", "A"].map { LiveChannel(id: $0, name: $0) })
        #expect(found.first?.variants.map(\.id) == ["A", "A (9)", "A (10)", "A .b"])
    }
}
