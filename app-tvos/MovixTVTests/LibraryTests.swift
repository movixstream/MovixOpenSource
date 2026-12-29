import Foundation
import Testing
@testable import MovixTV

struct LibraryTests {
    private func progress(_ position: Double, _ duration: Double, _ timestamp: String) -> String {
        #"{"position":\#(position),"duration":\#(duration),"timestamp":"\#(timestamp)"}"#
    }

    @Test func keysMatchTheSite() {
        #expect(Library.movieProgressKey(27205) == "progress_27205")
        #expect(Library.episodeProgressKey(1399, season: 2, episode: 3) == "progress_tv_1399_s2_e3")
        #expect(Library.watchlistKey(.tv) == "watchlist_tv")
        #expect(Library.watchedEpisodesKey(1399) == "watched_episodes_tv_1399")
    }

    @Test func progressIsNotWrittenNearTheEdges() {
        #expect(Library.encodeProgress(position: 10, duration: 3600) == nil)
        #expect(Library.encodeProgress(position: 3590, duration: 3600) == nil)
        #expect(Library.encodeProgress(position: 600, duration: 3600, now: "2026-12-27T10:00:00.000Z")
                == #"{"duration":3600,"position":600,"timestamp":"2026-12-27T10:00:00.000Z"}"#)
    }

    @Test func stoppingPast95PercentMarksAsFinished() throws {
        let raw = try #require(Library.progressOnStop(position: 3500, duration: 3600, now: "t"))
        let p = try JSONDecoder().decode(Progress.self, from: Data(raw.utf8))
        #expect(p.position == 3600)
        #expect(Library.isFinished(p))
    }

    @Test func watchlistToggleUsesSiteFormatNewestFirst() throws {
        let a = MediaItem(id: 1, type: .movie, title: "A", posterPath: "/a.jpg", backdropPath: nil, overview: "", rating: nil, year: nil)
        let b = MediaItem(id: 2, type: .movie, title: "B", posterPath: nil, backdropPath: nil, overview: "", rating: nil, year: nil)
        var values: [String: String] = [:]
        values["watchlist_movie"] = Library.toggleWatchlist(values, a, now: "2026-01-01T00:00:00.000Z")
        values["watchlist_movie"] = Library.toggleWatchlist(values, b, now: "2026-01-02T00:00:00.000Z")
        #expect(Library.watchlist(values, .movie).map(\.id) == [2, 1])
        let json = try #require(values["watchlist_movie"])
        #expect(json.contains(#""poster_path":"/a.jpg""#))
        #expect(json.contains(#""type":"movie""#))
        values["watchlist_movie"] = Library.toggleWatchlist(values, a)
        #expect(Library.watchlist(values, .movie).map(\.id) == [2])
    }

    @Test func serverContinueRowKeepsWhatTheTvDidSince() {
        func entry(_ key: String, _ id: Int, _ type: MediaType, _ season: Int? = nil, _ episode: Int? = nil) -> ContinueEntry {
            ContinueEntry(key: key, id: id, type: type, season: season, episode: episode,
                          progress: Progress(position: 100, duration: 1000, timestamp: "2026-12-10T00:00:00.000Z"), meta: nil)
        }
        let server = [entry("progress_1", 1, .movie), entry("progress_2", 2, .movie), entry("progress_tv_3_s1_e1", 3, .tv, 1, 1)]
        let old = "2026-12-01T00:00:00.000Z", new = "2026-12-12T00:00:00.000Z"
        let values = [
            "progress_9": #"{"position":50,"duration":1000,"timestamp":"\#(old)"}"#, // retiré du site
            "progress_2": #"{"position":1000,"duration":1000,"timestamp":"\#(new)"}"#, // fini sur la télé
            "progress_tv_3_s1_e1": #"{"position":1000,"duration":1000,"timestamp":"\#(new)"}"#,
            "progress_tv_3_s1_e2": #"{"position":40,"duration":1000,"timestamp":"\#(old)"}"#,
            "progress_4": #"{"position":60,"duration":1000,"timestamp":"\#(new)"}"#, // commencé sur la télé
        ]
        let row = Library.continueWatching(values, server: server, readAt: "2026-12-11T00:00:00.000Z")
        #expect(row.map(\.key) == ["progress_4", "progress_1", "progress_tv_3_s1_e2"])
    }

