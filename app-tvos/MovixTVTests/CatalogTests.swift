import Foundation
import Testing
@testable import MovixTV

private func item(_ id: Int, type: MediaType = .movie, poster: Bool = true) -> MediaItem {
    MediaItem(id: id, type: type, title: "T\(id)", posterPath: poster ? "/p\(id).jpg" : nil,
              backdropPath: nil, overview: "", rating: nil, year: nil)
}

private func spec(_ id: String, limit: Int? = nil, dedupe: Bool = true) -> RowSpec {
    RowSpec(id: id, title: id, path: "/movie/popular", type: .movie, limit: limit, dedupe: dedupe)
}

struct RowRegistryTests {
    @Test func bundledRegistryResolvesEveryPage() {
        let registry = RowRegistry.bundled
        for page in BrowsePage.allCases {
            let ids = registry.pages[page.rawValue] ?? []
            #expect(!ids.isEmpty)
            #expect(ids.allSatisfy { registry.all[$0] != nil }, "rangée inconnue dans \(page)")
        }
        #expect(registry.homeExtras.count == registry.homeExtraIds.count)
        #expect(registry.all["animes-vf"]?.source == .animeCatalogue && registry.all["sagas"]?.source == .sagas)
        #expect(registry.sagas.count >= Catalog.homeSagas)
        #expect(registry.rows(for: .movies).first?.id == "films-selection")
    }

    @Test func slidingDatesAreResolvedAtLoadTime() throws {
        let spec = try #require(RowRegistry.bundled.all["films-recents"])
        let now = try #require(ISO8601DateFormatter().date(from: "2026-12-27T10:00:00Z"))
        let params = spec.resolvedParams(now: now)
        #expect(params["primary_release_date.lte"] == "2026-12-27")
        #expect(params["primary_release_date.gte"] == "2026-08-29") // 120 jours plus tôt
        #expect(params["sort_by"] == "popularity.desc")
    }

    @Test func rankingRowKeepsItsShape() throws {
        let top = try #require(RowRegistry.bundled.all["films-top10"])
        #expect(top.layout == .rank)
        #expect(top.limit == 10)
        #expect(top.dedupe == false)
    }
}

struct AssembleTests {
    @Test func duplicatesAreRemovedButRowsKeepEightTitles() {
        let first = (1...10).map { item($0) }
        // 4 titres nouveaux seulement : la rangée réintègre 4 doublons pour en garder 8.
        let second = (7...10).map { item($0) } + (11...14).map { item($0) }
        let rows = Catalog.assemble([spec("a"), spec("b")], ["a": .success(first), "b": .success(second)])
        #expect(rows.map(\.id) == ["a", "b"])
        #expect(rows[1].items.map(\.id) == [7, 8, 9, 10, 11, 12, 13, 14])
    }

    @Test func freshTitlesWinWhenThereAreEnough() {
        let first = (1...10).map { item($0) }
        let second = (1...3).map { item($0) } + (20...29).map { item($0) }
        let rows = Catalog.assemble([spec("a"), spec("b")], ["a": .success(first), "b": .success(second)])
        #expect(rows[1].items.map(\.id) == Array(20...29))
    }

    @Test func rankingRowKeepsItsRanksAndLimit() {
        let first = (1...10).map { item($0) }
        let top = (1...15).map { item($0) }
        let rows = Catalog.assemble([spec("a"), spec("top", limit: 10, dedupe: false)], ["a": .success(first), "top": .success(top)])
        #expect(rows[1].items.map(\.id) == Array(1...10))
    }

    @Test func failedOrShortRowsDisappearAndPostersAreRequired() {
        let noPoster = (1...10).map { item($0, poster: false) }
        let rows = Catalog.assemble(
            [spec("err"), spec("short"), spec("noposter"), spec("ok")],
            ["err": .failure(URLError(.timedOut)), "short": .success((1...5).map { item($0) }),
             "noposter": .success(noPoster), "ok": .success((40...49).map { item($0) })]
        )
        #expect(rows.map(\.id) == ["ok"])
    }

    @Test func movieAndShowWithSameIdAreDistinct() {
        let mixed = (1...4).map { item($0) } + (1...4).map { item($0, type: .tv) }
        let rows = Catalog.assemble([spec("a")], ["a": .success(mixed)])
        #expect(rows.first?.items.count == 8)
    }
}

struct SearchRankingTests {
    private func raw(_ id: Int, _ title: String, votes: Int, poster: Bool = true) -> TmdbItem {
        TmdbItem(id: id, title: title, mediaType: "movie", posterPath: poster ? "/\(id).jpg" : nil, voteCount: votes)
    }

