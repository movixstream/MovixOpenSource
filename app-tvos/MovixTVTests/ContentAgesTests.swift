import Foundation
import Testing
@testable import MovixTV

/// Faux TMDB des âges : réponses, pannes, latence, requêtes reçues et
/// requêtes simultanées au plus.
nonisolated final class FakeAgeSource: @unchecked Sendable {
    private let lock = NSLock()
    private var _calls: [String] = []
    private var running = 0
    private var _maxRunning = 0
    var known: [String: Int?] = [:]
    var failing: Set<String> = []
    var latency: Duration = .zero

    var calls: [String] { lock.withLock { _calls } }
    var maxRunning: Int { lock.withLock { _maxRunning } }

    func fetch(_ type: MediaType, _ id: Int) async throws -> Int? {
        let key = "\(type.path):\(id)"
        let (fail, age) = lock.withLock { () -> (Bool, Int?) in
            _calls.append(key)
            running += 1
            _maxRunning = max(_maxRunning, running)
            return (failing.contains(key), known[key] ?? nil)
        }
        defer { lock.withLock { running -= 1 } }
        if latency > .zero { try await Task.sleep(for: latency) }
        if fail { throw URLError(.notConnectedToInternet) }
        return age
    }
}

/// Horloge réglable.
nonisolated final class TestClock: @unchecked Sendable {
    private let lock = NSLock()
    private var value = Date(timeIntervalSince1970: 1_800_000_000)
    var now: Date { lock.withLock { value } }
    func advance(hours: Double) { lock.withLock { value += hours * 3600 } }
}

/// Défaillances visées (comme `ContentAgesTest.kt`) : requêtes payées sans
/// restriction, titre non vérifié ou adulte montré à un mineur, âge demandé
/// deux fois, trop de requêtes à la fois, échec réseau gardé, expiration,
/// cache disque perdu d'un lancement à l'autre.
struct ContentAgesTests {
    let source = FakeAgeSource()
    let clock = TestClock()

    func ages(_ file: URL? = nil) -> ContentAges {
        let source = source, clock = clock
        return ContentAges(fetch: { try await source.fetch($0, $1) }, fileURL: file, now: { clock.now })
    }

    func movie(_ id: Int, adult: Bool = false) -> TitleRef { TitleRef(type: .movie, id: id, adult: adult) }

    func ids(_ a: ContentAges, _ items: [TitleRef], _ limit: Int) async -> [Int] {
        await a.keepAllowed(items, limit: limit) { $0 }.map(\.id)
    }

    func tempFile() -> URL {
        FileManager.default.temporaryDirectory.appendingPathComponent("ages-\(UUID().uuidString).txt")
    }

    @Test func noRestrictionMeansNoRequestAndSameList() async {
        let list = (1...5).map { movie($0) }
        #expect(await ages().keepAllowed(list, limit: 0) { $0 } == list)
        #expect(source.calls.isEmpty)
    }

    @Test func unverifiedTitleHiddenFromMinors() async {
        source.known = ["movie:1": 0, "movie:2": 16, "movie:3": nil]
        source.failing = ["movie:4"]
        let a = ages()
        let list = (1...4).map { movie($0) }
        #expect(await ids(a, list, 12) == [1])
        #expect(await ids(a, list, 16) == [1, 2])
        // 18 ans : sans classification (ou pas encore vérifiable), visible comme sur le site.
        #expect(await ids(a, list, 18) == [1, 2, 3, 4])
    }

    @Test func adultCountsAs18WithoutRequest() async {
        let a = ages()
        #expect(await ids(a, [movie(5, adult: true)], 16).isEmpty)
        #expect(await ids(a, [movie(5, adult: true)], 18) == [5])
        #expect(source.calls.isEmpty)
    }

    @Test func keepsOrderAndDuplicates() async {
        source.known = ["movie:1": 0, "movie:2": 18, "movie:3": 7]
        let a = ages()
        #expect(await ids(a, [movie(3), movie(2), movie(1), movie(3)], 12) == [3, 1, 3])
        #expect(source.calls.count == 3)
    }

    @Test func eachAgeRequestedOnceEvenConcurrently() async {
        source.latency = .milliseconds(50)
        for i in 1...8 { source.known["movie:\(i)"] = 0 }
        let a = ages()
        // Deux rangées chargées en même temps qui partagent des titres.
        let firstList = (1...6).map { movie($0) }, secondList = (3...8).map { movie($0) }
        async let first = a.keepAllowed(firstList, limit: 12) { $0 }
        async let second = a.keepAllowed(secondList, limit: 12) { $0 }
        _ = await (first, second)
        #expect(source.calls.sorted() == (1...8).map { "movie:\($0)" }.sorted())
        _ = await ids(a, (1...8).map { movie($0) }, 7)
        #expect(source.calls.count == 8)
    }

