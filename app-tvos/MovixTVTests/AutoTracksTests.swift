import Foundation
import Testing
@testable import MovixTV

/// Règles communes à toutes les plateformes : `tests/fixtures/sous-titres.json`, à la racine du dépôt.
struct AutoTracksTests {
    private let cases: [String: [[String: Any]]]

    init() throws {
        let root = URL(filePath: #filePath).deletingLastPathComponent().deletingLastPathComponent().deletingLastPathComponent()
        let data = try Data(contentsOf: root.appending(path: "tests/fixtures/sous-titres.json"))
        cases = try #require(try JSONSerialization.jsonObject(with: data) as? [String: [[String: Any]]])
    }

    private func tracks(_ c: [String: Any], _ key: String) throws -> [SubtitleTrack] {
        try #require(c[key] as? [[String: Any]]).map { t in
            var track = SubtitleTrack(url: try #require(t["id"] as? String), label: "", lang: t["lang"] as? String ?? "", format: "vtt")
            track.forced = t["forced"] as? Bool ?? false
            track.isDefault = t["isDefault"] as? Bool ?? false
            return track
        }
    }

    @Test func subtitles() throws {
        for c in try #require(cases["subtitles"]) {
            var source = PlaybackSource(provider: .vodix, label: "V", language: c["vostfr"] as? Bool == true ? .vostfr : .unknown,
                                        streamUrl: "https://v", kind: .hls)
            source.subtitles = try tracks(c, "source")
            let decision = SubtitleAuto.pick(pref: c["wanted"] as? String, source: source, searched: try tracks(c, "online"),
                                             audioLang: c["audio"] as? String)
            let found: String? = if case .track(let track) = decision { track.url } else { nil }
            #expect(found == c["expected"] as? String, "\(c["name"] ?? "")")
        }
    }

    @Test func audio() throws {
        for c in try #require(cases["audio"]) {
            let found = SubtitleAuto.audio(try #require(c["tracks"] as? [Any]).map { $0 as? String },
                                           wanted: try #require(c["wanted"] as? String), original: try #require(c["original"] as? Bool))
            #expect(found ?? -1 == c["expected"] as? Int, "\(c["name"] ?? "")")
        }
    }
}
