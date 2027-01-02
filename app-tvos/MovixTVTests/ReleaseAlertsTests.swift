import Foundation
import Testing
@testable import MovixTV

private func fixture(_ file: String) throws -> Any {
    let root = URL(filePath: #filePath).deletingLastPathComponent().deletingLastPathComponent().deletingLastPathComponent()
    return try JSONSerialization.jsonObject(with: Data(contentsOf: root.appending(path: "tests/fixtures/\(file)")))
}

private func name(_ c: [String: Any]) -> String { c["nom"] as? String ?? "" }

/// Alertes de films : `tests/fixtures/alertes-films.json` et `alertes-series.json`, les cas de toutes les plateformes.
struct ReleaseAlertsTests {
    private let rules: [String: [[String: Any]]]

    init() throws {
        let films = try #require(fixture("alertes-films.json") as? [String: [[String: Any]]])
        rules = films.merging(try #require(fixture("alertes-series.json") as? [String: [[String: Any]]])) { $0 + $1 }
    }

    private func days(_ c: [String: Any]) -> [MovieRelease: String] {
        var days: [MovieRelease: String] = [:]
        for release in MovieRelease.allCases { days[release] = c[release.rawValue] as? String }
        return days
    }

    @Test func releasesStillAwaited() throws {
        for c in try #require(rules["choix"]) {
            #expect(ReleaseAlerts.awaited(days(c), today: c["today"] as? String ?? "").map(\.rawValue) == c["releases"] as? [String], "\(name(c))")
        }
    }

    @Test func datesFollowTheServer() throws {
        for c in try #require(rules["dates"]) {
            let alert = try #require(c["alert"] as? [String: Any]), after = try #require(c["after"] as? [String: Any])
            let raw = Library.text(["a": alert])
            let now = try #require(Library.alertMap(ReleaseAlerts.withDates(raw, c["server"] as? [String: Any] ?? [:]) ?? raw)["a"])
            #expect(now["airDate"] as? String == after["airDate"] as? String, "\(name(c))")
            #expect(now["dismissed"] as? Bool == after["dismissed"] as? Bool, "\(name(c))")
            #expect(Library.int(now["season"]) == Library.int((after["season"] == nil ? alert : after)["season"]), "\(name(c))")
            #expect(Library.int(now["episode"]) == Library.int((after["episode"] == nil ? alert : after)["episode"]), "\(name(c))")
            #expect(now["lastNotified"] as? String == after["lastNotified"] as? String, "\(name(c))")
        }
    }

    @Test func reminders() throws {
        for c in try #require(rules["rappels"]) {
            let alerts = try #require(c["alerts"] as? [String: Any])
            func stored(_ test: (String) -> Bool) -> String { Library.text(alerts.filter { test($0.key) }) }
            let values = [ReleaseAlerts.moviesKey: stored { $0.hasPrefix("movie_") }, ReleaseAlerts.showsKey: stored { $0.hasPrefix("show_") },
                          Library.alertsKey: stored { !$0.hasPrefix("movie_") && !$0.hasPrefix("show_") }]
            let now = try #require(ContinueHidden.date(c["now"] as? String ?? ""))
            let (due, changes) = Library.dueAlerts(values, now: now, in: .gmt, fresh: c["fresh"] as? Bool ?? true)
            #expect(due.map(\.id) == c["due"] as? [String], "\(name(c))")
            let kept = ReleaseAlerts.keys.flatMap { key in Library.alertMap(changes[key] ?? values[key]).keys }
            #expect(kept.sorted() == c["kept"] as? [String], "\(name(c))")
        }
    }

    @Test func releaseDaysFromTmdb() throws {
        let json = #"[{"iso_3166_1":"FR","release_dates":[{"type":3,"release_date":"2027-03-05T00:00:00.000Z"}]},{"iso_3166_1":"US","release_dates":[{"type":3,"release_date":"2027-03-01T00:00:00.000Z"},{"type":4,"release_date":"2027-06-01T00:00:00.000Z"}]}]"#
        let countries = try JSONDecoder().decode([TmdbReleaseCountry].self, from: Data(json.utf8))
        #expect(ReleaseAlerts.days(countries, primary: nil) == [.home: "2027-06-01", .cinema: "2027-03-01"])
        #expect(ReleaseAlerts.days([], primary: "2027-10-01") == [.cinema: "2027-10-01"])
        #expect(ReleaseAlerts.days([], primary: "").isEmpty)
    }

    @Test func oneAlertPerShow() {
        let show = MediaItem(id: 7, type: .tv, title: "Série", posterPath: nil, backdropPath: nil, overview: "", rating: nil, year: nil)
        let waiting = ReleaseAlerts.addShow(nil, show: show, next: nil, daysBefore: 1)
        #expect(ReleaseAlerts.hasShow(waiting, 7) && Library.alerts([ReleaseAlerts.showsKey: waiting]).isEmpty)
        let dated = ReleaseAlerts.addShow(waiting, show: show, next: DatedEpisode(season: 2, episode: 1, airDate: "2027-03-01"), daysBefore: 1)
        #expect(Library.alerts([ReleaseAlerts.showsKey: dated]).map { [$0.showId, $0.season, $0.episode] } == [[7, 2, 1]])
        #expect(ReleaseAlerts.removeShow(dated, 7) == "{}" && SyncMerge.isSynced(ReleaseAlerts.showsKey))
    }

    @Test func oneAlertPerMovie() throws {
        let movie = MediaItem(id: 1, type: .movie, title: "Film", posterPath: nil, backdropPath: nil, overview: "", rating: nil, year: nil)
        let first = ReleaseAlerts.add(nil, movie: movie, release: .home, airDate: nil, daysBefore: 7)
        #expect(ReleaseAlerts.has(first, 1) && ReleaseAlerts.movies(first).isEmpty)
        let second = ReleaseAlerts.add(first, movie: movie, release: .cinema, airDate: "2027-03-01", daysBefore: 1)
        #expect(Library.alertMap(second).count == 1 && ReleaseAlerts.movies(second).first?.release == .cinema)
        #expect(ReleaseAlerts.remove(second, 1) == "{}" && SyncMerge.isSynced(ReleaseAlerts.moviesKey))
    }
}

