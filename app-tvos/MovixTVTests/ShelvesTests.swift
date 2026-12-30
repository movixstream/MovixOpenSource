import Foundation
import Testing
@testable import MovixTV

/// Favoris, déjà vu et listes perso, aux formats du site.
struct ShelvesTests {
    private func item(_ id: Int, _ type: MediaType = .movie, _ title: String = "A") -> MediaItem {
        MediaItem(id: id, type: type, title: title, posterPath: "/\(id).jpg", backdropPath: nil, overview: "", rating: nil, year: nil)
    }

    private func apply(_ changes: [String: String?], to values: inout [String: String]) {
        for (key, value) in changes { values[key] = value }
    }

    @Test func keysMatchTheSite() {
        #expect(Shelf.favorites.key(.movie) == "favorite_movie")
        #expect(Shelf.favorites.key(.tv) == "favorites_tv")
        #expect(Shelf.watched.key(.tv) == "watched_tv")
        for key in ["favorite_movie", "favorites_tv", "custom_lists", "favorite_collections", "watchlist_collections"] {
            #expect(SyncMerge.isSynced(key))
        }
    }

    @Test func favoritesToggle() {
        var values: [String: String] = [:]
        apply(Library.toggle(values, .favorites, item(5, .tv), now: "t"), to: &values)
        #expect(values["favorites_tv"] == #"[{"addedAt":"t","id":5,"poster_path":"/5.jpg","title":"A","type":"tv"}]"#)
        apply(Library.toggle(values, .favorites, item(5, .tv)), to: &values)
        #expect(values["favorites_tv"] == "[]")
    }

    @Test func unmarkingAShowForgetsItsEpisodes() {
        var values = ["watched_tv": #"[{"id":7},{"id":8}]"#, "watched_episodes_tv_7": #"{"S1E1":true}"#]
        let changes = Library.toggle(values, .watched, item(7, .tv))
        #expect(changes.keys.contains("watched_episodes_tv_7"))
        apply(changes, to: &values)
        #expect(values["watched_episodes_tv_7"] == nil)
        #expect(Library.ids(values["watched_tv"]) == [8])
        #expect(Library.unmark(values, item(9)).isEmpty)
    }

    @Test func episodesAreMarkedOnceAndUnmarkingOneUnmarksTheShow() {
        var values = ["watched_tv": #"[{"id":7}]"#, "watched_episodes_tv_7": #"{"s1e1":true,"S1E9":false}"#]
        apply(Library.markEpisodes(values, tvId: 7, ["S1E1", "S1E2", "S1E9"]), to: &values)
        #expect(Library.watchedEpisodes(values, 7) == ["S1E1", "S1E2", "S1E9"])
        #expect(values["watched_episodes_tv_7"]?.contains(#""S1E1""#) == false)
        #expect(Library.markEpisodes(values, tvId: 7, ["S1E1"]).isEmpty)
        apply(Library.unmarkEpisodes(values, tvId: 7, ["S1E1"]), to: &values)
        #expect(Library.watchedEpisodes(values, 7) == ["S1E2", "S1E9"])
        #expect(Library.ids(values["watched_tv"]).isEmpty)
    }

    @Test func aShowAndItsEpisodesAgree() {
        let aired = [AiredEpisode(season: 1, episode: 1, airedOn: "2026-01-01"), AiredEpisode(season: 1, episode: 2, airedOn: "2026-02-01")]
        // Tout est vu : la série aussi.
        var values = ["watched_episodes_tv_7": #"{"S1E1":true,"S1E2":true}"#]
        apply(Library.settle(values, item(7, .tv), aired: aired, now: "t"), to: &values)
        #expect(Library.ids(values["watched_tv"]) == [7])
        // Il en manque un : rien.
        #expect(Library.settle(["watched_episodes_tv_7": #"{"S1E1":true}"#], item(7, .tv), aired: aired).isEmpty)
        // Série cochée aujourd'hui : ses épisodes sont vus.
        values = ["watched_tv": #"[{"id":7,"addedAt":"2026-03-01T00:00:00.000Z"}]"#]
        apply(Library.settle(values, item(7, .tv), aired: aired), to: &values)
        #expect(Library.watchedEpisodes(values, 7) == ["S1E1", "S1E2"])
        #expect(Library.ids(values["watched_tv"]) == [7])
        // Épisode sorti depuis : la série n'est plus vue en entier.
        values = ["watched_tv": #"[{"id":7,"addedAt":"2026-01-15T00:00:00.000Z"}]"#]
        apply(Library.settle(values, item(7, .tv), aired: aired), to: &values)
        #expect(Library.watchedEpisodes(values, 7) == ["S1E1"])
        #expect(Library.ids(values["watched_tv"]).isEmpty)
    }

    @Test func customListsKeepWhatTheTvDoesNotKnow() throws {
        var values = ["custom_lists": #"[{"id":12,"name":"Noël","color":"red","items":[{"id":1,"type":"collection","title":"Saga"}]},{"name":"abîmée"}]"#]
        #expect(Library.customLists(values).map(\.id) == ["12"])
        apply(Library.toggleListItem(values, list: "12", item(1).listItem, now: "t"), to: &values)
        let list = try #require(Library.customLists(values).first)
        #expect(list.items.map(\.type) == ["movie", "collection"])
        #expect(values["custom_lists"]!.contains(#""color":"red""#) && values["custom_lists"]!.contains("abîmée"))
        apply(Library.toggleListItem(values, list: "12", item(1).listItem), to: &values)
        #expect(Library.customLists(values).first?.items.map(\.type) == ["collection"])
    }

    @Test func customListsAreCreatedRenamedAndDeleted() throws {
        var values: [String: String] = [:]
        #expect(Library.createList(values, name: "  ") == nil)
        apply(try #require(Library.createList(values, name: " À voir ", items: [item(3).listItem], date: Date(timeIntervalSince1970: 5))), to: &values)
        #expect(Library.customLists(values).map(\.name) == ["À voir"])
        #expect(Library.customLists(values).first?.id == "5000")
        apply(Library.renameList(values, "5000", name: "Vite"), to: &values)
        #expect(Library.customLists(values).first?.name == "Vite")
        apply(Library.deleteList(values, "5000"), to: &values)
        #expect(Library.customLists(values).isEmpty)
    }

    /// Même liste changée sur la télé et sur le site : les titres sont réunis.
    @Test func customListsMergeTheirItems() {
        let list = { (name: String, ids: [Int]) in
            #"[{"id":"1","name":"\#(name)","items":[\#(ids.map { #"{"id":\#($0),"type":"movie"}"# }.joined(separator: ","))]}]"#
        }
        let merged = SyncMerge.union(list("A", [1, 2]), list("B", [1, 3, 4]), base: list("A", [1, 4]))
        let result = Library.customLists(["custom_lists": merged]).first
        #expect(result?.name == "B")
        #expect(Set(result?.items.map(\.id) ?? []) == [1, 2, 3])
    }
}