    @Test func exactKnownTitleComesFirstThenKnownThenRest() {
        let found = [
            raw(1, "Inter-medium", votes: 0),
            raw(2, "Interstellar", votes: 30_000),
            raw(3, "Inter", votes: 120),
            raw(4, "Sans affiche", votes: 999, poster: false),
        ]
        let ranked = Catalog.rankSearch(query: "inter", found: found)
        #expect(ranked.map(\.id) == [3, 2, 1])
    }

    @Test func foldIgnoresAccentsCaseAndPunctuation() {
        #expect(Catalog.fold("Spider-Man") == Catalog.fold("spider man"))
        #expect(Catalog.fold("L'Été") == Catalog.fold("l ete"))
    }
}

struct TmdbClientTests {
    private func client(key: String? = "abc", language: String = "fr-FR") -> TmdbClient {
        TmdbClient(session: .shared, keyProvider: { key }, languageProvider: { language })
    }

    @Test func urlCarriesKeyLanguageAndParams() throws {
        let url = try client(language: "en-US").requestURL("/discover/movie", ["with_genres": "28|12", "vote_count.gte": "3"])
        let items = URLComponents(url: url, resolvingAgainstBaseURL: false)?.queryItems ?? []
        let query = Dictionary(uniqueKeysWithValues: items.map { ($0.name, $0.value ?? "") })
        #expect(url.host() == "api.themoviedb.org")
        #expect(url.path() == "/3/discover/movie")
        #expect(query["api_key"] == "abc")
        #expect(query["language"] == "en-US")
        #expect(query["with_genres"] == "28|12")
    }

    @Test func plusSignIsEncoded() throws {
        let url = try client().requestURL("/search/multi", ["query": "a+b"])
        #expect(url.absoluteString.contains("query=a%2Bb"))
    }

    @Test func missingKeyIsReported() {
        #expect(throws: TmdbError.missingKey) { try client(key: "  ").requestURL("/movie/popular", [:]) }
    }
}

struct DetailsDecodingTests {
    private let json = """
    {"id": 94997, "name": "House of the Dragon", "overview": "Près de 200 ans…", "vote_average": 8.4,
     "first_air_date": "2022-08-21", "episode_run_time": [60], "backdrop_path": "/b.jpg", "poster_path": "/p.jpg",
     "genres": [{"id": 10765, "name": "Fantastique"}, {"id": 18, "name": "Drame"}],
     "networks": [{"id": 49, "name": "HBO"}],
     "seasons": [{"season_number": 0, "episode_count": 5}, {"season_number": 2, "episode_count": 8}, {"season_number": 1, "episode_count": 10}],
     "content_ratings": {"results": [{"iso_3166_1": "US", "rating": "TV-MA"}, {"iso_3166_1": "FR", "rating": "16"}]},
     "videos": {"results": [{"key": "clip", "site": "YouTube", "type": "Clip"}, {"key": "trailer", "site": "YouTube", "type": "Trailer"}]},
     "recommendations": {"results": [{"id": 1399, "name": "Game of Thrones", "poster_path": "/got.jpg"}, {"id": 94997, "name": "Soi-même", "poster_path": "/p.jpg"}, {"id": 7, "name": "Sans affiche"}]},
     "created_by": [{"id": 1, "name": "A"}, {"id": 4, "name": "C"}],
     "credits": {"cast": [{"id": 2, "name": "B", "order": 1}, {"id": 1, "name": "A", "order": 0}, {"id": 3, "name": ""}]}}
    """

    @Test func detailsFollowAndroidRules() throws {
        let raw = try JSONDecoder().decode(TmdbDetails.self, from: Data(json.utf8))
        let details = raw.toDetails(type: .tv)
        #expect(details.item.title == "House of the Dragon")
        #expect(details.item.year == "2022")
        #expect(details.seasonNumbers == [1, 2]) // saison 0 masquée, triées
        #expect(details.certification == "16")
        #expect(details.studio == "HBO")
        #expect(details.runtime == 60)
        #expect(details.trailerKey == "trailer")
        #expect(details.similar.map(\.id) == [1399])
        #expect(details.cast.map(\.name) == ["A", "C", "B"]) // créateurs d'abord, une fois chacun
        #expect(details.makers == ["A", "C"])
    }

    /// Mêmes valeurs que `calculateLikeDislikeRating` du site.
    @Test func movixRatingFollowsTheSite() {
        #expect(MovixVotes(likes: 49, dislikes: 49).rating == nil)
        #expect(MovixVotes(likes: 50, dislikes: 0).rating == 10)
        #expect(MovixVotes(likes: 103, dislikes: 3).rating == 9.7)
        #expect(MovixVotes(likes: 0, dislikes: 50).rating == 0)
    }

