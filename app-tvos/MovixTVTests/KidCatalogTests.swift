import Foundation
import Testing
@testable import MovixTV

/// Où la télé cherche les titres d'un profil limité, et quand elle s'arrête.
/// Mêmes cas que `KidCatalogTest.kt`, plus quelques cas limites de `fill`.
struct KidCatalogQueryTests {
    let popular = ["sort_by": "popularity.desc", "with_genres": "28"]

    @Test func withoutRestrictionRowIsAskedAsIs() {
        let same = [ListQuery(path: "/discover/movie", params: popular)]
        #expect(KidCatalog.queries(path: "/discover/movie", params: popular, limit: 0) == same)
        // 18+ : la règle ne masque presque rien, la liste générale suffit.
        #expect(KidCatalog.queries(path: "/discover/movie", params: popular, limit: 18) == same)
        #expect(KidCatalog.queries(path: "/movie/popular", params: [:], limit: 0) == [ListQuery(path: "/movie/popular", params: [:])])
    }

    @Test func moviesAskedByFrenchThenAmericanCertification() {
        let q = KidCatalog.queries(path: "/discover/movie", params: popular, limit: 7)
        #expect(q.map { $0.params["certification_country"] } == ["FR", "US"])
        #expect(q.allSatisfy { $0.path == "/discover/movie" })
        // Les paramètres de la rangée restent (genre, tri).
        #expect(q.allSatisfy { $0.params["with_genres"] == "28" && $0.params["sort_by"] == "popularity.desc" })
        #expect(q.map { $0.params["certification.lte"] } == ["TP", "PG"])
        // Plancher : sans lui, TMDB ramène aussi les titres « NR ».
        #expect(q.map { $0.params["certification.gte"] } == ["TP", "G"])
        #expect(KidCatalog.queries(path: "/discover/movie", params: popular, limit: 12).map { $0.params["certification.lte"] } == ["12", "PG"])
        #expect(KidCatalog.queries(path: "/discover/movie", params: popular, limit: 16).map { $0.params["certification.lte"] } == ["16", "PG-13"])
    }

    @Test func seriesAskedByCertification() {
        let q = KidCatalog.queries(path: "/discover/tv", params: popular, limit: 7)
        #expect(q.map { $0.params["certification_country"] } == ["FR", "US"])
        #expect(q.map { $0.params["certification.lte"] } == ["TP", "TV-PG"])
        #expect(q.map { $0.params["certification.gte"] } == ["TP", "TV-Y"])
        #expect(KidCatalog.queries(path: "/discover/tv", params: popular, limit: 12).map { $0.params["certification.lte"] } == ["12", "TV-PG"])
        #expect(KidCatalog.queries(path: "/discover/tv", params: popular, limit: 16).map { $0.params["certification.lte"] } == ["16", "TV-14"])
    }

    /// Un plafond au-dessus de la limite ferait vérifier des pages de titres interdits.
    @Test(arguments: [7, 12, 16])
    func ceilingNeverAboveLimit(limit: Int) {
        for path in ["/discover/movie", "/discover/tv"] {
            for q in KidCatalog.queries(path: path, params: popular, limit: limit) {
                let age = AgeRules.certificationAge(q.params["certification.lte"])
                #expect(age != nil && AgeRules.allows(limit: limit, age: age), "\(path) \(limit)+ : \(q.params)")
            }
        }
    }

    @Test func unusualLimitRoundedToStricterStep() {
        func q(_ limit: Int) -> [ListQuery] { KidCatalog.queries(path: "/discover/tv", params: popular, limit: limit) }
        #expect(q(13) == q(12))
        #expect(q(10) == q(7))
        #expect(q(5) == q(7))
    }