/// Un seul état à la fois : `tests/fixtures/quitte-a-voir.json`.
struct WatchlistStateTests {
    private func text(_ value: Any) throws -> String {
        String(decoding: try JSONSerialization.data(withJSONObject: value, options: .sortedKeys), as: UTF8.self)
    }

    @Test func startedTitlesLeave() throws {
        for c in try #require(fixture("quitte-a-voir.json") as? [[String: Any]]) {
            let values = try #require(c["before"] as? [String: Any]).mapValues(Library.text)
            let after = try #require(c["after"] as? [String: Any])
            let got = try Library.settleWatchlist(values).mapValues { raw in try raw.map { try text(JSONSerialization.jsonObject(with: Data($0.utf8))) } ?? "retirée" }
            #expect(try got == after.mapValues { try $0 is NSNull ? "retirée" : text($0) }, "\(name(c))")
        }
    }

    @Test func aStartedOrWatchedTitleIsNotAdded() {
        let film = MediaItem(id: 1, type: .movie, title: "Film", posterPath: nil, backdropPath: nil, overview: "", rating: nil, year: nil)
        let started = ["progress_1": #"{"position":600,"duration":6000,"timestamp":"2027-01-02T10:00:00.000Z"}"#]
        #expect(Library.canWatchlist([:], film) && !Library.canWatchlist(started, film))
        // Le compte l'emporte : retiré d'« En cours » sur le site, ou commencé ailleurs.
        #expect(Library.canWatchlist(started, film, inProgress: false) && !Library.canWatchlist([:], film, inProgress: true))
        #expect(!Library.canWatchlist(["watched_movie": #"[{"id":1}]"#], film, inProgress: false))
        // Déjà dans la liste : il peut toujours en sortir.
        #expect(Library.canWatchlist(started.merging(["watchlist_movie": #"[{"id":1}]"#]) { $1 }, film))
        #expect(Library.started(started).map(\.id) == [1])
        #expect(Library.started(started.merging(["watched_movie": #"[{"id":1}]"#]) { $1 }).isEmpty)
    }
}
