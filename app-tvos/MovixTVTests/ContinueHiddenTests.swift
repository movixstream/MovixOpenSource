import Foundation
import Testing
@testable import MovixTV

@MainActor
struct ContinueHiddenTests {
    private func defaults() -> UserDefaults {
        let name = "continue-hidden-\(UUID().uuidString)"
        return UserDefaults(suiteName: name)!
    }

    private func entry(watchedAt: String) -> ContinueEntry {
        ContinueEntry(key: "progress_42", id: 42, type: .movie, season: nil, episode: nil,
                      progress: MovixTV.Progress(position: 600, duration: 6000, timestamp: watchedAt), meta: nil)
    }

    @Test func hiddenUntilWatchedAgain() {
        let d = defaults()
        ContinueHidden.hide("movie:42", at: "2026-12-27T10:00:00.000Z", scope: "u_p", defaults: d)
        let hidden = ContinueHidden.load(scope: "u_p", defaults: d)
        #expect(ContinueHidden.isHidden(entry(watchedAt: "2026-12-27T09:00:00.000Z"), in: hidden))
        #expect(!ContinueHidden.isHidden(entry(watchedAt: "2026-12-27T11:00:00Z"), in: hidden))
    }

    @Test func eachProfileHasItsOwnList() {
        let d = defaults()
        ContinueHidden.hide("movie:42", scope: "u_p1", defaults: d)
        #expect(ContinueHidden.load(scope: "u_p2", defaults: d).isEmpty)
        #expect(ContinueHidden.load(scope: nil, defaults: d).isEmpty)
        #expect(ContinueHidden.load(scope: "u_p1", defaults: d)["movie:42"] != nil)
    }

    @Test func oldestRemovalsAreForgotten() {
        let d = defaults()
        for i in 0..<(ContinueHidden.maxEntries + 5) {
            ContinueHidden.hide("movie:\(i)", at: String(format: "2026-01-01T00:%02d:%02d.000Z", i / 60, i % 60), scope: nil, defaults: d)
        }
        let all = ContinueHidden.load(scope: nil, defaults: d)
        #expect(all.count == ContinueHidden.maxEntries)
        #expect(all["movie:0"] == nil)
    }
}
