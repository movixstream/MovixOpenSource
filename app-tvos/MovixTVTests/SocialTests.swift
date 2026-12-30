import Foundation
import Testing
@testable import MovixTV

/// Listes partagées, bilan, commentaires et demandes. Suite rattachée au faux serveur partagé : jamais en parallèle.
extension AccountApiTests {
    @Test func sharedListsKeepWhatIsReadable() async throws {
        StubMainApi.reset { _ in
            (200, #"{"lists":[{"shareCode":"D59GQ54z","username":"Léa","avatar":null,"listName":"Soirée","likesCount":3,"items":[{"id":1,"type":"movie","title":"A","poster_path":"/a.jpg"},{"id":2,"type":"collection","name":"S"},{"x":1},{"id":1,"type":"movie","title":"A"}]},{"shareCode":"vide","items":[]},{"nope":1}],"total":3}"#)
        }
        let lists = try await StubMainApi.api().sharedLists()
        #expect(lists.map(\.code) == ["D59GQ54z"])
        #expect(lists[0].items.map(\.type) == ["movie", "collection", "movie"] && lists[0].likes == 3)
        #expect(lists[0].titles.map(\.title) == ["A"])
    }
}

struct SharedListCodeTests {
    @Test func codeAloneOrInItsAddress() {
        #expect(SharedList.code(in: " D59GQ54z ") == "D59GQ54z")
        #expect(SharedList.code(in: "https://movix.men/list/D59GQ54z?lang=fr") == "D59GQ54z")
        #expect(SharedList.code(in: "https://movix.men/movie/12") == nil)
        #expect(SharedList.code(in: "soirée entre amis") == nil)
    }
}
