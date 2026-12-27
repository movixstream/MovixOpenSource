import Foundation
import Testing
@testable import MovixTV

struct AnimeCatalogueTests {
    @Test func keepsLinkedTitlesWithPoster() throws {
        let data = Data("""
        {"page":1,"totalPages":3,"items":[
          {"slug":"a","name":"Frieren","posterPath":"/f.jpg","tmdb":{"type":"tv","id":209867},"year":2023},
          {"slug":"b","name":"Sans affiche","posterPath":null,"tmdb":{"type":"tv","id":2}},
          {"slug":"c","name":"Non relié","posterPath":"/c.jpg"},
          {"slug":"d","name":"Film","posterPath":"/d.jpg","tmdb":{"type":"movie","id":4}},
          {"slug":"e","name":"Autre type","posterPath":"/e.jpg","tmdb":{"type":"person","id":5}},
          {"slug":"f","name":"Frieren (doublon)","posterPath":"/f.jpg","tmdb":{"type":"tv","id":209867}},
          {"name":42}
        ]}
        """.utf8)
        let page = try #require(AnimeCatalogue.parse(data))
        #expect(page.totalPages == 3)
        let items = AnimeCatalogue.items(page.items)
        #expect(items.map(\.key) == ["tv:209867", "movie:4"])
        #expect(items.first?.year == "2023")
    }
}
