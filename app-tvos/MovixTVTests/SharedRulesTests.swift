import Foundation
import Testing
@testable import MovixTV

/// Règles communes à toutes les plateformes : `tests/fixtures/vu.json`, à la racine du dépôt.
@MainActor
struct SharedRulesTests {
    private struct Rules: Decodable {
        struct Spot: Decodable { var season: Int; var episode: Int }
        struct Season: Decodable { var season: Int; var episodes: Int }
        struct Save: Decodable { var name: String; var position, duration: Double; var creditsStart: Double?; var ended: Bool; var saved: Double? }
        struct Mark: Decodable { var name: String; var before: Double?; var after, duration: Double; var historyDisabled, marks: Bool }
        struct Badge: Decodable { var name: String; var marked: Bool; var position, duration: Double?; var shown: Bool }
        struct Over: Decodable { var name: String; var position, duration: Double?; var marked, over: Bool }
        struct Next: Decodable { var name: String; var seasons: [Season]; var lastAired: Spot?; var season, episode: Int; var next: Spot? }
        var save: [Save]
        var mark: [Mark]
        struct Marks: Decodable { var name: String; var marks: [String: Bool]; var shown: Bool }
        var badge: [Badge]
        var marks: [Marks]
        var over: [Over]
        struct Unread: Decodable { var name, today: String; var airDate: String?; var offered: Bool }
        var next: [Next]
        var nextUnread: [Unread]
    }

    private let rules: Rules
    private let episode = PlayTarget(request: PlayRequest(type: .tv, tmdbId: 7, season: 1, episode: 1), title: "Série", episodeTitle: "Un")

    init() throws {
        let root = URL(filePath: #filePath).deletingLastPathComponent().deletingLastPathComponent().deletingLastPathComponent()
        rules = try JSONDecoder().decode(Rules.self, from: Data(contentsOf: root.appending(path: "tests/fixtures/vu.json")))
    }

    @Test func savedPosition() {
        for c in rules.save {
            #expect(Library.positionToSave(c.position, duration: c.duration, ended: c.ended, creditsStart: c.creditsStart) == c.saved, "\(c.name)")
        }
    }

    @Test func markOnlyWhenCrossingTheEnd() {
        for c in rules.mark {
            let store = LocalStore(fileURL: nil)
            store.set(Library.historyDisabledKey, String(c.historyDisabled))
            if let before = c.before { store.set(episode.progressKey, Library.encodeProgress(position: before, duration: c.duration)) }
            PlaybackSaver(store: store).save(episode, position: c.after, duration: c.duration, ended: false)
            #expect(Library.watchedEpisodes(store.values, 7).contains("S1E1") == c.marks, "\(c.name)")
        }
    }

    @Test func badgeFollowsTheMarkAlone() {
        for c in rules.badge {
            var values = ["watched_episodes_tv_7": "{\"S1E1\":\(c.marked)}"]
            if let p = c.position, let d = c.duration { values[episode.progressKey] = Library.encodeProgress(position: p, duration: d) }
            #expect(Library.watchedEpisodes(values, 7).contains("S1E1") == c.shown, "\(c.name)")
        }
    }

    @Test func oldMarksCount() throws {
        for c in rules.marks {
            let values = ["watched_episodes_tv_7": String(decoding: try JSONEncoder().encode(c.marks), as: UTF8.self)]
            #expect(Library.watchedEpisodes(values, 7).contains("S1E1") == c.shown, "\(c.name)")
        }
    }

    @Test func episodeIsOver() {
        for c in rules.over {
            let p = c.position.map { Progress(position: $0, duration: c.duration ?? 0, timestamp: "") }
            #expect(Library.isOver(p, marked: c.marked) == c.over, "\(c.name)")
        }
    }

    @Test func nextEpisode() {
        for c in rules.next {
            let counts = Dictionary(uniqueKeysWithValues: c.seasons.map { ($0.season, $0.episodes) })
            let next = Library.nextEpisode(counts, lastAired: c.lastAired.map { ($0.season, $0.episode) }, season: c.season, episode: c.episode)
            #expect(next.map { [$0.season, $0.episode] } == c.next.map { [$0.season, $0.episode] }, "\(c.name)")
        }
    }

    @Test func nextEpisodeWithoutTheShow() {
        for c in rules.nextUnread {
            // Aucune date dans le cas « dernier de la liste » : l'épisode 4 n'y est pas non plus.
            let list = (c.name.hasPrefix("Dernier") ? [3] : [3, 4]).map {
                Episode(number: $0, title: "", overview: "", stillPath: nil, runtime: nil, airDate: $0 == 4 ? c.airDate : "2026-12-01")
            }
            let next = Library.nextUnread(list, season: 1, episode: 3, today: c.today)
            #expect(next.map { [$0.season, $0.episode] } == (c.offered ? [1, 4] : nil), "\(c.name)")
        }
    }
}

/// Rangée « Reprendre » : `tests/fixtures/reprendre.json`. `readAt` : lecture de la rangée du serveur ; nil : pas de réponse.
struct SharedContinueTests {
    @Test func row() throws {
        let root = URL(filePath: #filePath).deletingLastPathComponent().deletingLastPathComponent().deletingLastPathComponent()
        let data = try Data(contentsOf: root.appending(path: "tests/fixtures/reprendre.json"))
        let rules = try #require(JSONSerialization.jsonObject(with: data) as? [String: [[String: Any]]])
        for c in try #require(rules["row"]) {
            let values = try #require(c["values"] as? [String: Any]).mapValues { value in
                String(decoding: try! JSONSerialization.data(withJSONObject: value, options: .fragmentsAllowed), as: UTF8.self)
            }
            let row = if let server = c["server"] as? [String], let readAt = c["readAt"] as? String {
                Library.continueWatching(values, server: server.map(entry), readAt: readAt)
            } else {
                Library.continueWatching(values)
            }
            #expect(row.map(\.key) == c["row"] as? [String], "\(c["name"] ?? "")")
        }
    }