    /// Cas communs : `tests/fixtures/saisons.json`.
    @Test func seasonsShownAndCounted() throws {
        let root = URL(filePath: #filePath).deletingLastPathComponent().deletingLastPathComponent().deletingLastPathComponent()
        let cases = try #require(JSONSerialization.jsonObject(with: Data(contentsOf: root.appending(path: "tests/fixtures/saisons.json"))) as? [[String: Any]])
        #expect(!cases.isEmpty)
        for c in cases {
            var show = try #require(c["show"] as? [String: Any])
            show.merge(["id": 95396, "name": "Severance", "seasons": try #require(c["seasons"])]) { $1 }
            let today = try #require(c["today"] as? String)
            let details = try JSONDecoder().decode(TmdbDetails.self, from: JSONSerialization.data(withJSONObject: show)).toDetails(type: .tv, today: today)
            #expect(details.seasonNumbers == c["tabs"] as? [Int], "\(c["name"] ?? "")")
            #expect(details.startedSeasons.sorted() == c["counted"] as? [Int], "\(c["name"] ?? "")")
        }
    }

    /// Cas communs : `tests/fixtures/episodes-sortis.json`.
    @Test func airedEpisodesAreCounted() throws {
        let root = URL(filePath: #filePath).deletingLastPathComponent().deletingLastPathComponent().deletingLastPathComponent()
        let cases = try #require(JSONSerialization.jsonObject(with: Data(contentsOf: root.appending(path: "tests/fixtures/episodes-sortis.json"))) as? [[String: Any]])
        #expect(!cases.isEmpty)
        for c in cases {
            var show = try #require(c["show"] as? [String: Any])
            show.merge(["id": 37854, "name": "One Piece", "seasons": try #require(c["seasons"])]) { $1 }
            let today = try #require(c["today"] as? String)
            let details = try JSONDecoder().decode(TmdbDetails.self, from: JSONSerialization.data(withJSONObject: show)).toDetails(type: .tv, today: today)
            #expect(details.airedCount == c["aired"] as? Int, "\(c["name"] ?? "")")
        }
    }

    /// Cas communs : `tests/fixtures/episodes-a-venir.json`.
    @Test func datesOfEpisodesNotOutYet() throws {
        struct Case: Decodable { var name: String; var today: String; var airDate: String?; var fr: String?; var en: String? }
        let root = URL(filePath: #filePath).deletingLastPathComponent().deletingLastPathComponent().deletingLastPathComponent()
        let cases = try JSONDecoder().decode([Case].self, from: Data(contentsOf: root.appending(path: "tests/fixtures/episodes-a-venir.json")))
        #expect(!cases.isEmpty)
        for c in cases {
            #expect(ReleaseCalendar.shortDate(c.airDate, after: c.today, locale: Locale(identifier: "fr")) == c.fr, "\(c.name)")
            #expect(ReleaseCalendar.shortDate(c.airDate, after: c.today, locale: Locale(identifier: "en")) == c.en, "\(c.name)")
        }
    }

    @Test func unreadableListEntryDoesNotDropThePage() throws {
        let page = try JSONDecoder().decode(TmdbPage.self, from: Data(#"{"results": [{"id": 1, "title": "A"}, {"title": "sans id"}], "total_pages": 3}"#.utf8))
        #expect(page.results.map(\.id) == [1])
        #expect(page.totalPages == 3)
    }

    @Test func peopleAreNotTitles() {
        let person = TmdbItem(id: 5, name: "Actrice", mediaType: "person")
        #expect(person.toMediaItem(fallback: .movie) == nil)
    }
}

/// Faux TMDB : répond selon le chemin demandé.
nonisolated final class StubTmdb: URLProtocol, @unchecked Sendable {
    nonisolated(unsafe) static var handler: (@Sendable (URL) -> (Int, String))?

    override class func canInit(with request: URLRequest) -> Bool { true }
    override class func canonicalRequest(for request: URLRequest) -> URLRequest { request }
    override func startLoading() {
        let url = request.url!
        let (code, body) = Self.handler?(url) ?? (404, "{}")
        client?.urlProtocol(self, didReceive: HTTPURLResponse(url: url, statusCode: code, httpVersion: nil, headerFields: nil)!, cacheStoragePolicy: .notAllowed)
        client?.urlProtocol(self, didLoad: Data(body.utf8))
        client?.urlProtocolDidFinishLoading(self)
    }
    override func stopLoading() {}

    static func session() -> URLSession {
        let config = URLSessionConfiguration.ephemeral
        config.protocolClasses = [StubTmdb.self]
        return URLSession(configuration: config)
    }
}

@Suite(.serialized)
struct CatalogLoadTests {
    private func page(_ ids: ClosedRange<Int>) -> String {
        let results = ids.map { #"{"id":\#($0),"title":"T\#($0)","poster_path":"/\#($0).jpg"}"# }.joined(separator: ",")
        return #"{"page":1,"total_pages":1,"results":[\#(results)]}"#
    }

    @Test func failingRowDoesNotTakeTheOthersDown() async throws {
        let ok = page(1...10)
        StubTmdb.handler = { url in url.path().contains("top_rated") ? (500, "{}") : (200, ok) }
        let catalog = Catalog(api: TmdbClient(session: StubTmdb.session(), keyProvider: { "k" }))
        let specs = [
            RowSpec(id: "pop", title: "pop", path: "/movie/popular", type: .movie),
            RowSpec(id: "top", title: "top", path: "/movie/top_rated", type: .movie),
        ]
        let rows = try await catalog.load(specs)
        #expect(rows.map(\.id) == ["pop"])
    }

    @Test func unknownAgeLimitShowsNothing() async {
        StubTmdb.handler = { _ in (200, #"{"page":1,"total_pages":1,"results":[]}"#) }
        let catalog = Catalog(api: TmdbClient(session: StubTmdb.session(), keyProvider: { "k" }), ageLimit: { nil })
        await #expect(throws: AgeLimitUnknown.self) {
            try await catalog.load([RowSpec(id: "pop", title: "pop", path: "/movie/popular", type: .movie)])
        }
        let hidden = await catalog.allowedOnly([1, 2]) { TitleRef(type: .movie, id: $0) }
        #expect(hidden.isEmpty)
    }

    @Test func limitedProfileKeepsOnlyAllowedTitles() async throws {
        let all = page(1...30)
        StubTmdb.handler = { _ in (200, all) }
        // Titres pairs : tous publics ; impairs : 16 ans.
        let ages = ContentAges(fetch: { _, id in id % 2 == 0 ? 0 : 16 }, fileURL: nil)
        let catalog = Catalog(api: TmdbClient(session: StubTmdb.session(), keyProvider: { "k" }), ages: ages, ageLimit: { 12 })
        let rows = try await catalog.load([RowSpec(id: "pop", title: "pop", path: "/movie/popular", type: .movie)])
        let ids = rows.first?.items.map(\.id) ?? []
        #expect(!ids.isEmpty)
        #expect(ids.allSatisfy { $0 % 2 == 0 })
        let found = try await catalog.page(RowSpec(id: "pop", title: "pop", path: "/movie/popular", type: .movie), page: 1)
        #expect(found.items.allSatisfy { $0.id % 2 == 0 })
        #expect(await catalog.allowedOnly([1, 2, 3, 4]) { TitleRef(type: .movie, id: $0) } == [2, 4])
    }

    @Test func failureIsNotAnEmptyProfile() async {
        StubTmdb.handler = { _ in (500, "{}") }
        let catalog = Catalog(api: TmdbClient(session: StubTmdb.session(), keyProvider: { "k" }),
                              ages: ContentAges(fetch: { _, _ in 0 }, fileURL: nil), ageLimit: { 12 })
        await #expect(throws: TmdbError.http(500)) {
            try await catalog.load([RowSpec(id: "pop", title: "pop", path: "/movie/popular", type: .movie)])
        }
    }

    /// Sans ce jour, « Film à venir » et « Pas sorti » ne se montrent jamais.
    @Test func detailsKeepTheReleaseDay() async throws {
        StubTmdb.handler = { _ in (200, #"{"id": 1, "title": "A", "release_date": "2999-01-13"}"#) }
        let catalog = Catalog(api: TmdbClient(session: StubTmdb.session(), keyProvider: { "k" }))
        let film = try await catalog.details(type: .movie, id: 1).item
        #expect(film.releasedOn == "2999-01-13")
        #expect(ReleaseCalendar.releasing(film.releasedOn) != nil)
    }

    @Test func refusedKeyIsNotAnOutage() async throws {
        let client = TmdbClient(session: StubTmdb.session(), keyProvider: { nil })
        StubTmdb.handler = { _ in (401, "{}") }
        #expect(try await client.validate(key: "k") == false)
        StubTmdb.handler = { _ in (503, "{}") }
        await #expect(throws: TmdbError.http(503)) { try await client.validate(key: "k") }
    }

    @Test func missingKeyIsSurfaced() async {
        StubTmdb.handler = { _ in (200, "{}") }
        let catalog = Catalog(api: TmdbClient(session: StubTmdb.session(), keyProvider: { nil }))
        await #expect(throws: TmdbError.missingKey) {
            try await catalog.load([RowSpec(id: "pop", title: "pop", path: "/movie/popular", type: .movie)])
        }
    }
}