    @Test func incompleteWatchlistEntryDoesNotEmptyTheList() {
        // Entrées sans titre ni date, ou avec des champs que la télé ignore.
        let values = ["watchlist_movie": #"[{"id":1,"type":"movie"},{"id":"2","note":"x"}]"#]
        #expect(Library.watchlist(values, .movie).map(\.id) == [1, 2])
        let c = MediaItem(id: 3, type: .movie, title: "C", posterPath: nil, backdropPath: nil, overview: "", rating: nil, year: nil)
        #expect(Library.toggleWatchlist(values, c, now: "t")
                == #"[{"addedAt":"t","id":3,"title":"C","type":"movie"},{"id":1,"type":"movie"},{"id":"2","note":"x"}]"#)
    }

    @Test func unknownWatchedValuesAreKept() {
        let values = ["watched_episodes_tv_9": #"{"S1E1":{"at":"2026-12-01"},"S1E2":false}"#]
        #expect(Library.watchedEpisodes(values, 9) == ["S1E1"])
        #expect(Library.markWatched(values, tvId: 9, season: 1, episode: 3) == #"{"S1E1":{"at":"2026-12-01"},"S1E2":false,"S1E3":true}"#)
    }

    @Test func continueWatchingOneEntryPerShowMostRecentFirst() {
        let values = [
            "progress_10": progress(600, 6000, "2026-12-20T10:00:00Z"),
            "progress_11": progress(5900, 6000, "2026-12-26T10:00:00Z"), // fini : absent
            "progress_tv_20_s1_e1": progress(2000, 2400, "2026-12-21T10:00:00Z"),
            "progress_tv_20_s1_e2": progress(300, 2400, "2026-12-22T10:00:00Z"),
            "progress_tv_30_s2_e5": progress(2390, 2400, "2026-12-23T10:00:00Z"), // fini : épisode suivant
        ]
        let entries = Library.continueWatching(values)
        #expect(entries.map(\.key) == ["progress_tv_30_s2_e6", "progress_tv_20_s1_e2", "progress_10"])
        #expect(entries.first?.episode == 6)
    }

    @Test func siteContinueListIsMerged() {
        let values = [
            "continueWatching": #"{"movies":[42,{"id":43,"lastAccessed":"2026-12-25T00:00:00Z"}],"tv":[{"id":50,"currentEpisode":{"season":3,"episode":4},"lastAccessed":"2026-12-24T00:00:00Z"}]}"#,
        ]
        let entries = Library.continueWatching(values)
        #expect(entries.map(\.key) == ["progress_43", "progress_tv_50_s3_e4", "progress_42"])
    }

    @Test func resumeEpisodeFollowsTheLastOneWatched() {
        var values = [
            "progress_tv_7_s1_e1": progress(2390, 2400, "2026-12-20T10:00:00Z"),
            "progress_tv_7_s1_e2": progress(500, 2400, "2026-12-21T10:00:00Z"),
        ]
        #expect(Library.resumeEpisode(values, tvId: 7).map { [$0.season, $0.episode] } == [1, 2])
        values["progress_tv_7_s1_e2"] = progress(2400, 2400, "2026-12-22T10:00:00Z")
        #expect(Library.resumeEpisode(values, tvId: 7).map { [$0.season, $0.episode] } == [1, 3])
        #expect(Library.resumeEpisode(values, tvId: 8) == nil)
    }

    @Test func watchedEpisodesKeepSiteShape() {
        var values: [String: String] = [:]
        values["watched_episodes_tv_9"] = Library.markWatched(values, tvId: 9, season: 1, episode: 2)
        #expect(values["watched_episodes_tv_9"] == #"{"S1E2":true}"#)
        #expect(Library.watchedEpisodes(values, 9) == ["S1E2"])
    }
}

struct LocalStoreTests {
    @Test func valuesSurviveAReload() throws {
        let url = FileManager.default.temporaryDirectory.appendingPathComponent("store-\(UUID().uuidString).json")
        defer { try? FileManager.default.removeItem(at: url) }
        let store = LocalStore(fileURL: url)
        store.set("watchlist_movie", "[]")
        store.setAll(["progress_1": "{}", "progress_2": nil])
        store.flush()
        let reloaded = LocalStore(fileURL: url)
        #expect(reloaded.values == ["watchlist_movie": "[]", "progress_1": "{}"])
    }

    @Test func corruptFileStartsEmpty() throws {
        let url = FileManager.default.temporaryDirectory.appendingPathComponent("store-\(UUID().uuidString).json")
        defer { try? FileManager.default.removeItem(at: url) }
        try Data("pas du json".utf8).write(to: url)
        #expect(LocalStore(fileURL: url).values.isEmpty)
    }
}
