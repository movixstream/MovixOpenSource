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

    @Test func yearReviewKeepsWhatIsReadable() async throws {
        StubMainApi.reset { _ in
            (200, #"{"success":true,"wrapped":{"year":2026,"stats":{"totalMinutes":4420,"totalHours":73.7,"uniqueTitles":64,"percentile":null},"persona":{"id":"x"},"topContent":[{"rank":1,"title":"Frieren","type":"anime","minutes":420,"tmdbId":209867},{"title":"TF1","type":"live-tv","minutes":9},{"x":1}],"topGenres":[{"name":"Drame","minutes":3,"percent":27}],"monthlyGraph":[{"month":1,"minutes":310}]},"progress":{"completionPercent":100}}"#)
        }
        let review = try #require(try await StubMainApi.api().yearReview(2026, token: "t", profileId: "p 1").wrapped)
        #expect(StubMainApi.received.first?.url.absoluteString.hasSuffix("/api/wrapped/generate/2026?profileId=p%201") == true)
        #expect(review.stats.totalMinutes == 4420 && review.stats.percentile == nil && review.persona == nil)
        #expect(review.topContent.map { $0.item?.type } == [.tv, nil])
        StubMainApi.reset { _ in (200, #"{"success":true,"wrapped":null,"progress":{"completionPercent":35}}"#) }
        let early = try await StubMainApi.api().yearReview(2024, token: "t", profileId: "p1")
        #expect(early.wrapped == nil && early.progress?.completionPercent == 35)
    }

    @Test func januaryShowsTheYearThatJustEnded() throws {
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = .gmt
        #expect(YearAnswer.defaultYear(try Date("2027-01-15T12:00:00Z", strategy: .iso8601), calendar: calendar) == 2026)
        #expect(YearAnswer.defaultYear(try Date("2026-12-30T12:00:00Z", strategy: .iso8601), calendar: calendar) == 2026)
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
