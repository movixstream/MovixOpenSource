import Foundation
import Testing
@testable import MovixTV

nonisolated private let personJSON = #"""
{
  "id": 1190668,
  "name": "Timothée Chalamet",
  "biography": "",
  "profile_path": "/tc.jpg",
  "birthday": "1995-12-27",
  "deathday": null,
  "place_of_birth": " New York City, New York, USA ",
  "translations": {"translations": [
    {"iso_639_1": "de", "data": {"biography": "Deutsch."}},
    {"iso_639_1": "en", "data": {"biography": " American actor. "}}
  ]},
  "combined_credits": {"cast": [
    {"id": 1, "media_type": "movie", "title": "Peu connu", "poster_path": "/1.jpg", "vote_count": 10, "release_date": "2017-01-01", "character": "Elio"},
    {"id": 2, "media_type": "movie", "title": "Dune", "poster_path": "/2.jpg", "backdrop_path": "/b2.jpg", "vote_count": 9000, "release_date": "2021-09-15", "character": "Paul Atreides"},
    {"id": 2, "media_type": "movie", "title": "Dune", "poster_path": "/2.jpg", "vote_count": 9500, "release_date": "2021-09-15", "character": ""},
    {"id": 3, "media_type": "movie", "title": "Sans affiche", "vote_count": 50, "release_date": "2020-01-01"},
    {"id": 4, "media_type": "movie", "title": "Annoncé", "poster_path": "/4.jpg", "vote_count": 0},
    {"id": 5, "media_type": "tv", "name": "Talk-show", "poster_path": "/5.jpg", "vote_count": 500, "first_air_date": "2000-01-01", "genre_ids": [10767], "character": "Himself"},
    {"id": 6, "media_type": "tv", "name": "Série invitée", "poster_path": "/6.jpg", "vote_count": 800, "first_air_date": "2010-01-01", "genre_ids": [18], "episode_count": 1, "character": "Guest Star"},
    {"id": 7, "media_type": "tv", "name": "Homeland", "poster_path": "/7.jpg", "vote_count": 400, "first_air_date": "2011-10-02", "genre_ids": [18], "episode_count": 8, "character": "Finn Walden"},
    {"id": 8, "media_type": "movie", "title": "Archives", "poster_path": "/8.jpg", "vote_count": 300, "release_date": "2019-01-01", "character": "Self (archive footage)"},
    {"id": 9, "media_type": "movie", "title": "Animé", "poster_path": "/9.jpg", "vote_count": 200, "release_date": "2018-01-01", "character": "Rabbit (voice)"},
    {"id": 10, "media_type": "tv", "name": "Oscars", "poster_path": "/10.jpg", "vote_count": 100, "first_air_date": "2022-01-01", "genre_ids": []},
    {"id": 11, "media_type": "person", "name": "Pas un titre"},
    {"bad": true}
  ]}
}
"""#

struct PersonPageTests {
    private func page() throws -> PersonPage {
        try JSONDecoder().decode(TmdbPerson.self, from: Data(personJSON.utf8)).toPersonPage()
    }

    @Test func filmographyKeepsRealRolesMostKnownFirst() throws {
        let page = try page()
        #expect(page.movies.map(\.item.id) == [2, 9, 1])
        // Un titre crédité deux fois : une entrée, le premier vrai personnage, le plus de votes.
        #expect(page.movies.first?.character == "Paul Atreides")
        #expect(page.movies.first?.item.backdropPath == "/b2.jpg")
        #expect(page.movies.first?.item.year == "2021")
        // « (voice) » retiré du personnage.
        #expect(page.movies[1].character == "Rabbit")
    }

    @Test func recurringSeriesRolesComeBeforeGuestRoles() throws {
        let page = try page()
        // Talk-show (non-fiction) et cérémonie sans genre écartés ; l'invité passe après.
        #expect(page.series.map(\.item.id) == [7, 6])
        #expect(page.series.allSatisfy { $0.item.type == .tv })
    }

    @Test func headerFallsBackToEnglishBiography() throws {
        let page = try page()
        #expect(page.name == "Timothée Chalamet")
        #expect(page.biography == "American actor.")
        #expect(page.birthYear == "1995")
        #expect(page.deathYear == nil)
        #expect(page.placeOfBirth == "New York City, New York, USA")
    }

    @Test func selfNarratorAndArchiveAreNotRoles() {
        #expect(PersonRules.isNotARole(character: "Himself", personName: "Tom", order: 0))
        #expect(PersonRules.isNotARole(character: "Lui-même - Invité", personName: "Tom", order: 0))
        #expect(PersonRules.isNotARole(character: "Tom Hanks", personName: "Tom Hanks", order: 0))
        #expect(PersonRules.isNotARole(character: "Bob (uncredited)", personName: "Tom", order: 0))
        #expect(PersonRules.isNotARole(character: "Narrator (voice)", personName: "Tom", order: 0))
        #expect(PersonRules.isNotARole(character: "Narrator", personName: "Tom", order: 8))
        // Le héros qui raconte en tête d'affiche joue bien un rôle.
        #expect(!PersonRules.isNotARole(character: "Narrator", personName: "Edward Norton", order: 0))
        #expect(!PersonRules.isNotARole(character: "Paul Atreides", personName: "Timothée Chalamet", order: 0))
        #expect(!PersonRules.isNotARole(character: nil, personName: "Tom", order: nil))
    }
}

/// Faux TMDB et faux IMDb propres à ces tests (pas de handler partagé avec d'autres suites).
nonisolated final class PersonStub: URLProtocol, @unchecked Sendable {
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
        config.protocolClasses = [PersonStub.self]
        return URLSession(configuration: config)
    }
}

@Suite(.serialized)
struct PersonCatalogTests {
    @Test func limitedProfileSeesOnlyAllowedRoles() async throws {
        PersonStub.handler = { url in url.path().contains("/person/") ? (200, personJSON) : (404, "{}") }
        // Dune (2) et Homeland (7) : 16 ans ; le reste tous publics.
        let ages = ContentAges(fetch: { _, id in [2, 7].contains(id) ? 16 : 0 }, fileURL: nil)
        let catalog = Catalog(api: TmdbClient(session: PersonStub.session(), keyProvider: { "k" }), ages: ages, ageLimit: { 12 })
        let page = try await catalog.person(id: 1190668)
        #expect(page.movies.map(\.item.id) == [9, 1])
        #expect(page.series.map(\.item.id) == [6])
    }

    @Test func unknownAgeLimitFails() async {
        PersonStub.handler = { _ in (200, personJSON) }
        let catalog = Catalog(api: TmdbClient(session: PersonStub.session(), keyProvider: { "k" }), ageLimit: { nil })
        await #expect(throws: AgeLimitUnknown.self) { try await catalog.person(id: 1) }
    }

    @Test func searchAddsImdbTitlesBeforeTmdbOnes() async throws {
        PersonStub.handler = { url in
            let path = url.path()
            if url.host() == "v3.sg.media-imdb.com" {
                return (200, #"{"d":[{"id":"tt0816692","qid":"movie"},{"id":"nm0000190"},{"id":"tt9999999","qid":"videoGame"}]}"#)
            }
            if path.contains("/find/tt0816692") {
                return (200, #"{"movie_results":[{"id":157336,"title":"Interstellar","poster_path":"/i.jpg","vote_count":30000}],"tv_results":[]}"#)
            }
            if path.contains("/search/multi") {
                return (200, #"{"page":1,"total_pages":1,"results":[{"id":1,"media_type":"movie","title":"Inter-medium","poster_path":"/m.jpg","vote_count":0}]}"#)
            }
            return (404, "{}")
        }
        let session = PersonStub.session()
        let catalog = Catalog(api: TmdbClient(session: session, keyProvider: { "k" }), imdb: ImdbSuggestions(session: session))
        let found = try await catalog.searchResults("inter")
        #expect(found.items.map(\.id) == [157336, 1])
        #expect(found.known.map(\.title) == ["Interstellar"])
    }

    @Test func searchWithoutImdbStillWorks() async throws {
        PersonStub.handler = { url in
            if url.host() == "v3.sg.media-imdb.com" { return (500, "") }
            return (200, #"{"page":1,"total_pages":1,"results":[{"id":1,"media_type":"movie","title":"Inter","poster_path":"/m.jpg","vote_count":80}]}"#)
        }
        let session = PersonStub.session()
        let catalog = Catalog(api: TmdbClient(session: session, keyProvider: { "k" }), imdb: ImdbSuggestions(session: session))
        let found = try await catalog.searchResults("inter")
        #expect(found.items.map(\.id) == [1])
    }
}

struct ImdbSuggestionsTests {
    @Test func slugIsLowercaseWithSingleSpaces() {
        #expect(ImdbSuggestions.slug("  Le  Bureau ") == "le bureau")
        #expect(ImdbSuggestions.slug("a") == nil)
    }

    @Test func parseKeepsTitlesOnly() {
        let data = Data(#"{"d":[{"id":"tt1","qid":"tvSeries"},{"id":"nm2"},{"id":"tt3","qid":"short"},{"id":"tt1","qid":"tvSeries"},{"id":"tt4","qid":"movie"}]}"#.utf8)
        #expect(ImdbSuggestions.parse(data) == ["tt1", "tt4"])
        #expect(ImdbSuggestions.parse(Data("oops".utf8)).isEmpty)
    }

    @Test func mergeRanksImdbKnownTitlesFirst() {
        let popular = [TmdbItem(id: 2, title: "Plus belle la vie", mediaType: "tv", posterPath: "/p.jpg", voteCount: 38)]
        let found = [TmdbItem(id: 1, title: "Plus", mediaType: "movie", posterPath: "/q.jpg", voteCount: 20)]
        let merged = Catalog.merge(query: "plus", popular: popular, found: found)
        #expect(merged.items.map(\.id) == [2, 1])
        // 38 votes suffisent pour un titre d'IMDb, pas 20 pour un titre de TMDB.
        #expect(merged.known.map(\.id) == [2])
    }

    /// Cas communs : `tests/fixtures/filmographie.json`.
    @Test func sharedFilmography() throws {
        let root = URL(filePath: #filePath).deletingLastPathComponent().deletingLastPathComponent().deletingLastPathComponent()
        let all = try #require(JSONSerialization.jsonObject(with: Data(contentsOf: root.appending(path: "tests/fixtures/filmographie.json"))) as? [String: [[String: Any]]])
        for c in try #require(all["cases"]) {
            let page = try JSONDecoder().decode(TmdbPerson.self, from: JSONSerialization.data(withJSONObject: try #require(c["person"]))).toPersonPage()
            #expect(Set((page.movies + page.series).map(\.item.key)) == Set(c["played"] as? [String] ?? []), "\(c["name"] ?? "")")
            #expect(page.made.map(\.item.key) == c["made"] as? [String], "\(c["name"] ?? "")")
            #expect(page.knownForMaking == c["madeFirst"] as? Bool, "\(c["name"] ?? "")")
        }
    }

    @Test func directedAndWrittenTitlesAreKept() throws {
        let json = #"{"id":1,"name":"A","birthday":"1980-06-15","combined_credits":{"cast":[],"crew":[{"id":5,"media_type":"movie","title":"F","poster_path":"/p","vote_count":9,"release_date":"2020-01-01","genre_ids":[18],"department":"Directing","job":"Director"},{"id":6,"media_type":"movie","title":"G","poster_path":"/p","vote_count":9,"release_date":"2021-01-01","genre_ids":[18],"department":"Writing"},{"id":7,"media_type":"movie","title":"H","poster_path":"/p","vote_count":9,"release_date":"2021-01-01","genre_ids":[18],"department":"Sound"}]}}"#
        let page = try JSONDecoder().decode(TmdbPerson.self, from: Data(json.utf8)).toPersonPage()
        #expect(page.made.map(\.item.id) == [5, 6] && page.madeFirst && page.movies.isEmpty)
        #expect(TmdbPerson.age(born: "1980-06-15", today: "2026-06-14") == 45)
        #expect(TmdbPerson.age(born: "1980-06-15", today: "2026-06-15") == 46)
    }
}
