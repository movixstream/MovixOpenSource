import Foundation
import Testing
@testable import MovixTV

/// Pièces du lecteur qui se testent sans AVPlayer.
@MainActor
struct PlaybackSaverTests {
    let store = LocalStore(fileURL: nil)
    let episode = PlayTarget(request: PlayRequest(type: .tv, tmdbId: 7, season: 1, episode: 2), title: "Série", episodeTitle: "Deux")

    @Test func positionIsSavedAndResumed() {
        let saver = PlaybackSaver(store: store)
        #expect(saver.resumePosition(episode) == 0)
        saver.save(episode, position: 600, duration: 3000, ended: false)
        #expect(saver.resumePosition(episode) == 600)
        #expect(Library.watchedEpisodes(store.values, 7).isEmpty)
    }

    @Test func finishedTitleIsNotOverwrittenUntilTheNextEpisode() {
        let saver = PlaybackSaver(store: store)
        saver.save(episode, position: 2000, duration: 3000, ended: true)
        #expect(Library.watchedEpisodes(store.values, 7).contains("S1E2"))
        // Fermeture juste après un générique sauté : la vraie position ne revient pas.
        saver.save(episode, position: 2000, duration: 3000, ended: false)
        #expect(saver.resumePosition(episode) == 0)
        saver.episodeChanged()
        saver.save(episode, position: 900, duration: 3000, ended: false)
        #expect(saver.resumePosition(episode) == 900)
    }

    @Test func watchedRemovedDuringTheCreditsStaysRemoved() {
        let saver = PlaybackSaver(store: store)
        saver.save(episode, position: 2900, duration: 3000, ended: false)
        #expect(Library.watchedEpisodes(store.values, 7) == ["S1E2"])
        store.setAll(Library.unmarkEpisodes(store.values, tvId: 7, ["S1E2"]))
        saver.save(episode, position: 2950, duration: 3000, ended: false)
        #expect(Library.watchedEpisodes(store.values, 7).isEmpty)
    }

    @Test func aFewSecondsOfErrorVideoIsNotWatched() {
        PlaybackSaver(store: store).save(episode, position: 8, duration: 8, ended: true)
        #expect(Library.watchedEpisodes(store.values, 7).isEmpty)
    }

    @Test func nothingIsSavedWithoutADuration() {
        PlaybackSaver(store: store).save(episode, position: 10, duration: 0, ended: true)
        #expect(store[episode.progressKey] == nil)
    }

    @Test func resumeCardIsWrittenOncePerTitle() {
        let saver = PlaybackSaver(store: store)
        saver.titleStarted()
        saver.writeMetaOnce(episode)
        #expect(Library.watchMeta(store.values)[episode.progressKey]?.episodeName == "Deux")
        var renamed = episode
        renamed.episodeTitle = "Autre"
        saver.writeMetaOnce(renamed)
        #expect(Library.watchMeta(store.values)[episode.progressKey]?.episodeName == "Deux")
        saver.titleStarted()
        saver.writeMetaOnce(renamed)
        #expect(Library.watchMeta(store.values)[episode.progressKey]?.episodeName == "Autre")
    }
}

@MainActor
struct QualityCheckerTests {
    private func source(_ n: Int) -> PlaybackSource {
        PlaybackSource(provider: .vodix, label: "S\(n)", language: .vf, streamUrl: "https://cdn.example/\(n).m3u8")
    }

    @Test func everySourceGetsAResult() async {
        let checker = QualityChecker()
        var changes = 0
        await withCheckedContinuation { done in
            checker.run((0..<5).map(source), isCurrent: { true }, measure: { _ in .unknown },
                        onChange: { changes += 1 }, onEnd: { done.resume() })
            #expect(checker.isRunning)
            #expect(checker.progress == QualityProgress(done: 0, total: 5))
        }
        #expect(!checker.isRunning)
        #expect(checker.progress == QualityProgress(done: 5, total: 5))
        #expect(checker.results.count == 5)
        #expect(checker.results.values.allSatisfy { $0 == .unknown })
        #expect(changes == 6)
        checker.reset()
        #expect(checker.results.isEmpty)
        #expect(checker.progress == nil)
    }

    @Test func resultsOfAnotherEpisodeAreDropped() async {
        let checker = QualityChecker()
        checker.run([source(1)], isCurrent: { false }, measure: { _ in .unknown }, onChange: {}, onEnd: { Issue.record("vérification finie") })
        try? await Task.sleep(for: .milliseconds(200))
        #expect(checker.results.values.allSatisfy { $0 == .checking })
    }
}
