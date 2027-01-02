import Foundation
import Testing
@testable import MovixTV

/// « Vu » à la main, « Reprendre » et anti-spoiler, communs à toutes les
/// plateformes : `tests/fixtures/vu-manuel.json`, à la racine du dépôt.
struct ManualMarksTests {
    private let cases: [String: Any]
    private let show = MediaItem(id: 7, type: .tv, title: "Titre", posterPath: "/p.jpg", backdropPath: nil, overview: "", rating: nil, year: nil)

    init() throws {
        let root = URL(filePath: #filePath).deletingLastPathComponent().deletingLastPathComponent().deletingLastPathComponent()
        let data = try Data(contentsOf: root.appending(path: "tests/fixtures/vu-manuel.json"))
        cases = try #require(JSONSerialization.jsonObject(with: data) as? [String: Any])
    }

    private func list(_ name: String) throws -> [[String: Any]] { try #require(cases[name] as? [[String: Any]]) }

    private func text(_ value: Any) throws -> String {
        String(decoding: try JSONSerialization.data(withJSONObject: value, options: .sortedKeys), as: UTF8.self)
    }

    private func spoiler(_ saved: Any?) throws -> [String: String] {
        guard let saved = saved as? [String: Any] else { return [:] }
        return [AntiSpoiler.key: try text(saved)]
    }

    @Test func marks() throws {
        let now = try #require(cases["now"] as? String)
        // La fiche ne propose « Vu » que pour un épisode diffusé.
        let aired = try list("seasons").flatMap { season in
            (season["episodes"] as? [[String: Any]] ?? []).map {
                AiredEpisode(season: season["season_number"] as? Int ?? 0, episode: $0["episode_number"] as? Int ?? 0, airedOn: $0["air_date"] as? String)
            }
        }.filter { $0.airedOn.map { $0 <= now.prefix(10) } ?? false }
        for c in try list("marks") {
            let name = c["name"] as? String ?? ""
            var values = try (c["before"] as? [String: Any] ?? [:]).mapValues(text)
            func apply(_ changes: [String: String?]) { for (key, value) in changes { values[key] = value } }
            var item = show
            item.type = c["type"] as? String == "movie" ? .movie : .tv
            let marking = c["action"] as? String == "mark"
            if let episodes = c["episodes"] as? [[Int]] {
                let names = episodes.map { "S\($0[0])E\($0[1])" }
                apply(marking ? Library.markEpisodes(values, tvId: 7, names.filter(aired.map(\.name).contains)) : Library.unmarkEpisodes(values, tvId: 7, names))
            } else {
                apply(Library.toggle(values, .watched, item, now: now))
            }
            if marking, item.type == .tv { apply(Library.settle(values, item, aired: aired, now: now)) }
            let got = try values.mapValues { try text(JSONSerialization.jsonObject(with: Data($0.utf8))) }
            #expect(try got == (c["after"] as? [String: Any] ?? [:]).mapValues(text), "\(name)")
        }
    }

    @Test func hiddenFromContinue() throws {
        for c in try list("hidden") {
            let progress = Progress(position: 100, duration: 1000, timestamp: c["watchedAt"] as? String ?? "")
            let entry = ContinueEntry(key: "", id: 7, type: .tv, progress: progress)
            let hidden = (c["hiddenAt"] as? String).map { [entry.mediaKey: $0] } ?? [:]
            #expect(ContinueHidden.isHidden(entry, in: hidden) == c["hidden"] as? Bool, "\(c["name"] ?? "")")
        }
    }

    @Test func antiSpoilerSwitch() throws {
        for c in try list("spoiler") {
            let read = AntiSpoiler.read(try spoiler(c["saved"]))
            #expect(read.enabled == c["enabled"] as? Bool, "\(c["name"] ?? "")")
            #expect(try read.toggled().encoded == text(c["toggled"] ?? [:]), "\(c["name"] ?? "")")
        }
    }

    /// Même règle dans les listes et pour le nom donné au lecteur.
    @Test func hidesOnlyWhatIsNotWatched() throws {
        for c in try list("hides") {
            var values = try spoiler(c["saved"])
            let spot = try #require(c["episode"] as? [Int]), name = c["name"] as? String ?? ""
            for (key, value) in Library.markEpisodes(values, tvId: 7, c["watched"] as? [String] ?? []) { values[key] = value }
            let target = PlayTarget(request: PlayRequest(type: .tv, tmdbId: 7, season: spot[0], episode: spot[1]), title: "Titre", episodeTitle: "Le Nom")
            #expect((target.shownEpisodeTitle(values) == nil) == c["hidden"] as? Bool, "\(name)")
            let seen = Library.watchedEpisodes(values, 7).contains("S\(spot[0])E\(spot[1])")
            let episode = Episode(number: spot[1], title: "Le Nom", overview: "")
            #expect(AntiSpoiler.read(values).masked(episode, watched: seen).title.isEmpty == c["hidden"] as? Bool, "\(name)")
        }
    }
}
