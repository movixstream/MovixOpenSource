import Testing
@testable import MovixTV

/// Mêmes cas que `AnimeModeTest.kt`.
struct AnimeModeTests {
    private static func season(_ path: String, _ name: String, from: Int, _ count: Int) -> AnimeWork.Season {
        AnimeWork.Season(path: path, episodes: (0..<count).map {
            AnimeWork.Episode(index: $0 + 1, links: [AnimeWork.Links(language: "vostfr", players: ["https://x/\(path)/\($0)"])], name: "Episode \(from + $0)")
        }, name: name)
    }

    // One Piece : sagas, une saison vide, puis les films.
    private let shown = AnimeMode.work([
        AnimeWork(slug: nil, seasons: [season("saison1", "Sans adresse", from: 1, 2)]),
        AnimeWork(slug: "one-piece", seasons: [
            season("saison1", "Saga 1 East Blue", from: 1, 61), season("saison2", "Saga 2 Alabasta", from: 62, 82),
            AnimeWork.Season(path: "saison3", episodes: [], name: "Vide"), season("film", "Films", from: 1, 3),
        ]),
    ])!

    @Test func seasonsAreRankedWithoutEmptyOnes() {
        #expect(shown.seasons.map(\.path) == ["saison1", "saison2", "film"])
        #expect(AnimeMode.ranks(shown) == [1, 2, 3])
        #expect(AnimeMode.names(shown)[3] == "Films")
        #expect(AnimeMode.work([AnimeWork(slug: "vide", seasons: [])]) == nil)
    }

    @Test func episodeByRankAndIndex() {
        let target = AnimeMode.episode(shown, season: 2, episode: 1)
        #expect(target?.season.path == "saison2" && target?.episode.name == "Episode 62")
        #expect(AnimeMode.episode(shown, season: 2, episode: 83) == nil)
        #expect(AnimeMode.episode(shown, season: 4, episode: 1) == nil)
        #expect(AnimeMode.episode(shown, season: 0, episode: 0) == nil)
    }

    @Test func episodesKeepAnimeSamaNames() {
        let episodes = AnimeMode.episodes(shown, season: 2)
        #expect(episodes.count == 82)
        #expect(episodes.first?.number == 1 && episodes.first?.title == "Épisode 62" && episodes.first?.overview == "VOSTFR")
    }

    @Test func resumeMovesToTheNextSeasonAfterTheLastEpisode() {
        #expect(AnimeMode.resume(shown, season: 1, episode: 30)! == (1, 30))
        #expect(AnimeMode.resume(shown, season: 1, episode: 62)! == (2, 1))
        // Reprise TMDB d'avant le mode anime, hors de l'œuvre : rien.
        #expect(AnimeMode.resume(shown, season: 21, episode: 4) == nil)
        #expect(AnimeMode.resume(shown, season: 3, episode: 4) == nil)
    }

    @Test func siteExceptions() {
        #expect(AnimeMode.onByDefault(37854))
        #expect(AnimeMode.allowed(94605) && !AnimeMode.onByDefault(94605))
        #expect(!AnimeMode.allowed(456) && !AnimeMode.onByDefault(456))
    }
}
