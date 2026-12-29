import Foundation
import Testing
@testable import MovixTV

/// Mêmes découpages que `AnimeMatchTest.kt` (relevés sur `anime/tmdb` et TMDB).
struct AnimeMatchTests {
    private func season(_ path: String, _ count: Int) -> AnimeWork.Season {
        AnimeWork.Season(path: path, episodes: (1...count).map { AnimeWork.Episode(index: $0) })
    }

    private func work(_ seasons: AnimeWork.Season...) -> AnimeWork { AnimeWork(slug: "oeuvre", seasons: seasons) }

    private func counts(_ c: Int...) -> [Int: Int] {
        Dictionary(uniqueKeysWithValues: c.enumerated().map { ($0.offset + 1, $0.element) } + [(0, 10)])
    }

    private func at(_ work: AnimeWork, _ tmdb: [Int: Int], _ season: Int, _ episode: Int) -> String? {
        AnimeMatch.episode(work, tmdbCounts: tmdb, season: season, episode: episode).map { "\($0.season.path):\($0.episode.index)" }
    }

    @Test func sameShapeKeepsSeasonAndRank() {
        let aot = work(season("saison1", 25), season("saison2", 12), season("saison3", 22), season("saison4", 30), season("film", 1), season("oav", 8))
        let tmdb = counts(25, 12, 22, 28)
        #expect(at(aot, tmdb, 4, 28) == "saison4:28")
        #expect(at(aot, tmdb, 2, 1) == "saison2:1")
    }

    @Test func otherShapesCountAbsolute() {
        let jjk = work(season("saison1", 24), season("film", 1), season("saison2", 23), season("saison3", 12))
        #expect(at(jjk, counts(59), 1, 24) == "saison1:24")
        #expect(at(jjk, counts(59), 1, 25) == "saison2:1")
        #expect(at(jjk, counts(59), 1, 59) == "saison3:12")
        #expect(at(jjk, counts(59), 1, 60) == nil)
        let bleach = work(season("saison1", 366), season("saison1hs", 203), season("saison2", 13), season("saison2-2", 13),
                          season("saison2-3", 14), season("saison2-4", 10), season("film", 4), season("kai", 28))
        #expect(at(bleach, counts(366, 50), 2, 14) == "saison2-2:1")
        #expect(at(bleach, counts(366, 50), 2, 50) == "saison2-4:10")
    }

    @Test func specialSeasonCountsWhenItCompletesTheShape() {
        let ds = work(season("saison1", 26), season("film1", 1), season("saison1hs", 7), season("saison2", 11),
                      season("saison3", 11), season("saison4", 8), season("film2", 1))
        #expect(at(ds, counts(26, 7, 11, 11, 8), 2, 3) == "saison1hs:3")
        #expect(at(ds, counts(26, 7, 11, 11, 8), 5, 8) == "saison4:8")
    }

    @Test func unknownShapeAndMissingData() {
        let w = work(season("saison1", 12), season("saison2", 13))
        #expect(at(w, [:], 2, 3) == "saison2:3")
        #expect(at(w, [:], 3, 1) == nil)
        #expect(at(AnimeWork(slug: nil, seasons: [season("saison1", 3)]), counts(3), 1, 1) == nil)
        #expect(at(work(season("film", 2)), counts(2), 1, 1) == nil)
    }

    @Test func movieNeedsASingleEpisode() {
        #expect(AnimeMatch.movie(work(season("film", 1)))?.season.path == "film")
        #expect(AnimeMatch.movie(work(season("film", 3))) == nil)
    }

    @Test func sourcesKeepTheirLanguage() {
        let list = AnimeSources.sources([
            AnimeWork.Links(language: "vostfr", players: ["https://video.sibnet.ru/shell.php?videoid=1"]),
            AnimeWork.Links(language: "vf2", players: ["https://uqload.vc/embed-y.html", ""]),
            AnimeWork.Links(language: "va", players: ["https://ansembed.net/embed-z.html", "https://uqload.vc/embed-y.html"]),
        ])
        #expect(list.map(\.language) == [.vostfr, .vf, .vo])
        #expect(list.map(\.label) == ["Sibnet VOSTFR", "Uqload VF2", "ansembed.net VA"])
        #expect(list.map(\.langTag) == [nil, "VF2", "VA"])
        #expect(list.allSatisfy { $0.provider == .anime && $0.pageReferer == AnimeSources.siteReferer })
    }
}