    @Test func newerLocalPositionReplacesTheServerOne() {
        let values = ["progress_1": #"{"position":600,"duration":6000,"timestamp":"2026-12-10T10:00:00Z"}"#]
        func position(_ timestamp: String) -> Double? {
            var card = entry("progress_1")
            card.progress.timestamp = timestamp
            return Library.continueWatching(values, server: [card], readAt: "2026-12-11T00:00:00Z").first?.progress.position
        }
        #expect(position("2026-12-09T10:00:00.000Z") == 600)
        #expect(position("2026-12-10T12:00:00.000Z") == 100)
    }

    /// Carte du serveur, d'avant toutes les lectures des cas.
    private func entry(_ key: String) -> ContinueEntry {
        let numbers = key.split(whereSeparator: { !$0.isNumber }).compactMap { Int($0) }
        return ContinueEntry(key: key, id: numbers[0], type: numbers.count > 1 ? .tv : .movie, season: numbers.dropFirst().first, episode: numbers.dropFirst(2).first,
                             progress: Progress(position: 100, duration: 1000, timestamp: "2026-12-01T00:00:00Z"), meta: nil)
    }
}

/// Synchronisation commune aux télés : `tests/fixtures/synchro.json`. `pending` : clé en attente et valeur d'avant.
struct SharedSyncTests {
    private let rules: [String: [[String: Any]]]

    init() throws {
        let root = URL(filePath: #filePath).deletingLastPathComponent().deletingLastPathComponent().deletingLastPathComponent()
        let data = try Data(contentsOf: root.appending(path: "tests/fixtures/synchro.json"))
        rules = try #require(JSONSerialization.jsonObject(with: data) as? [String: [[String: Any]]])
    }

    private func text(_ value: Any?) -> String? {
        guard let value, !(value is NSNull) else { return nil }
        return (try? JSONSerialization.data(withJSONObject: value, options: [.sortedKeys, .fragmentsAllowed])).map { String(decoding: $0, as: UTF8.self) }
    }

    /// Même écriture pour deux JSON égaux.
    private func tidy(_ raw: String?) -> String? {
        raw.flatMap { text(try? JSONSerialization.jsonObject(with: Data($0.utf8), options: .fragmentsAllowed)) }
    }

    private func values(_ object: Any?) -> [String: String] {
        (object as? [String: Any] ?? [:]).compactMapValues(text)
    }

    @Test func merge() throws {
        for c in try #require(rules["merge"]) {
            let pending = c["pending"] as? [String: Any] ?? [:], expected = c["apply"] as? [String: Any] ?? [:]
            let r = SyncMerge.merge(local: values(c["local"]), remote: values(c["remote"]), pending: Set(pending.keys), base: values(pending))
            #expect(r.applyLocal.mapValues { tidy($0) } == expected.mapValues { text($0) }, "\(c["name"] ?? "")")
            #expect(r.push.sorted() == c["send"] as? [String], "\(c["name"] ?? "")")
        }
    }

