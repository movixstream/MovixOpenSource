import Foundation
import Testing
@testable import MovixTV

/// WatchParty : protocole du salon, horloge, et ce qu'il faut faire d'un écart.
struct PartyTests {
    @Test func messagesLoseTheirMarkup() {
        #expect(PartyMessage.plain("**Gras** et _penché_, `code`") == "Gras et penché, code")
        #expect(PartyMessage.plain("2 * 3 = 6") == "2 * 3 = 6")
    }

    @Test func codesComeAloneOrInALink() {
        #expect(PartyTicket.code(in: " ab2cd3 ") == "AB2CD3")
        #expect(PartyTicket.code(in: "https://movix.example/watchparty/join/AB2CD3") == "AB2CD3")
        #expect(PartyTicket.code(in: "https://movix.example/watchparty/join/AB2CD3?src=qr#chat") == "AB2CD3")
        #expect(PartyTicket.code(in: "AB2CD3?x=1") == "AB2CD3")
        #expect(PartyTicket.code(in: "AB2CD") == nil && PartyTicket.code(in: "https://movix.example/") == nil)
    }

    @Test func namesReadTheSameAsOnOtherPlatforms() {
        #expect(L10n.names(["Paul", "Léa"], in: .fr) == "Paul et Léa")
        #expect(L10n.names(["Paul", "Léa", "Noé"], in: .fr) == "Paul, Léa et Noé")
        #expect(L10n.names(["Paul", "Léa"], in: .en) == "Paul and Léa")
        #expect(L10n.names(["Paul", "Léa", "Noé"], in: .en) == "Paul, Léa and Noé")
    }

    @Test func packetsAreRead() {
        #expect(PartyPacket(#"0{"sid":"a","upgrades":[],"pingInterval":25000,"pingTimeout":20000}"#) == .open(silence: 45000, interval: 25000))
        #expect(PartyPacket("2") == .ping && PartyPacket("1") == .closed)
        #expect(PartyPacket(#"40/watchparty,{"sid":"me"}"#) == .joined(id: "me"))
        #expect(PartyPacket(#"44/watchparty,{"message":"non"}"#) == .refused)
        #expect(PartyPacket("43/watchparty,12[]") == .answer(12))
        #expect(PartyPacket(#"42/watchparty,["a:b",{"x":1}]"#) == .event(name: "a:b", payload: Data(#"{"x":1}"#.utf8)))
        #expect(PartyPacket(#"42/watchparty,["seul"]"#) == .event(name: "seul", payload: nil))
        #expect(PartyPacket("42/autre,[]") == nil && PartyPacket("") == nil && PartyPacket("42/watchparty,cassé") == nil)
    }

    @Test func packetsAreWritten() {
        #expect(PartyPacket.event("control:request", nil, answer: nil) == #"42/watchparty,["control:request"]"#)
        #expect(PartyPacket.event("chat:message", ["text": "a"], answer: 3) == #"42/watchparty,3["chat:message",{"text":"a"}]"#)
        #expect(PartyPacket.event("x", ["n": Double.nan], answer: nil) == nil)
    }

    @Test func theShortestTripSetsTheClock() {
        var clock = PartyClock()
        #expect(clock.offset == 0 && clock.trip == nil && !clock.calibrated)
        clock.add(sent: 1000, received: 1400, server: 6500)
        clock.add(sent: 2000, received: 2020, server: 7010)
        clock.add(sent: 3000, received: 3100, server: 8080)
        #expect(clock.offset == 5000 && clock.trip == 100 && clock.calibrated)
    }

    @Test func theRoomMovesOnByItself() {
        let state = PartyPlayback(isPlaying: true, position: 100, updatedAt: 10_000, playbackRate: 1.5)
        #expect(state.position(at: 12_000) == 103)
        // Ordre pas encore parti : la position n'avance pas.
        #expect(state.position(at: 9_000) == 100)
        #expect(PartyPlayback(isPlaying: false, position: 7, updatedAt: 0).position(at: 99_999) == 7)
    }

