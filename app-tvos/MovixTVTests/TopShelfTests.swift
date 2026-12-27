import Foundation
import Testing
@testable import MovixTV

struct DeepLinkTests {
    @Test func linksRoundTrip() {
        let links: [DeepLink] = [
            .title(.movie, 693134),
            .title(.tv, 94997),
            .play(PlayRequest(type: .movie, tmdbId: 693134)),
            .play(PlayRequest(type: .tv, tmdbId: 94997, season: 1, episode: 2)),
        ]
        for link in links { #expect(DeepLink(url: link.url) == link) }
        #expect(DeepLink.title(.movie, 693134).url.absoluteString == "movix://title/movie/693134")
        #expect(DeepLink.play(PlayRequest(type: .tv, tmdbId: 94997, season: 1, episode: 2)).url.absoluteString == "movix://play/tv/94997/1/2")
    }

    @Test func foreignOrBrokenLinksAreIgnored() {
        for raw in ["https://movix.test/title/movie/1", "movix://title/book/1", "movix://title/movie/abc",
                    "movix://watch/movie/1", "movix://title/movie", "movix://title/movie/0"] {
            #expect(DeepLink(url: URL(string: raw)!) == nil, "\(raw)")
        }
    }

    @Test func episodeDefaultsToTheFirst() {
        #expect(DeepLink(url: URL(string: "movix://play/tv/94997")!) == .play(PlayRequest(type: .tv, tmdbId: 94997, season: 1, episode: 1)))
    }
}

struct TopShelfFeedTests {
    private func entry(_ type: MediaType, _ id: Int, season: Int? = nil, episode: Int? = nil,
                       position: Double = 600, duration: Double = 1200) -> ContinueEntry {
        let key = type == .tv
            ? Library.episodeProgressKey(id, season: season ?? 1, episode: episode ?? 1)
            : Library.movieProgressKey(id)
        return ContinueEntry(key: key, id: id, type: type, season: season, episode: episode,
                             progress: MovixTV.Progress(position: position, duration: duration, timestamp: ""), meta: nil)
    }

    @Test func itemsKeepTheOrderAndSkipUnknownTitles() {
        let entries = [entry(.tv, 94997, season: 1, episode: 2), entry(.movie, 1), entry(.movie, 693134)]
        let feed = TopShelf.feed(entries, sectionTitle: "Reprendre") { e in
            switch e.id {
            case 94997: TopShelf.Known(title: "House of the Dragon", backdropPath: "/hd.jpg")
            case 693134: TopShelf.Known(title: "Dune", backdropPath: nil)
            default: nil
            }
        }
        #expect(feed.items.map(\.title) == ["House of the Dragon · " + String(localized: "S\(1) É\(2)", bundle: L10n.bundle), "Dune"])
        #expect(feed.items[0].playURL == "movix://play/tv/94997/1/2")
        #expect(feed.items[0].displayURL == "movix://title/tv/94997")
        #expect(feed.items[0].imageURL == "https://image.tmdb.org/t/p/w780/hd.jpg")
        #expect(feed.items[0].progress == 0.5)
        #expect(feed.items[1].imageURL == nil)
    }

    @Test func listIsCapped() {
        let entries = (1...30).map { entry(.movie, $0) }
        let feed = TopShelf.feed(entries, sectionTitle: "Reprendre") { _ in TopShelf.Known(title: "T") }
        #expect(feed.items.count == TopShelf.maxItems)
    }
}