    /// Ce que le serveur garde après l'envoi (`applySyncOperation`, `API/Mainapi/routes/sync.js`).
    private func applied(_ op: [String: Any], to stored: Any?) -> Any? {
        func same(_ a: Any, _ b: Any) -> Bool { text((a as? [String: Any])?["id"] ?? a) == text((b as? [String: Any])?["id"] ?? b) }
        let list = stored as? [Any] ?? []
        switch op["op"] as? String {
        case "arrayAdd": return op["value"].map { new in list.contains { same($0, new) } ? list : list + [new] }
        case "arrayRemove": return op["value"].map { old in list.filter { !same($0, old) } }
        case "objPatch":
            var object = stored as? [String: Any] ?? [:]
            let delta = op["delta"] as? [String: Any] ?? [:]
            for (name, value) in delta["set"] as? [String: Any] ?? [:] {
                guard let patch = (value as? [String: Any])?["__arrayPatch"] as? [String: Any] else { object[name] = value; continue }
                // Le serveur perd ici les éléments sans identifiant.
                var kept = (object[name] as? [Any] ?? []).filter { $0 is [String: Any] }
                for new in patch["add"] as? [Any] ?? [] {
                    if let i = kept.firstIndex(where: { same($0, new) }) { kept[i] = new } else { kept.append(new) }
                }
                object[name] = kept.filter { item in !(patch["remove"] as? [Any] ?? []).contains { same($0, item) } }
            }
            for name in delta["remove"] as? [String] ?? [] { object[name] = nil }
            return object
        default: return op["value"]
        }
    }

    @Test func ops() throws {
        for c in try #require(rules["ops"]) {
            let sent = SyncMerge.ops(key: try #require(c["key"] as? String), value: text(c["value"]), base: text(c["base"]))
            let after = sent.reduce(c["server"]) { applied($1.body, to: $0) }
            #expect(text(after) == text(c["after"]), "\(c["name"] ?? "")")
        }
    }
}

/// Temps regardé : `tests/fixtures/temps-regarde.json`.
@MainActor
struct SharedWatchedTimeTests {
    private let rules: [String: [[String: Any]]]

    init() throws {
        let root = URL(filePath: #filePath).deletingLastPathComponent().deletingLastPathComponent().deletingLastPathComponent()
        let data = try Data(contentsOf: root.appending(path: "tests/fixtures/temps-regarde.json"))
        rules = try #require(JSONSerialization.jsonObject(with: data) as? [String: [[String: Any]]])
    }

    private final class World {
        var clock = 0.0, network = true, collection = true
        var sent: [String] = []
    }

    @Test func tracker() async throws {
        for c in try #require(rules["tracker"]) {
            let world = World()
            let tracker = WrappedTracker<String>(now: { world.clock }, collects: { world.collection }, send: { target, seconds in
                if world.network { world.sent.append("\(target) \(seconds)") }
                return world.network
            })
            for step in try #require(c["steps"] as? [[String: Any]]) {
                let (name, value) = try #require(step.first)
                switch name {
                case "target": tracker.setTarget(value as? String)
                case "active": tracker.setActive(try #require(value as? Bool))
                case "visible": tracker.setVisible(try #require(value as? Bool))
                case "network": world.network = try #require(value as? Bool)
                case "collection": world.collection = try #require(value as? Bool)
                case "wait": world.clock += try #require(value as? Double)
                case "tick": await tracker.tick()
                default: Issue.record("étape inconnue : \(name)")
                }
                // Les envois partis à part finissent avant l'étape suivante.
                for _ in 0..<10 { await Task.yield() }
            }
            let expected: [[Any]] = try #require(c["sent"] as? [[Any]])
            #expect(world.sent == expected.map { "\($0[0]) \($0[1])" }, "\(c["name"] ?? "")")
        }
    }

    @Test func view() throws {
        for c in try #require(rules["view"]) {
            // Numérotation à décider : sans objet ici, l'Apple TV n'en propose qu'une.
            guard let expected = c["view"] as? [String: Any] else { continue }
            let request = PlayRequest(type: try #require(MediaType(rawValue: c["type"] as? String ?? "")), tmdbId: try #require(c["id"] as? Int),
                                      season: c["season"] as? Int, episode: c["episode"] as? Int, anime: c["anime"] as? Bool)
            let view = WrappedView(contentType: expected["contentType"] as? String ?? "", contentId: expected["contentId"] as? String ?? "",
                                   season: expected["seasonNumber"] as? Int, episode: expected["episodeNumber"] as? Int)
            #expect(WrappedView.of(request) == view, "\(c["name"] ?? "")")
        }
    }
}