    @Test func atMostSixRequestsAtOnce() async {
        source.latency = .milliseconds(30)
        for i in 1...30 { source.known["movie:\(i)"] = 0 }
        _ = await ids(ages(), (1...30).map { movie($0) }, 12)
        #expect(source.calls.count == 30)
        #expect(source.maxRunning <= 6)
        #expect(source.maxRunning > 1)
    }

    @Test func networkFailureIsNotKept() async {
        source.failing = ["movie:4"]
        let a = ages()
        #expect(await ids(a, [movie(4)], 12).isEmpty)
        source.failing = []
        source.known["movie:4"] = 0
        #expect(await ids(a, [movie(4)], 12) == [4])
        #expect(source.calls == ["movie:4", "movie:4"])
    }

    @Test func unknownExpiresAfterADayVerifiedAfterAMonth() async {
        source.known = ["movie:1": 12, "movie:2": nil]
        let a = ages()
        let list = [movie(1), movie(2)]
        _ = await ids(a, list, 18)
        #expect(source.calls.count == 2)
        clock.advance(hours: 25)
        _ = await ids(a, list, 18)
        // Les deux premières requêtes partent ensemble : leur ordre varie.
        #expect(source.calls.count == 3)
        #expect(source.calls.last == "movie:2")
        clock.advance(hours: 30 * 24)
        _ = await ids(a, list, 18)
        #expect(source.calls.count == 5)
        #expect(Set(source.calls.suffix(2)) == ["movie:1", "movie:2"])
    }

    @Test func learnedAgeAvoidsRequest() async {
        let a = ages()
        await a.learn(type: .movie, id: 7, age: 16)
        await a.learn(type: .tv, id: 7, age: 0)
        #expect(await ids(a, [movie(7)], 12).isEmpty)
        #expect(await ids(a, [TitleRef(type: .tv, id: 7)], 12) == [7])
        #expect(source.calls.isEmpty)
    }

    @Test func checkDistinguishesUnknownAndUnreachable() async {
        source.known = ["tv:3": nil, "movie:9": 12]
        source.failing = ["movie:4"]
        let a = ages()
        #expect(await a.age(type: .movie, id: 9) == .known(12))
        #expect(await a.age(type: .tv, id: 3) == .known(nil))
        #expect(await a.age(type: .movie, id: 4) == .unreachable)
    }

    @Test func agesKeptOnDiskBetweenLaunches() async {
        let file = tempFile()
        defer { try? FileManager.default.removeItem(at: file) }
        source.known = ["movie:1": 12, "movie:2": nil, "tv:3": 0]
        let list = [movie(1), movie(2), TitleRef(type: .tv, id: 3)]
        let first = ages(file)
        _ = await first.keepAllowed(list, limit: 18) { $0 }
        await first.save()
        #expect(source.calls.count == 3)

        // Nouveau lancement : rien n'est redemandé.
        _ = await ages(file).keepAllowed(list, limit: 18) { $0 }
        #expect(source.calls.count == 3)

        // Un jour plus tard : seul l'inconnu est redemandé.
        clock.advance(hours: 25)
        _ = await ages(file).keepAllowed(list, limit: 18) { $0 }
        #expect(Array(source.calls.dropFirst(3)) == ["movie:2"])
    }

    @Test func savedFileKeepsAgesAlreadyOnDisk() async throws {
        let file = tempFile()
        defer { try? FileManager.default.removeItem(at: file) }
        let at = clock.now
        try ContentAges.encode(["movie:50": .init(age: 7, at: at)]).write(to: file, atomically: true, encoding: .utf8)
        source.known = ["movie:1": 12]
        let a = ages(file)
        await a.learn(type: .tv, id: 9, age: 16)
        _ = await a.age(type: .movie, id: 1)
        await a.save()
        let saved = ContentAges.decode(try String(contentsOf: file, encoding: .utf8), now: clock.now)
        #expect(saved["movie:50"]?.age == 7)
        #expect(saved["movie:1"]?.age == 12)
        // Un âge appris d'une fiche part avec l'écriture suivante.
        #expect(saved["tv:9"]?.age == 16)
    }

    @Test func damagedFileIgnored() async throws {
        let file = tempFile()
        defer { try? FileManager.default.removeItem(at: file) }
        try "n'importe quoi\nmovie:x 12 1\nmovie:1 abc 1\n".write(to: file, atomically: true, encoding: .utf8)
        source.known = ["movie:1": 0]
        #expect(await ids(ages(file), [movie(1)], 12) == [1])
        #expect(source.calls == ["movie:1"])
    }