    @Test func fluidNeverStops() {
        #expect(PartySync.move(.fluid, drift: 0.3, roomRate: 1, correcting: false) == .rate(1, correcting: false))
        #expect(PartySync.move(.fluid, drift: 0.3, roomRate: 1, correcting: true) == .rate(1 + 0.3 * 0.06, correcting: true))
        #expect(PartySync.move(.fluid, drift: -4, roomRate: 1, correcting: false) == .rate(0.97, correcting: true))
        #expect(PartySync.move(.fluid, drift: 6, roomRate: 1, correcting: false) == .ask(1.03, correcting: true))
        // Classique, à l'arrêt : le seuil est plus serré.
        #expect(PartySync.move(.classic, drift: 0.8, roomRate: 1, correcting: false, roomPlaying: false) == .jump)
        // À 2×, dix secondes de vidéo en font cinq de retard.
        #expect(PartySync.move(.fluid, drift: 8, roomRate: 2, correcting: false) == .rate(2.06, correcting: true))
    }

    @Test func synchroWaitsForTheLast() {
        #expect(PartySync.move(.synchro, drift: 0.02, roomRate: 1, correcting: true) == .rate(1, correcting: false))
        #expect(PartySync.move(.synchro, drift: 0.5, roomRate: 1, correcting: false) == .rate(1.05, correcting: false))
        #expect(PartySync.move(.synchro, drift: 2, roomRate: 1, correcting: false) == .wait)
        #expect(PartySync.move(.synchro, drift: -2, roomRate: 1, correcting: false) == .hold)
        #expect(PartySync.move(.synchro, drift: 40, roomRate: 1, correcting: false) == .wait)
    }

    @Test func gesturesAreWhatTheRoomDidNotAskFor() {
        let playing = PartySync.Seen(at: 0, position: 50, playing: true, rate: 1)
        #expect(PartySync.gesture(playing, at: 250, position: 50.25, rate: 1) == nil)
        // Vidéo qui charge : elle avance moins, sans geste.
        #expect(PartySync.gesture(playing, at: 5000, position: 50, rate: 1) == nil)
        #expect(PartySync.gesture(playing, at: 250, position: 50.2, rate: 0) == .pause)
        #expect(PartySync.gesture(playing, at: 250, position: 60, rate: 1) == .seek)
        #expect(PartySync.gesture(playing, at: 250, position: 40, rate: 1) == .seek)
        #expect(PartySync.gesture(playing, at: 250, position: 50.3, rate: 1.5) == .speed(1.5))
        let paused = PartySync.Seen(at: 0, position: 50, playing: false, rate: 1)
        #expect(PartySync.gesture(paused, at: 9000, position: 50, rate: 0) == nil)
        #expect(PartySync.gesture(paused, at: 9000, position: 50, rate: 1) == .play)
        #expect(PartySync.gesture(paused, at: 9000, position: 52, rate: 0) == .seek)
    }