    @Test func fixedListsReplacedByFilterableEquivalent() {
        let pop = KidCatalog.queries(path: "/movie/popular", params: [:], limit: 7)
        #expect(pop.allSatisfy { $0.path == "/discover/movie" && $0.params["sort_by"] == "popularity.desc" })
        #expect(pop.map { $0.params["certification_country"] } == ["FR", "US"])
        let top = KidCatalog.queries(path: "/tv/top_rated", params: [:], limit: 12)
        #expect(top.allSatisfy { $0.path == "/discover/tv" && $0.params["sort_by"] == "vote_average.desc" && $0.params["vote_count.gte"] == "200" })
        #expect(KidCatalog.queries(path: "/movie/top_rated", params: [:], limit: 12)
            .allSatisfy { $0.path == "/discover/movie" && $0.params["sort_by"] == "vote_average.desc" })
        #expect(KidCatalog.queries(path: "/tv/popular", params: [:], limit: 16).allSatisfy { $0.path == "/discover/tv" })
        // Les paramètres de la rangée passent devant ceux de l'équivalent.
        let own = KidCatalog.queries(path: "/movie/popular", params: ["sort_by": "release_date.desc"], limit: 7)
        #expect(own.allSatisfy { $0.params["sort_by"] == "release_date.desc" })
    }

    @Test func trendingCompletedByClassifiedPopularTitles() {
        let movies = KidCatalog.queries(path: "/trending/movie/week", params: [:], limit: 7)
        #expect(movies.first == ListQuery(path: "/trending/movie/week", params: [:]))
        #expect(movies.dropFirst().map(\.path) == ["/discover/movie", "/discover/movie"])
        #expect(movies.dropFirst().map { $0.params["certification_country"] } == ["FR", "US"])
        #expect(movies.dropFirst().allSatisfy { $0.params["sort_by"] == "popularity.desc" && $0.params["certification.lte"] != nil })

        let series = KidCatalog.queries(path: "/trending/tv/day", params: [:], limit: 12)
        #expect(series.map(\.path) == ["/trending/tv/day", "/discover/tv", "/discover/tv"])

        // Films et séries mêlés : une liste classée de chaque.
        let all = KidCatalog.queries(path: "/trending/all/day", params: [:], limit: 16)
        #expect(all.map(\.path) == ["/trending/all/day", "/discover/movie", "/discover/tv"])
        #expect(all.dropFirst().map { $0.params["certification_country"] } == ["FR", "FR"])

        // Sans restriction : les tendances seules.
        #expect(KidCatalog.queries(path: "/trending/all/day", params: [:], limit: 0) == [ListQuery(path: "/trending/all/day", params: [:])])
    }

    @Test func listWithoutEquivalentKeptAsIs() {
        // « En cours de diffusion » : la compléter par des séries populaires la rendrait fausse.
        #expect(KidCatalog.queries(path: "/tv/on_the_air", params: [:], limit: 7) == [ListQuery(path: "/tv/on_the_air", params: [:])])
    }

    @Test(arguments: [7, 12, 16])
    func addedListsCarryTheirType(limit: Int) {
        #expect(KidCatalog.typeOf(path: "/discover/movie") == .movie)
        #expect(KidCatalog.typeOf(path: "/discover/tv") == .tv)
        #expect(KidCatalog.typeOf(path: "/trending/all/day") == nil)
        let added = KidCatalog.queries(path: "/trending/all/day", params: [:], limit: limit).dropFirst()
        #expect(added.map { KidCatalog.typeOf(path: $0.path) } == [.movie, .tv])
    }

    @Test func rowAlreadyFilteringByCertificationLeftIntact() {
        let own = popular.merging(["certification_country": "US", "certification": "R"]) { $1 }
        #expect(KidCatalog.queries(path: "/discover/movie", params: own, limit: 7) == [ListQuery(path: "/discover/movie", params: own)])
    }
}

/// Sources factices : `pages[requête][n° de page - 1]`, et le journal des pages demandées.
private final class FakeLists: @unchecked Sendable {
    let pages: [ListQuery: [[String]]]
    let allowed: (String) -> Bool
    var asked: [String] = []
    var checked: [String] = []

    init(_ pages: [ListQuery: [[String]]], allowed: @escaping (String) -> Bool = { _ in true }) {
        self.pages = pages
        self.allowed = allowed
    }

    func load(_ q: ListQuery, _ page: Int) -> ListPage<String> {
        asked.append("\(q.path):\(page)")
        let all = pages[q] ?? []
        return ListPage(items: page - 1 < all.count ? all[page - 1] : [], hasMore: page < all.count)
    }

    func keep(_ items: [String]) -> [String] {
        checked += items
        return items.filter(allowed)
    }

    func fill(_ queries: [ListQuery], enough: Int = 4, maxLists: Int = 4) async throws -> [String] {
        try await KidCatalog.fill(queries: queries, enough: enough,
                                  load: { self.load($0, $1) }, keep: { self.keep($0) }, key: { $0 }, maxLists: maxLists)
    }
}

private struct Broken: Error {}

