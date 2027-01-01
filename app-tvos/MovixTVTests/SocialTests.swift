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

    @Test func votesKeepMine() async throws {
        StubMainApi.reset { _ in (200, #"{"likes":103,"dislikes":3,"userVote":"like"}"#) }
        #expect(try await StubMainApi.api().votes(token: "t", type: .movie, id: 27205) == Votes(likes: 103, dislikes: 3, mine: .like))
        #expect(StubMainApi.received.first?.url.path() == "/api/likes/movie/27205")
        StubMainApi.reset { _ in (200, #"{"likes":0,"dislikes":0,"userVote":null}"#) }
        #expect(try await StubMainApi.api().votes(token: nil, type: .tv, id: 1).mine == nil)
        #expect(StubMainApi.received.first?.headers["Authorization"] == nil)
    }

    @Test func commentsAreReadOneByOne() async throws {
        StubMainApi.reset { _ in
            (200, #"{"comments":[{"id":7,"profile_id":"p1","username":"Léa","avatar":null,"content":"Bien","is_spoiler":1,"is_vip":0,"is_admin":1,"is_edited":0,"created_at":1771615839615,"repliesCount":2,"reactions":8,"userReaction":true},{"nope":1}],"total":34,"hasMore":true}"#)
        }
        let page = try await StubMainApi.api().comments(token: "t", profileId: "p 1", type: .tv, id: 94997, page: 2)
        #expect(StubMainApi.received.first?.url.absoluteString == "https://api.test.example/api/comments/tv/94997?page=2&limit=20&profileId=p%201")
        #expect(page.total == 34 && page.hasMore && page.items.count == 1)
        let comment = try #require(page.items.first)
        #expect(comment.spoiler && comment.admin && !comment.vip && comment.reacted)
        #expect(comment.replies == 2 && comment.reactions == 8)
        #expect(comment.createdAt == Date(timeIntervalSince1970: 1771615839.615))
    }

    @Test func repliesNameWhoTheyAnswer() async throws {
        StubMainApi.reset { _ in
            (200, #"{"replies":[{"id":1,"username":"A","content":"Oui","reply_to_username":"B","created_at":1,"reactions":0,"userReaction":null}],"total":1,"hasMore":false}"#)
        }
        let page = try await StubMainApi.api().replies(token: nil, profileId: nil, comment: 7, page: 1)
        #expect(page.items.first?.replyTo == "B" && page.items.first?.reacted == false && !page.hasMore)
    }

    @Test func requestsAreFilteredByTheServer() async throws {
        StubMainApi.reset { _ in
            (200, #"{"requests":[{"id":900,"tmdb_id":847242,"media_type":"tv","season_number":2,"status":"added","vote_count":8221,"has_voted":true,"notes":[{"note":"Bientôt"}],"statusHistory":[{"status":"pending","reason":null,"changed_at":"2026-02-24T22:10:31.000Z"},{"status":"inconnu"},{"status":"added","reason":"Dispo !","changed_at":"2026-03-11T18:42:00.000Z"}]},{"id":1,"tmdb_id":2,"media_type":"tv","season_number":0,"status":"nouveau"},{"id":3,"media_type":"movie"}],"has_more":true}"#)
        }
        let filter = RequestFilter(search: "C++ & moi", type: .tv, status: .notFound, sort: .recent)
        let page = try await StubMainApi.api().requests(filter, profileId: "p1", page: 2)
        #expect(StubMainApi.received.first?.url.query() == "page=2&limit=30&sort=date_desc&search=C%2B%2B%20%26%20moi&media_type=tv&status=not_found&profileId=p1")
        #expect(page.hasMore && page.items.map(\.id) == [900, 1])
        #expect(page.items[0].season == 2 && page.items[0].voted && page.items[0].notes == ["Bientôt"])
        #expect(page.items[0].history.map(\.status) == [.pending, .added] && page.items[0].history[1].reason == "Dispo !")
        #expect(page.items[0].history[0].date == Date(timeIntervalSince1970: 1771971031))
        #expect(page.items[1].season == nil && page.items[1].status == .pending)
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