    @Test func theRoomNamesItsTitle() throws {
        func media(_ json: String) throws -> PartyMedia { try JSONDecoder().decode(PartyMedia.self, from: Data(json.utf8)) }
        let episode = try media(#"{"title":"A","mediaType":"tv","mediaId":"94997","seasonNumber":2,"episodeNumber":3,"isAnime":false}"#).request
        #expect(episode == PlayRequest(type: .tv, tmdbId: 94997, season: 2, episode: 3, anime: false))
        #expect(try media(#"{"title":"A","mediaType":"movie","mediaId":"27205","seasonNumber":null}"#).request == PlayRequest(type: .movie, tmdbId: 27205))
        #expect(try media(#"{"title":"A","mediaType":"movie","mediaId":null}"#).request == nil)
        var known = PlayRequest(type: .movie, tmdbId: 27205)
        known.imdbId = "tt1375666"
        #expect(known.sameTitle(as: PlayRequest(type: .movie, tmdbId: 27205)) && !known.sameTitle(as: PlayRequest(type: .tv, tmdbId: 27205)))
    }

    @Test func onlyOpenStreamsAreShared() throws {
        func source(_ url: String?, _ change: (inout PlaybackSource) -> Void = { _ in }) -> PlaybackSource {
            var s = PlaybackSource(provider: .swiftflux, label: "S", language: .vf, streamUrl: url)
            change(&s)
            return s
        }
        let target = PlayTarget(request: PlayRequest(type: .tv, tmdbId: 1, season: 1, episode: 4), title: "T")
        let shared = PartyShare.media(target, sources: [source("https://a/1.m3u8"), source("https://a/2.mp4") { $0.kind = .file }, source("https://a/3") { $0.headers = ["Referer": "x"] },
                                                        source("https://a/4") { $0.extracted = true }, source("https://a/5") { $0.provider = .vodix }, source(nil) { $0.onDemand = true }],
                                      current: source("https://a/2.mp4") { $0.kind = .file }, position: 12, page: "https://site/watch")
        let streams = try #require(shared["nexusSources"] as? [[String: String]])
        #expect(streams.map { $0["url"] } == ["https://a/2.mp4", "https://a/1.m3u8"] && streams.map { $0["type"] } == ["file", "hls"])
        #expect(shared["src"] as? String == "https://a/2.mp4" && shared["mediaId"] as? String == "1" && shared["episodeNumber"] as? Int == 4)
        #expect(PartyShare.media(target, sources: [], current: nil, position: 0, page: "https://site/watch")["src"] as? String == "https://site/watch")
    }
}

/// Cas communs aux télés : `tests/fixtures/watchparty-tv.json`, à la racine du dépôt.
struct SharedPartyTests {
    private struct Cases: Decodable {
        struct Move: Decodable { let name: String, mode: String, action: String, drift: Double, roomRate: Double, rate: Double }
        struct Jump: Decodable { let name: String, before: PartyPlayback?, after: PartyPlayback, jump: Bool }
        struct Gap: Decodable { let name: String, seconds: Double, text: String }
        struct Left: Decodable { let name: String, end: Double, now: Double, seconds: Int }
        struct Gesture: Decodable {
            struct Seen: Decodable { let at: Double, position: Double, playing: Bool, rate: Double }
            struct Expected: Decodable { let kind: String, rate: Double? }
            let name: String, seen: Seen, now: Double, position: Double, playing: Bool, rate: Double, gesture: Expected?
        }
        struct Code: Decodable { let name: String, typed: String, code: String? }
        struct Plain: Decodable { let name: String, text: String, plain: String }
        let move: [Move], roomJump: [Jump], gap: [Gap], length: [Gap], left: [Left], gesture: [Gesture], code: [Code], plain: [Plain]
    }