struct KidCatalogFillTests {
    let a = ListQuery(path: "/a", params: [:])
    let b = ListQuery(path: "/b", params: [:])

    @Test func onePageOfEachListMixedOneTitleAtATime() async throws {
        let fake = FakeLists([a: [["1", "2", "3", "4", "5"], ["6"]], b: [["9"]]])
        #expect(try await fake.fill([a, b]) == ["1", "9", "2", "3", "4", "5"])
        #expect(fake.asked == ["/a:1", "/b:1"])
    }

    @Test func nextSourceThenNextPageWhileTitlesAreMissing() async throws {
        let fake = FakeLists([a: [["a1"], ["a2"], ["a3"]], b: [["b1"], ["b2"], ["b3"]]])
        #expect(try await fake.fill([a, b]) == ["a1", "b1", "a2", "b2"])
        #expect(fake.asked == ["/a:1", "/b:1", "/a:2", "/b:2"])
    }

    @Test func neverMoreListsThanTheCeiling() async throws {
        let fake = FakeLists([a: (0..<10).map { ["x\($0)"] }])
        #expect(try await fake.fill([a], enough: 50, maxLists: 3).count == 3)
        #expect(fake.asked.count == 3)
    }

    @Test func exhaustedSourceIsNotAskedAgain() async throws {
        let fake = FakeLists([a: [["a1"]], b: [["b1"], ["b2"], ["b3"]]])
        #expect(try await fake.fill([a, b]) == ["a1", "b1", "b2", "b3"])
        #expect(fake.asked == ["/a:1", "/b:1", "/b:2", "/b:3"])
    }

    @Test func allSourcesExhaustedStops() async throws {
        let fake = FakeLists([a: [["a1"]], b: [["b1"]]])
        #expect(try await fake.fill([a, b], enough: 50) == ["a1", "b1"])
        #expect(fake.asked == ["/a:1", "/b:1"])
    }

    @Test func titleGivenByTwoSourcesCheckedAndKeptOnce() async throws {
        let fake = FakeLists([a: [["x", "refusé"]], b: [["x", "refusé", "y"]]]) { $0 != "refusé" }
        #expect(try await fake.fill([a, b]) == ["x", "y"])
        // Ni le titre gardé ni le titre refusé ne sont revérifiés.
        #expect(fake.checked == ["x", "refusé", "y"])
    }

    @Test func givesUpWhenNothingAllowedAfterTwoLists() async throws {
        let fake = FakeLists([a: (0..<10).map { ["x\($0)"] }]) { _ in false }
        #expect(try await fake.fill([a]).isEmpty)
        #expect(fake.asked.count == KidCatalog.giveUpAfter)
    }

    @Test func failureOnFirstListThrowsButNotAfterTitlesFound() async throws {
        await #expect(throws: Broken.self) {
            try await KidCatalog.fill(queries: [a], enough: 4,
                                      load: { (_, _) throws -> ListPage<String> in throw Broken() },
                                      keep: { $0 }, key: { $0 })
        }
        // Des titres déjà trouvés : la rangée s'affiche avec eux plutôt que de disparaître.
        let partial = try await KidCatalog.fill(queries: [a], enough: 4,
                                                load: { (_, page) throws -> ListPage<String> in
                                                    if page == 1 { return ListPage(items: ["a1"], hasMore: true) }
                                                    throw Broken()
                                                },
                                                keep: { $0 }, key: { $0 })
        #expect(partial == ["a1"])
    }

    @Test func cancellationAlwaysThrows() async {
        await #expect(throws: CancellationError.self) {
            try await KidCatalog.fill(queries: [a], enough: 4,
                                      load: { (_, page) throws -> ListPage<String> in
                                          if page == 1 { return ListPage(items: ["a1"], hasMore: true) }
                                          throw CancellationError()
                                      },
                                      keep: { $0 }, key: { $0 })
        }
    }

    @Test func gridPageInterleavesSourcesWithoutDuplicates() {
        #expect(KidCatalog.interleave([["a1", "x", "a3"], ["x", "b2"]]) { $0 } == ["a1", "x", "b2", "a3"])
        #expect(KidCatalog.interleave([["seul"]]) { $0 } == ["seul"])
        #expect(KidCatalog.interleave([[String]]()) { $0 }.isEmpty)
        #expect(KidCatalog.interleave([[], ["b1"]]) { $0 } == ["b1"])
    }
}
