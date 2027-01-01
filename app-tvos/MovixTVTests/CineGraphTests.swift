import Foundation
import Testing
@testable import MovixTV

/// Mêmes règles que la carte du site (tests/cineGraphMap.test.ts).
struct CineGraphTests {
    private func decode<T: Decodable>(_ json: String) throws -> T { try JSONDecoder().decode(T.self, from: Data(json.utf8)) }

    private func film(_ id: Int, _ extra: String = "") -> String {
        #"{"id":\#(id),"media_type":"movie","title":"Film \#(id)","release_date":"2010-05-01"\#(extra.contains("vote_count") ? "" : #","vote_count":1000"#)\#(extra.contains("genre_ids") ? "" : #","genre_ids":[28]"#)\#(extra.isEmpty ? "" : "," + extra)}"#
    }

    private func map(collection: Bool = true) throws -> CineMap {
        let details: CineRawDetails = try decode(#"""
        {"id":1,"title":"Centre","release_date":"2012-03-04","vote_count":5000,"genres":[{"id":28,"name":"Action"},{"id":878,"name":"Science-Fiction"}],
         "credits":{"cast":[{"id":202,"name":"Acteur Deux","character":"Rival","order":1},{"id":201,"name":"Actrice Une","character":"Héroïne","order":0},
                            {"id":203,"name":"Voix","character":"Narrator (voice)","order":2}],
                    "crew":[{"id":100,"name":"Réa","job":"Director"},{"id":300,"name":"Monteur","job":"Editor"}]},
         "keywords":{"keywords":[{"id":1,"name":"dream"},{"id":2,"name":"heist"},{"id":3,"name":"duringcreditsstinger"}]},
         "recommendations":{"results":[\#(film(2)),\#(film(5)),\#(film(20)),\#(film(21)),\#(film(22, #""genre_ids":[28,878]"#)),\#(film(23, #""vote_count":10"#)),
                                       \#(film(24, #""genre_ids":[28,878]"#)),"illisible"]},
         "similar":{"results":[{"id":25,"title":"Film 25","vote_count":100,"genre_ids":[18]}]}}
        """#)
        let saga: CineRawCollection = try decode(#"{"id":900,"name":"Saga","parts":[\#(film(3, #""release_date":"2016-01-01""#).replacing(#""release_date":"2010-05-01","#, with: "")),\#(film(2))]}"#)
        let director: CineRawCareer = try decode(#"{"crew":[\#(film(2, #""job":"Director""#)),\#(film(4, #""job":"Director","vote_count":3000"#)),\#(film(5, #""job":"Director","vote_count":9000"#)),\#(film(7, #""job":"Producer""#))]}"#)
        let first: CineRawCareer = try decode(#"{"cast":[\#(film(4, #""character":"Cliente""#)),\#(film(8, #""character":"Espionne","vote_count":5000"#)),\#(film(12, #""character":"Sœur","vote_count":500"#)),\#(film(9, #""character":"Herself""#)),\#(film(11, #""character":"Passante","vote_count":10"#)),{"id":70,"media_type":"tv","name":"Talk","character":"Rôle","genre_ids":[10767],"episode_count":9,"vote_count":900}]}"#)
        let second: CineRawCareer = try decode(#"{"cast":[\#(film(12, #""character":"Frère","vote_count":500"#))]}"#)
        let dream = Genre(id: 1, name: "dream"), heist = Genre(id: 2, name: "heist"), meta = Genre(id: 3, name: "duringcreditsstinger")
        return CineGraph.map(.movie, details, collection: collection ? saga : nil, careers: [100: director, 201: first, 202: second],
                             keywords: ["movie-20": [dream], "movie-21": [meta], "movie-22": [], "movie-24": [heist, dream], "movie-25": [dream]], language: "fr-FR")
    }

    private func zones(_ map: CineMap) -> [CineZoneKind: [String]] { Dictionary(uniqueKeysWithValues: map.zones.map { ($0.kind, $0.items) }) }

    @Test func everyTitleGoesToItsStrongestZone() throws {
        let map = try map(), zones = zones(map)
        #expect(map.zones.map(\.kind) == [.team, .saga, .director, .cast, .mood])
        #expect(zones[.team] == ["person-100", "person-201", "person-202", "person-203"])
        #expect(zones[.saga] == ["movie-2", "movie-3"])
        #expect(zones[.director] == ["movie-5", "movie-4"])
        // D'abord le nombre d'acteurs communs, puis la notoriété.
        #expect(zones[.cast] == ["movie-12", "movie-8"])
        #expect(zones[.mood] == ["movie-24", "movie-20", "movie-25", "movie-22"])
        #expect(Set(map.zones.flatMap(\.items)) == Set(map.items.keys))
    }

    @Test func reasonsExplainTheLink() throws {
        let map = try map()
        #expect(map.items["movie-3"]?.reasons == [.saga(name: "Saga", part: 3, parts: 3)])
        #expect(map.items["movie-24"]?.reasons == [.themes(keywords: ["rêve", "braquage"], genres: [GenreNames.name(28), GenreNames.name(878)])])
        #expect(map.items["movie-4"]?.reasons.count == 2)
        // Un narrateur hors champ n'a pas de personnage à montrer.
        #expect(map.items["person-203"]?.reasons == [.plays(nil)])
        #expect(map.items["person-201"]?.related == ["movie-4", "movie-12", "movie-8"])
        for (key, item) in map.items { for other in item.related { #expect(map.items[other]?.related.contains(key) == true) } }
    }

    @Test func emptyZonesAreAbsent() throws { #expect(try !map(collection: false).zones.contains { $0.kind == .saga }) }

    @Test func artistsHaveFaithfulPartners() throws {
        let person: CineRawPerson = try decode(#"""
        {"id":800,"name":"Star","known_for_department":"Acting","combined_credits":{
          "cast":[\#(film(31, #""character":"Héros","vote_count":9000,"backdrop_path":"/a.jpg""#)),\#(film(33, #""character":"Rôle C (voice)","vote_count":7000"#)),
                  \#(film(33, #""character":"Rôle C bis","vote_count":7000"#)),\#(film(38, #""character":"Himself""#))],
          "crew":[\#(film(31, #""job":"Director","vote_count":9000"#)),\#(film(42, #""job":"Screenplay""#)),\#(film(43, #""job":"Writer","vote_count":10"#))]}}
        """#)
        #expect(CineGraph.sources(person).map(\.key) == ["movie-31", "movie-33"])
        let credits: CineRawCredits = try decode(#"""
        {"cast":[{"id":800,"name":"Star","character":"Héros","order":0},{"id":901,"name":"Partenaire","character":"Amie","order":1},{"id":903,"name":"Loin","character":"Passant","order":20}],
         "crew":[{"id":950,"name":"Réa","job":"Director"}]}
        """#)
        let map = CineGraph.map(person, credits: ["movie-31": credits, "movie-33": credits]), zones = zones(map)
        #expect(zones == [.roles: ["movie-31", "movie-33"], .crew: ["movie-42"], .partners: ["person-901"], .directors: ["person-950"]])
        #expect(map.items["movie-31"]?.reasons == [.plays("Héros"), .crewOn(.director)])
        #expect(map.items["movie-33"]?.reasons == [.plays("Rôle C / Rôle C bis")])
        #expect(map.root.backdrop == "/a.jpg")
    }

    @Test func keywordsAreSortedAndTranslated() {
        for name in ["duringcreditsstinger", "based on manga", "excited", " horror ", "Romance"] { #expect(CineKeywords.isMeta(name), "\(name)") }
        for name in ["time travel", "heist", "new york city"] { #expect(!CineKeywords.isMeta(name), "\(name)") }
        #expect(CineKeywords.label("Dream", language: "fr-FR") == "rêve")
        #expect(CineKeywords.label("1980s", language: "fr-FR") == "années 1980")
        #expect(CineKeywords.label("19th century", language: "fr-FR") == "XIXe siècle")
        #expect(CineKeywords.label("dream", language: "en-US") == "dream")
    }

    @Test func searchKeepsArtists() throws {
        let found: CineRawResults = try decode(#"{"results":[{"id":1,"media_type":"person","name":"Léo","known_for":[{"id":2,"media_type":"movie","title":"Inception"}]},{"id":3,"media_type":"collection","name":"X"},{"id":4,"media_type":"tv","name":"Série","first_air_date":"2008-01-20"}]}"#)
        let hits = CineGraph.hits(found.results?.values ?? [])
        #expect(hits.map(\.id) == ["person-1", "tv-4"])
        #expect(hits[0].knownFor == "Inception" && hits[1].year == "2008")
    }

    @Test func languageCanBeForcedOrLeftOut() throws {
        let client = TmdbClient(session: .shared, keyProvider: { "k" })
        #expect(try client.requestURL("/a", [:]).query()?.contains("language=fr-FR") == true)
        #expect(try client.requestURL("/a", ["language": "en-US"]).query()?.contains("language=en-US") == true)
        #expect(try client.requestURL("/a", ["language": ""]).query()?.contains("language") == false)
    }
}