    private let cases: Cases
    private static let fixtures = URL(filePath: #filePath).deletingLastPathComponent().deletingLastPathComponent().deletingLastPathComponent().appending(path: "tests/fixtures")

    init() throws {
        cases = try JSONDecoder().decode(Cases.self, from: Data(contentsOf: Self.fixtures.appending(path: "watchparty-tv.json")))
    }

    @Test func messagesLoseTheirMarks() {
        for c in cases.plain { #expect(PartyMessage.plain(c.text) == c.plain, "\(c.name)") }
    }

    @Test func followingTheRoom() throws {
        for c in cases.move {
            let mode = try #require(PartyMode(rawValue: c.mode))
            let expected: String, rate: Double
            switch PartySync.move(mode, drift: c.drift, roomRate: c.roomRate, correcting: false) {
            case .rate(let value, _): (expected, rate) = ("rate", value)
            case .jump: (expected, rate) = ("jump", c.roomRate)
            case .ask(let value, _): (expected, rate) = ("ask", value)
            case .hold: (expected, rate) = ("hold", c.roomRate)
            case .wait: (expected, rate) = ("wait", c.roomRate)
            }
            #expect(expected == c.action && abs(rate - c.rate) < 1e-9, "\(c.name)")
        }
    }

    /// Règles du site : `tests/fixtures/watchpartySyncPolicy.json`.
    @Test func sitePolicy() throws {
        struct Policy: Decodable {
            struct Decide: Decodable {
                let name: String, mode: String, zone: String, drift: Double, rate: Double, roomRate: Double?
                let roomPlaying: Bool, localPlaying: Bool, correcting: Bool, correctingAfter: Bool
            }
            struct Sample: Decodable { let offsetMs: Double, rttMs: Double }
            struct Clock: Decodable { let name: String, samples: [Sample], offsetMs: Double, typicalRttMs: Double? }
            let decide: [Decide], clock: [Clock]
        }
        let policy = try JSONDecoder().decode(Policy.self, from: Data(contentsOf: Self.fixtures.appending(path: "watchpartySyncPolicy.json")))
        for c in policy.decide {
            let mode = try #require(PartyMode(rawValue: c.mode)), roomRate = c.roomRate ?? 1
            let zones: [String], rate: Double, after: Bool
            switch PartySync.move(mode, drift: c.drift, roomRate: roomRate, correcting: c.correcting, roomPlaying: c.roomPlaying, playing: c.localPlaying) {
            case .rate(let value, let corrects): (zones, rate, after) = (["sync", "rate"], value, corrects)
            case .ask(let value, let corrects): (zones, rate, after) = (["away"], value, corrects)
            case .wait: (zones, rate, after) = (["behind"], roomRate, false)
            case .hold: (zones, rate, after) = (["ahead"], roomRate, false)
            case .jump: (zones, rate, after) = ([], roomRate, false)
            }
            #expect(zones.contains(c.zone) && abs(rate - c.rate) < 1e-9 && after == c.correctingAfter, "\(c.name)")
        }
        for c in policy.clock {
            var clock = PartyClock()
            for s in c.samples { clock.add(sent: 1000, received: 1000 + s.rttMs, server: 1000 + s.offsetMs + s.rttMs / 2) }
            #expect(abs(clock.offset - c.offsetMs) < 1e-9 && clock.trip == c.typicalRttMs, "\(c.name)")
        }
    }

    @Test func jumpsAndGaps() {
        for c in cases.roomJump { #expect(PartySync.roomJump(from: c.before, to: c.after) == c.jump, "\(c.name)") }
        for c in cases.length { #expect(PartySync.gapText(c.seconds) == c.text, "\(c.name)") }
        for c in cases.left { #expect(PartySync.secondsLeft(until: c.end, now: c.now) == c.seconds, "\(c.name)") }
        for c in cases.gap { #expect(PartySync.gapText(c.seconds) == c.text, "\(c.name)") }
        #expect(PartySync.wholeGap(1e300) == 359_999 && PartySync.wholeGap(-.infinity) == -359_999 && PartySync.wholeGap(.nan) == nil)
        for c in cases.code { #expect(PartyTicket.code(in: c.typed) == c.code, "\(c.name)") }
    }

    @Test func gestures() {
        for c in cases.gesture {
            let seen = PartySync.Seen(at: c.seen.at, position: c.seen.position, playing: c.seen.playing, rate: c.seen.rate)
            let expected: PartySync.Gesture? = switch c.gesture?.kind {
            case "play": .play
            case "pause": .pause
            case "seek": .seek
            case "speed": .speed(c.gesture?.rate ?? 0)
            default: nil
            }
            #expect(PartySync.gesture(seen, at: c.now, position: c.position, rate: c.playing ? c.rate : 0) == expected, "\(c.name)")
        }
    }
}

/// Rattachée au faux serveur partagé : jamais en parallèle.
extension AccountApiTests {
    @Test func partiesHaveTheirOwnHost() async throws {
        StubMainApi.reset { _ in (200, #"{"success":true,"rooms":[{"id":"r","code":"AB2CD3","title":"Dune","participantCount":2,"maxParticipants":2,"seasonNumber":null},{"nope":1}]}"#) }
        let rooms = try await StubMainApi.api().publicParties()
        #expect(rooms.map(\.code) == ["AB2CD3"] && rooms[0].isFull)
        #expect(StubMainApi.received.first?.url.absoluteString == "https://watchparty.test.example/api/watchparty/public")

        StubMainApi.reset { _ in (200, #"{"success":true,"roomId":"r 1","roomCode":"AB2CD3","token":"t","nickname":"Léa & Tom"}"#) }
        let ticket = try await StubMainApi.api().joinParty(code: "AB2CD3", nickname: "Léa & Tom")
        // Entrer dans un salon ne dit rien du compte.
        #expect(StubMainApi.received.first?.headers["Authorization"] == nil)
        let socket = try #require(await StubMainApi.api().partySocketURL(ticket))
        #expect(socket.scheme == "wss" && socket.host() == "watchparty.test.example")
        #expect(URLComponents(url: socket, resolvingAgainstBaseURL: false)?.queryItems?.first { $0.name == "nickname" }?.value == "Léa & Tom")
    }
}
