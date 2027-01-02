import Foundation
import Testing
@testable import MovixTV

struct RecommendationsTests {
    private func title(_ id: Int, poster: Bool = true) -> String {
        #"{"id":\#(id),"title":"T\#(id)","mediaType":"movie","posterPath":\#(poster ? #""/p.jpg""# : "null"),"voteAverage":7,"releaseDate":"2020-01-01"}"#
    }

    @Test func groupsBecomeRowsInTheReceivedOrder() async throws {
        let json = """
        {"success":true,
         "becauseYouWatched":[{"title":"Dune","sourceId":1,"sourceType":"movie","items":[\(title(1)),\(title(2)),\(title(2)),\(title(3))]},
                              {"title":"Trop peu","sourceId":2,"items":[\(title(4)),\(title(5)),\(title(6, poster: false))]}],
         "topGenres":[{"genreId":878,"genreName":"Science-fiction","items":[\(title(1)),\(title(2)),\(title(3))]}],
         "usersAlsoWatched":[{"mauvais":1}]}
        """
        let found = try JSONDecoder().decode(Recommendations.self, from: Data(json.utf8))
        let registry = RowRegistry.bundled
        let specs = registry.rows(for: .home)
        let rows = await Catalog(api: TmdbClient(session: .shared, keyProvider: { "k" })).recommended(specs, registry: registry, from: found)
        #expect(rows["parce-que"]?.map(\.spec.title) == ["Parce que tu as regardé Dune"])
        #expect(rows["parce-que"]?.first?.items.map(\.id) == [1, 2, 3])
        #expect(rows["genre-prefere"]?.first?.spec.english == "Popular in Science-fiction")
        #expect(rows["memes-gouts"] == nil)
        // Sans plateformes ni titres, seules les sagas (qui se chargent seules) et les rangées reçues restent, dans l'ordre.
        #expect(BrowseScreen.arrange(specs, [], personal: rows).map(\.id) == ["parce-que:movie-1", "genre-prefere:878", "sagas"])
    }

    /// Cas communs : `tests/fixtures/recommandations.json`.
    @Test func sharedCases() throws {
        let root = URL(filePath: #filePath).deletingLastPathComponent().deletingLastPathComponent().deletingLastPathComponent()
        let data = try Data(contentsOf: root.appending(path: "tests/fixtures/recommandations.json"))
        let cases = try #require(JSONSerialization.jsonObject(with: data) as? [String: [[String: Any]]])
        let registry = RowRegistry.bundled
        for c in try #require(cases["groups"]) {
            let found = try JSONDecoder().decode(Recommendations.self, from: JSONSerialization.data(withJSONObject: try #require(c["answer"])))
            for (id, kind) in [("parce-que", "because"), ("genre-prefere", "genres")] {
                let rows = found.rows(try #require(registry.all[id]), title: registry.groupTitles[id])
                let wanted = try #require(c[kind] as? [[String: Any]])
                #expect(rows.map(\.id) == wanted.map { "\(id):\($0["key"] ?? "")" })
                #expect(rows.map { $0.items.map(\.key) } == wanted.map { $0["items"] as? [String] ?? [] })
                for (row, group) in zip(rows, wanted) { #expect(row.spec.title.hasSuffix(group["title"] as? String ?? "?")) }
            }
            let also = found.rows(try #require(registry.all["memes-gouts"]), title: nil)
            #expect(also.flatMap { $0.items.map(\.key) } == c["also"] as? [String])
        }
        for c in try #require(cases["enabled"]) {
            #expect(Recommendations.enabled(c["values"] as? [String: String] ?? [:]) == c["enabled"] as? Bool, "\(c["name"] ?? "")")
        }
    }

    @Test func siteSettingsAreReceivedNeverSent() {
        #expect(SyncMerge.isSynced(Recommendations.disabledKey) && SyncMerge.ops(key: Recommendations.disabledKey, value: "true", base: nil).isEmpty)
    }
}