    @Test func encodeDecodeRoundTripAndTolerance() {
        let now = clock.now
        let entries: [String: ContentAges.Entry] = [
            "movie:603": .init(age: 12, at: now - 3600),
            "tv:1399": .init(age: nil, at: now - 7200),
            "movie:1": .init(age: 0, at: now - 40 * 24 * 3600),
            "tv:2": .init(age: nil, at: now - 30 * 3600),
        ]
        let text = ContentAges.encode(entries)
        #expect(text.hasPrefix("v1\n"))
        #expect(text.contains("movie:603 12 "))
        #expect(text.contains("tv:1399 - "))
        let decoded = ContentAges.decode(text, now: now)
        // Périmés écartés : vérifié de plus de 30 jours, inconnu de plus d'un jour.
        #expect(Set(decoded.keys) == ["movie:603", "tv:1399"])
        #expect(decoded["movie:603"]?.age == 12)
        #expect(decoded["tv:1399"]?.age == nil)
        #expect(ContentAges.decode("v2\nmovie:1 12 \(Int(now.timeIntervalSince1970 * 1000))\n", now: now).isEmpty)
        let lines = "v1\nmovie:1 12\nanime:3 12 1\nmovie:4 12 nope\nmovie:5 7 \(Int(now.timeIntervalSince1970 * 1000))\n"
        #expect(Array(ContentAges.decode(lines, now: now).keys) == ["movie:5"])
    }

    @Test func encodeKeepsMostRecentFirstAndCaps() {
        let now = clock.now
        var entries: [String: ContentAges.Entry] = [:]
        for i in 0..<(ContentAges.maxSaved + 10) {
            entries["movie:\(i)"] = .init(age: 0, at: now - Double(i))
        }
        let lines = ContentAges.encode(entries).split(separator: "\n")
        #expect(lines.count == ContentAges.maxSaved + 1)
        #expect(lines[1].hasPrefix("movie:0 "))
    }

    @Test func freshness() {
        let now = clock.now
        #expect(ContentAges.isFresh(age: 12, at: now - 29 * 24 * 3600, now: now))
        #expect(!ContentAges.isFresh(age: 12, at: now - 31 * 24 * 3600, now: now))
        #expect(ContentAges.isFresh(age: nil, at: now - 23 * 3600, now: now))
        #expect(!ContentAges.isFresh(age: nil, at: now - 25 * 3600, now: now))
    }
}

/// Âge lu dans la fiche TMDB complète.
struct DetailsAgeTests {
    func decode(_ json: String) throws -> TmdbDetails {
        try JSONDecoder().decode(TmdbDetails.self, from: Data(json.utf8))
    }

    @Test func movieUsesTheatricalReleaseFirst() throws {
        let details = try decode("""
            {"id":1,"title":"Film","release_dates":{"results":[
              {"iso_3166_1":"US","release_dates":[{"certification":"R","type":3}]},
              {"iso_3166_1":"FR","release_dates":[
                {"certification":"","type":1},
                {"certification":"16","type":4},
                {"certification":"12","type":3}]}]}}
            """)
        #expect(details.toDetails(type: .movie).age == 12)
    }

    @Test func movieFallsBackToOtherCountries() throws {
        let details = try decode("""
            {"id":2,"title":"Film","release_dates":{"results":[
              {"iso_3166_1":"DE","release_dates":[{"certification":"16","type":3}]},
              {"iso_3166_1":"FR","release_dates":[{"certification":"","type":3}]},
              {"iso_3166_1":"US","release_dates":[{"certification":"PG-13","type":3}]}]}}
            """)
        #expect(details.toDetails(type: .movie).age == 13)
    }

    @Test func seriesUsesContentRatings() throws {
        let details = try decode("""
            {"id":3,"name":"Série","content_ratings":{"results":[
              {"iso_3166_1":"US","rating":"TV-MA"},{"iso_3166_1":"FR","rating":"16"}]}}
            """)
        let mapped = details.toDetails(type: .tv)
        #expect(mapped.age == 16)
        #expect(mapped.certification == "16")
    }

    @Test func adultFlagMeansEighteen() throws {
        #expect(try decode(#"{"id":6,"title":"Film","adult":true}"#).toDetails(type: .movie).age == 18)
    }

    @Test func noClassificationMeansNil() throws {
        #expect(try decode(#"{"id":4,"title":"Film"}"#).toDetails(type: .movie).age == nil)
        #expect(try decode(#"{"id":5,"name":"S","content_ratings":{"results":[{"iso_3166_1":"FR","rating":"??"}]}}"#)
            .toDetails(type: .tv).age == nil)
    }
}
