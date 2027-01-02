import CryptoKit
import Foundation
import Testing
@testable import MovixTV

/// Faux serveurs Movix (`api.sources.test`) et Vodix (`vodix.test`) : réponses
/// choisies par `handler`, requêtes gardées.
nonisolated final class SourcesStubServer: URLProtocol, @unchecked Sendable {
    struct Recorded: Sendable {
        var method: String
        var url: URL
        var headers: [String: String]
        var body: Data

        var path: String { url.path() }
        func query(_ name: String) -> String? {
            URLComponents(url: url, resolvingAgainstBaseURL: false)?.queryItems?.first { $0.name == name }?.value
        }
        func header(_ name: String) -> String? {
            headers.first { $0.key.caseInsensitiveCompare(name) == .orderedSame }?.value
        }
    }

    /// Réponse : code et corps, ou `nil` pour une panne réseau.
    typealias Handler = @Sendable (Recorded) -> (Int, String)?

    nonisolated(unsafe) private static var handler: Handler = { _ in (404, "{}") }
    nonisolated(unsafe) private static var log: [Recorded] = []
    private static let lock = NSLock()

    static func reset(_ handler: @escaping Handler) {
        lock.withLock {
            self.handler = handler
            log = []
        }
    }

    static var requests: [Recorded] { lock.withLock { log } }

    static func session() -> URLSession {
        let config = URLSessionConfiguration.ephemeral
        config.protocolClasses = [SourcesStubServer.self]
        return URLSession(configuration: config)
    }

    /// Main API sur le faux hôte, sans recherche d'adresse.
    static func api(session: URLSession = session()) -> MovixApi {
        let defaults = UserDefaults(suiteName: "movix.tests.sources.\(UUID().uuidString)")!
        defaults.set("api.sources.test", forKey: "movix_tv_api_host")
        return MovixApi(session: session, hosts: ApiHostResolver(defaults: defaults, official: ["sources.test"]))
    }

    override class func canInit(with request: URLRequest) -> Bool {
        ["api.sources.test", "vodix.test"].contains(request.url?.host() ?? "")
    }

    override class func canonicalRequest(for request: URLRequest) -> URLRequest { request }

    override func startLoading() {
        let url = request.url!
        var data = request.httpBody ?? Data()
        if data.isEmpty, let stream = request.httpBodyStream {
            stream.open()
            var buffer = [UInt8](repeating: 0, count: 4096)
            while stream.hasBytesAvailable {
                let n = stream.read(&buffer, maxLength: buffer.count)
                if n <= 0 { break }
                data.append(buffer, count: n)
            }
            stream.close()
        }
        let recorded = Recorded(method: request.httpMethod ?? "GET", url: url, headers: request.allHTTPHeaderFields ?? [:], body: data)
        let reply = Self.lock.withLock {
            Self.log.append(recorded)
            return Self.handler
        }(recorded)
        guard let (code, body) = reply else {
            client?.urlProtocol(self, didFailWithError: URLError(.notConnectedToInternet))
            return
        }
        client?.urlProtocol(self, didReceive: HTTPURLResponse(url: url, statusCode: code, httpVersion: nil, headerFields: nil)!,
                            cacheStoragePolicy: .notAllowed)
        client?.urlProtocol(self, didLoad: Data(body.utf8))
        client?.urlProtocolDidFinishLoading(self)
    }

    override func stopLoading() {}
}

/// Tous les essais partagent le faux serveur : un seul à la fois.
@Suite(.serialized)
struct MovixSourcesTests {

    // MARK: MovixApi

    @Suite struct Api {
        @Test func plainListIsAskedOnceWithoutResolveNorKey() async throws {
            SourcesStubServer.reset { _ in (200, #"{"plain":true}"#) }
            let body = try await SourcesStubServer.api().getSource(path: "api/wiflix/tv/1/1", query: ["episode": "3"])
            #expect(body?.body == #"{"plain":true}"#)
            let requests = SourcesStubServer.requests
            #expect(requests.count == 1)
            #expect(requests[0].path == "/api/wiflix/tv/1/1")
            #expect(requests[0].query("episode") == "3")
            #expect(requests[0].query("resolve") == nil)
            #expect(requests[0].header("x-access-key") == nil)
            #expect(requests[0].header("Origin") == nil)
            #expect(requests[0].header("Referer") == nil)
        }

        @Test func keyIsSentWhenGiven() async throws {
            SourcesStubServer.reset { _ in (200, "{}") }
            _ = try await SourcesStubServer.api().getSource(path: "api/purstream/movie/1/stream", vipKey: "VIP-x")
            let request = try #require(SourcesStubServer.requests.first)
            #expect(request.header("x-access-key") == "VIP-x")
            #expect(request.query("resolve") == nil)
        }

        @Test func absentAndPendingAnswersAreToldApart() async throws {
            SourcesStubServer.reset { r in
                switch r.path {
                case "/api/fstream/movie/1": (404, "{}")
                case "/api/kisskh/movie/1": (202, "{}")
                case "/api/x/502": (502, "{}")
                case "/api/x/204": (204, "")
                default: (500, "{}")
                }
            }
            let api = SourcesStubServer.api()
            #expect(try await api.getSource(path: "api/fstream/movie/1") == nil)
            #expect(try await api.getSource(path: "api/kisskh/movie/1")?.pending == true)
            #expect(try await api.getSource(path: "api/x/502") == nil)
            #expect(try await api.getSource(path: "api/x/204") == nil)
            await #expect(throws: MovixApiError.http(500)) { try await api.getSource(path: "api/x/500") }
        }

        @Test func segmentsCarryDurationSeasonAndEpisode() async throws {
            SourcesStubServer.reset { _ in (200, #"{"intro":[0,60]}"#) }
            let body = await SourcesStubServer.api().segments(type: "tv", tmdbId: 7, durationSec: 2600, season: 2, episode: 5)
            #expect(body == #"{"intro":[0,60]}"#)
            let request = try #require(SourcesStubServer.requests.first)
            #expect(request.path == "/api/segments/tv/7")
            #expect(request.query("duration") == "2600")
            #expect(request.query("season") == "2")
            #expect(request.query("episode") == "5")
            SourcesStubServer.reset { _ in (404, "{}") }
            #expect(await SourcesStubServer.api().segments(type: "movie", tmdbId: 1, durationSec: 10, season: nil, episode: nil) == nil)
        }
    }

    // MARK: VipManager

    @MainActor
    @Suite struct Vip {
        @Test func submitSendsHeaderWithoutOriginAndStoresKey() async throws {
            SourcesStubServer.reset { _ in (200, #"{"vip":true,"expiresAt":"2027-01-01T00:00:00.000Z","duration":"1y","reason":null}"#) }
            let store = MemoryVipStore()
            let vip = VipManager(api: SourcesStubServer.api(), store: store)
            #expect(await vip.submit("  VIP-abc ") == .ok)
            let request = try #require(SourcesStubServer.requests.first)
            #expect(request.path == "/api/check-vip")
            #expect(request.header("x-access-key") == "VIP-abc")
            #expect(request.header("Origin") == nil)
            #expect(request.header("Referer") == nil)
            #expect(store.load() == "VIP-abc")
            #expect(vip.state.vip)
            #expect(vip.state.checked)
            #expect(vip.state.expiresAt == "2027-01-01T00:00:00.000Z")
            #expect(vip.activeKey == "VIP-abc")
        }

        /// Même cas qu'Android TV et LG : « l » tapé pour « I ».
        @Test func mistypedKeyIsCorrectedByTheServer() async {
            let answer: SourcesStubServer.Handler = { r in
                if r.path == "/api/verify-access-code" { return (200, #"{"success":true,"data":{"key":"VIP-ESSAI"}}"#) }
                return (200, r.header("x-access-key") == "VIP-ESSAI" ? #"{"vip":true}"# : #"{"vip":false,"reason":null}"#)
            }
            SourcesStubServer.reset(answer)
            let store = MemoryVipStore()
            #expect(await VipManager(api: SourcesStubServer.api(), store: store).submit("VIP-ESSAl", typed: true) == .ok)
            #expect(store.load() == "VIP-ESSAI")
            #expect(SourcesStubServer.requests.map(\.path) == ["/api/check-vip", "/api/verify-access-code", "/api/check-vip"])

            // Clé lue dans le profil : la route aux essais comptés n'est pas appelée.
            SourcesStubServer.reset(answer)
            #expect(await VipManager(api: SourcesStubServer.api(), store: MemoryVipStore()).submit("VIP-ESSAl") == .invalid)
            #expect(SourcesStubServer.requests.map(\.path) == ["/api/check-vip"])
        }

        @Test func mistypedKeyNotFoundOrExpiredKeepsItsMessage() async {
            SourcesStubServer.reset { r in r.path == "/api/verify-access-code" ? (404, #"{"success":false}"#) : (200, #"{"vip":false}"#) }
            #expect(await VipManager(api: SourcesStubServer.api(), store: MemoryVipStore()).submit("VIP-x", typed: true) == .invalid)
            SourcesStubServer.reset { _ in (200, #"{"vip":false,"reason":"key_expired"}"#) }
            #expect(await VipManager(api: SourcesStubServer.api(), store: MemoryVipStore()).submit("VIP-x", typed: true) == .expired)
            #expect(SourcesStubServer.requests.count == 1)
        }

        @Test func invalidKeyIsNotStored() async {
            SourcesStubServer.reset { _ in (200, #"{"vip":false,"expiresAt":null,"duration":null,"reason":null}"#) }
            let store = MemoryVipStore()
            let vip = VipManager(api: SourcesStubServer.api(), store: store)
            #expect(await vip.submit("VIP-bad") == .invalid)
            #expect(await vip.submit("   ") == .invalid)
            #expect(store.load() == nil)
        }

        @Test func refreshWithVipFalseClearsKey() async {
            SourcesStubServer.reset { _ in (200, #"{"vip":false,"reason":"expired"}"#) }
            let store = MemoryVipStore("VIP-old")
            let vip = VipManager(api: SourcesStubServer.api(), store: store)
            vip.restore()
            #expect(vip.state.vip)
            await vip.refresh()
            #expect(store.load() == nil)
            #expect(!vip.state.vip)
            #expect(vip.activeKey == nil)
        }

        @Test func networkErrorKeepsState() async {
            SourcesStubServer.reset { _ in nil }
            let store = MemoryVipStore("VIP-old")
            let vip = VipManager(api: SourcesStubServer.api(), store: store)
            vip.restore()
            await vip.refresh()
            #expect(store.load() == "VIP-old")
            #expect(vip.state.vip)
            #expect(await vip.submit("VIP-new") == .network)
            #expect(store.load() == "VIP-old")
        }

        @Test func serverErrorKeepsState() async {
            SourcesStubServer.reset { _ in (500, #"{"vip":false,"error":"Erreur interne"}"#) }
            let store = MemoryVipStore("VIP-old")
            let vip = VipManager(api: SourcesStubServer.api(), store: store)
            vip.restore()
            await vip.refresh()
            #expect(store.load() == "VIP-old")
            #expect(vip.state.vip)
            // Pas confirmée : la télé ne la recopie pas dans le compte.
            #expect(!vip.state.checked)
        }

        @Test func checkStartedBeforeRemovalDoesNotBringTheKeyBack() async {
            SourcesStubServer.reset { _ in (200, #"{"vip":true,"expiresAt":null}"#) }
            let store = MemoryVipStore("VIP-old")
            let vip = VipManager(api: SourcesStubServer.api(), store: store)
            vip.restore()
            let refresh = Task { await vip.refresh() }
            let submit = Task { await vip.submit("VIP-compte") }
            // Les deux vérifications sont parties ; le retrait passe avant leurs réponses.
            await Task.yield()
            vip.clear()
            await refresh.value
            #expect(await submit.value == .invalid)
            #expect(vip.state == VipState())
            #expect(store.load() == nil)
        }

        @Test func refusalTellsTheReasonOfTheServer() async {
            for (body, expected) in [(#"{"vip":false,"reason":"key_expired"}"#, VipSubmitResult.expired),
                                     (#"{"vip":false,"reason":"key_inactive"}"#, .inactive), (#"{"vip":false}"#, .invalid)] {
                SourcesStubServer.reset { _ in (200, body) }
                #expect(await VipManager(api: SourcesStubServer.api(), store: MemoryVipStore()).submit("VIP-x") == expected)
            }
            SourcesStubServer.reset { _ in (503, "{}") }
            #expect(await VipManager(api: SourcesStubServer.api(), store: MemoryVipStore()).submit("VIP-x") == .unavailable)
        }

        @Test func aKeyRefusedLaterIsSaid() async {
            SourcesStubServer.reset { _ in (200, #"{"vip":false,"reason":"key_expired"}"#) }
            let vip = VipManager(api: SourcesStubServer.api(), store: MemoryVipStore("VIP-old"))
            vip.restore()
            await vip.refresh()
            #expect(vip.refused && vip.state == VipState())
            vip.clear()
            #expect(!vip.refused)
        }

        @Test func endDateIsReadAsTextSecondsOrMilliseconds() {
            let day = Date(timeIntervalSince1970: 1_800_000_000)
            for raw in ["1800000000", "1800000000000", "2027-01-15T08:00:00.000Z", "2027-01-15T08:00:00Z"] {
                #expect(VipState(expiresAt: raw).expiry == day, "\(raw)")
            }
            #expect(VipState().expiry == nil && VipState(expiresAt: "never").expiry == nil)
            let sent = VipProfileRule.shareOps(VipState(key: "VIP-x", vip: true, expiresAt: "1800000000", checked: true))
            #expect(sent.contains(SyncOp(key: "access_code_expires", value: "2027-01-15T08:00:00Z")))
        }

        /// Une clé recopiée avec des espaces ou des guillemets reste la même clé.
        @Test func aTypedKeyIsCleaned() {
            #expect(VipProfileRule.typed(" \"VIP-a_1 é\"\n") == "VIP-a_1")
        }

        /// « Supprimer la clé » : la synchro suivante ne la ramène pas, elle la retire du profil.
        @Test func aRemovedKeyDoesNotComeBackFromTheProfile() {
            #expect(VipProfileRule.action(tv: VipState(), profileKey: "VIP-x", removed: "VIP-x") == .erase)
            #expect(VipProfileRule.action(tv: VipState(), profileKey: "VIP-y", removed: "VIP-x") == .importKey)
            #expect(VipProfileRule.action(tv: VipState(), profileKey: nil, removed: "VIP-x") == .none)
            #expect(VipProfileRule.removeOps.allSatisfy { $0.change == .remove } && VipProfileRule.removeOps.count == 3)
        }

        @Test func keyIsConfirmedOnlyAfterTheServerSaysVip() async {
            SourcesStubServer.reset { _ in (200, #"{"vip":true,"expiresAt":null}"#) }
            let vip = VipManager(api: SourcesStubServer.api(), store: MemoryVipStore("VIP-old"))
            vip.restore()
            #expect(!vip.state.checked)
            await vip.refresh()
            #expect(vip.state.checked)
            #expect(vip.state.expiresAt == nil)
        }
    }

    // MARK: MiamMiam (VoltaFlux)

    @Suite struct VoltaFlux {
        @Test func resolvePostsTheEpisodeAndCleanDeviceId() async throws {
            SourcesStubServer.reset { _ in (200, #"{"success":true,"url":"https://cdn.example/p/v2.x","expire_le":1798377500795,"quality":"1080p","label":"1080p"}"#) }
            let client = VoltaFluxClient(api: SourcesStubServer.api())
            let stream = try #require(await client.resolve(tmdbId: 7, season: 2, episode: 5, deviceId: "abc def/é-1"))
            #expect(stream.url == "https://cdn.example/p/v2.x")
            #expect(stream.quality == "1080p")
            #expect(stream.expiresAt == Date(timeIntervalSince1970: 1798377500.795))
            let request = try #require(SourcesStubServer.requests.first)
            #expect(request.method == "POST")
            #expect(request.path == "/api/voltaflux/tv/resolve")
            let body = try #require(try JSONSerialization.jsonObject(with: request.body) as? [String: Any])
            #expect(body["kind"] as? String == "tv")
            #expect(body["tmdbId"] as? Int == 7)
            #expect(body["season"] as? Int == 2)
            #expect(body["episode"] as? Int == 5)
            #expect(body["deviceId"] as? String == "abcdef-1")
        }

        @Test func refusalOrMissingUrlGivesNothing() async {
            SourcesStubServer.reset { _ in (429, #"{"error":"trop","reessayer":30}"#) }
            #expect(await VoltaFluxClient(api: SourcesStubServer.api()).resolve(tmdbId: 1, season: nil, episode: nil, deviceId: "d") == nil)
            SourcesStubServer.reset { _ in (200, #"{"success":true,"url":"javascript:x"}"#) }
            #expect(await VoltaFluxClient(api: SourcesStubServer.api()).resolve(tmdbId: 1, season: nil, episode: nil, deviceId: "d") == nil)
        }

        @Test func movieSendsNoSeason() async throws {
            SourcesStubServer.reset { _ in (200, #"{"url":"https://cdn.example/x"}"#) }
            _ = await VoltaFluxClient(api: SourcesStubServer.api()).resolve(tmdbId: 42, season: nil, episode: 3, deviceId: "d")
            let body = try #require(try JSONSerialization.jsonObject(with: SourcesStubServer.requests[0].body) as? [String: Any])
            #expect(body["kind"] as? String == "movie")
            #expect(body["season"] == nil)
            #expect(body["episode"] == nil)
        }

        @Test func deviceIdIsCleaned() {
            #expect(VoltaFluxClient.cleanDeviceId("a.b:c_d-e f/g") == "a.b:c_d-efg")
            #expect(VoltaFluxClient.cleanDeviceId(String(repeating: "x", count: 80)).count == 64)
        }
    }

    // MARK: Vodix

    @Suite struct Vodix {
        nonisolated static let gate = #"{"challenge":"c","bits":0,"url":"/e/abcd1234/source"}"#

        /// Fausse Main API et faux Vodix avec une vidéo (`abcd1234`) ; `challenge`
        /// choisit la réponse au défi selon le numéro de l'essai.
        static func vodix(challenge: @escaping @Sendable (Int) -> (Int, String)) -> VodixSources {
            let attempts = Counter()
            SourcesStubServer.reset { r in
                switch r.path {
                case "/api/vodix/movie/42":
                    return (200, #"{"success":true,"base":"https://vodix.test/","sources":[{"code":"abcd1234","quality":"1080p","language":"MULTI","label":""}]}"#)
                case "/e/abcd1234/challenge":
                    return challenge(attempts.next())
                case "/e/abcd1234/source":
                    return (200, #"{"url":"/media/x/index.m3u8"}"#)
                case "/media/x/subtitles.json":
                    return (200, #"[{"language":"fre","url":"sub-1.vtt"}]"#)
                default:
                    return (404, "{}")
                }
            }
            let session = SourcesStubServer.session()
            return VodixSources(api: SourcesStubServer.api(session: session), session: session)
        }

        static var challenges: Int { SourcesStubServer.requests.filter { $0.path == "/e/abcd1234/challenge" }.count }

        @Test func passingServerErrorIsRetriedOnce() async throws {
            let vodix = Self.vodix { n in n == 1 ? (503, "{}") : (200, Self.gate) }
            let sources = await vodix.load(PlayRequest(type: .movie, tmdbId: 42))
            #expect(sources.map(\.label) == ["Vodix 1080p MULTI"])
            let source = try #require(sources.first)
            #expect(source.streamUrl == "https://vodix.test/media/x/index.m3u8")
            #expect(source.headers == VodixSources.playHeaders)
            #expect(source.language == .vf)
            #expect(source.shownLang == "MULTI")
            #expect(source.subtitles.map(\.url) == ["https://vodix.test/media/x/sub-1.vtt"])
            #expect(Self.challenges == 2)
            // Défi et échange avec l'Origin d'un domaine Movix ; la Main API sans.
            for r in SourcesStubServer.requests {
                if r.path.hasPrefix("/e/") { #expect(r.header("Origin") == VodixSources.siteOrigin) }
                if r.path.hasPrefix("/api/") { #expect(r.header("Origin") == nil && r.header("Referer") == nil) }
                if r.path.hasSuffix(".json") { #expect(r.header("Referer") == "\(VodixSources.siteOrigin)/") }
            }
            let exchange = try #require(SourcesStubServer.requests.first { $0.path == "/e/abcd1234/source" })
            let body = try #require(try JSONSerialization.jsonObject(with: exchange.body) as? [String: String])
            #expect(body == ["challenge": "c", "nonce": "0"])
        }

        @Test func clearRefusalIsNotRetried() async {
            let vodix = Self.vodix { _ in (403, "{}") }
            #expect(await vodix.load(PlayRequest(type: .movie, tmdbId: 42)).isEmpty)
            #expect(Self.challenges == 1)
        }

        @Test func secondFailureDropsTheVideoWithoutAThirdTry() async {
            let vodix = Self.vodix { _ in (502, "{}") }
            #expect(await vodix.load(PlayRequest(type: .movie, tmdbId: 42)).isEmpty)
            #expect(Self.challenges == 2)
        }

        @Test func animeModeAsksNothing() async {
            let vodix = Self.vodix { _ in (200, Self.gate) }
            #expect(await vodix.load(PlayRequest(type: .tv, tmdbId: 42, season: 1, episode: 1, anime: true)).isEmpty)
            #expect(SourcesStubServer.requests.isEmpty)
        }

        @Test func solvedNonceStartsWithTheAskedZeroBits() async throws {
            let challenge = "tp6crs.ac705f9bc114f8ed.a24CCoJ8OKbpGeAlvm6v_A"
            let nonce = try await VodixSources.solve(challenge, bits: 16)
            let hash = Array(SHA256.hash(data: Data("\(challenge):\(nonce)".utf8)))
            #expect(hash[0] == 0)
            #expect(hash[1] == 0)
            #expect(try await VodixSources.solve(challenge, bits: 0) == "0")
        }

        @Test func listIsSortedBestFirstAndKeepsValidCodesOnly() throws {
            let root = try JSONSerialization.jsonObject(with: Data("""
                {"success":true,"base":"https://vodix.top","sources":[
                  {"code":"aaaa1111","quality":"1080p","language":"VOSTFR","label":""},
                  {"code":"bad code!","quality":"2160p","language":"MULTI"},
                  {"code":"bbbb2222","quality":"1080p","language":"MULTI"},
                  {"code":"cccc3333","quality":"2160p","language":"VFF"}]}
                """.utf8))
            let (base, list) = try #require(VodixSources.parseList(root))
            #expect(base.host() == "vodix.top")
            #expect(list.map(\.code) == ["cccc3333", "bbbb2222", "aaaa1111"])
            // Libellé vide : qualité et version à la place.
            #expect(VodixSources.label(list[2]) == "Vodix 1080p VOSTFR")
            let empty = try JSONSerialization.jsonObject(with: Data(#"{"base":"","sources":[]}"#.utf8))
            #expect(VodixSources.parseList(empty) == nil)
            #expect(VodixSources.parseList(nil) == nil)
        }

        @Test func fourKGivesWayToSmallerCopyOnlyWithout2160pDecoder() {
            let uhd = VodixSources.Listed(code: "cccc3333", quality: "2160p", language: "MULTI", label: nil)
            let fhd = VodixSources.Listed(code: "bbbb2222", quality: "1080p", language: "VFF", label: nil)
            let vo = VodixSources.Listed(code: "dddd4444", quality: "2160p", language: "VOSTFR", label: nil)
            #expect(VodixSources.forDevice([uhd, fhd, vo], decodes2160p: true) == [uhd, fhd, vo])
            // MULTi et VFF sont la même version (VF) : la 4K part ; la VOSTFR, seule de sa version, reste.
            #expect(VodixSources.forDevice([uhd, fhd, vo], decodes2160p: false) == [fhd, vo])
        }

        @Test func languagesMapToPlayerVersions() {
            #expect(VodixSources.language("MULTI") == .vf)
            #expect(VodixSources.language("TRUEFRENCH") == .vf)
            #expect(VodixSources.language("VFQ") == .vf)
            #expect(VodixSources.langTag("vfq") == "VFQ")
            #expect(VodixSources.langTag("MULTI") == nil)
            // Affiché « MULTI », rangé comme la VF.
            #expect(VodixSources.shownLang("MULTi") == "MULTI")
            #expect(VodixSources.shownLang("VFF") == nil)
            #expect(VodixSources.language("VOSTFR") == .vostfr)
            #expect(VodixSources.language("VO") == .vo)
            #expect(VodixSources.language(nil) == .unknown)
        }

        @Test func heightsAreRead() {
            #expect(VodixSources.heightOf("2160p") == 2160)
            #expect(VodixSources.heightOf("4K HDR") == 2160)
            #expect(VodixSources.heightOf("720p") == 720)
            #expect(VodixSources.heightOf(nil) == 0)
        }

        @Test func subtitlesStayOnManifestHostWithFrenchFirst() throws {
            let manifest = try #require(URL(string: "https://vodix.top/media/x/y/tok/index.m3u8?v=0"))
            let first = try JSONSerialization.jsonObject(with: Data("""
                [{"label":"English","language":"eng","url":"sub-0.vtt"},
                 {"label":"Sous-titres 2","language":"fre","url":"sub-1.vtt","forced":true},
                 {"language":"fre","url":"sub-2.vtt"},
                 {"language":"fre","url":"sub-3.sup","format":"bitmap"},
                 {"language":"fre","url":"https://ailleurs.example/x.vtt"}]
                """.utf8))
            let lists = [SendableJSON(first), SendableJSON(nil)]
            let tracks = VodixSources.parseSubtitles(manifest: manifest, lists: lists, language: "VOSTFR")
            #expect(tracks.map(\.label) == ["Français", "Français forcés", "Anglais · English"])
            #expect(tracks[0].url == "https://vodix.top/media/x/y/tok/sub-2.vtt")
            // VOSTFR : les français complets d'office, et le Referer de Vodix pour les lire.
            #expect(tracks[0].isDefault)
            #expect(tracks[0].headers == VodixSources.playHeaders)
            // VF : seulement les « forcés ».
            let vf = VodixSources.parseSubtitles(manifest: manifest, lists: lists, language: "MULTI")
            #expect(vf.filter(\.isDefault).map(\.label) == ["Français forcés"])
            // Le drapeau « forcés » suit la piste : le lecteur l'écarte quand le son est étranger.
            #expect(vf.map(\.forced) == [false, true, false])
        }

        @Test func otherHostsAreRefused() throws {
            let base = try #require(URL(string: "https://vodix.top"))
            #expect(VodixSources.sameOrigin(base, "/e/abcd/source")?.absoluteString == "https://vodix.top/e/abcd/source")
            #expect(VodixSources.sameOrigin(base, "https://evil.example/e/abcd/source") == nil)
            #expect(VodixSources.sameOrigin(base, "//evil.example/x") == nil)
        }
    }

    // MARK: SourceRepository

    @Suite struct Repository {
        static func repository() -> SourceRepository {
            SourcesStubServer.reset { r in
                let path = r.path
                if path.hasPrefix("/api/fstream/movie/") {
                    return (200, #"{"success":true,"players":{"VFF":[{"url":"https://voe.sx/e/1","player":"Voe"}]}}"#)
                }
                // Bravo : adresse du relais avec une clé, adresse directe du CDN sans.
                if path == "/api/purstream/movie/42/stream" {
                    return r.header("x-access-key") != nil
                        ? (200, #"{"sources":[{"url":"https://relay/cinep-proxy?url=e&sig=q","name":"pur | 1080p | VF","format":"m3u8"}]}"#)
                        : (200, #"{"sources":[{"url":"https://cdn.example/film/master.m3u8","name":"pur | 1080p | VF","format":"m3u8"}]}"#)
                }
                if path.hasPrefix("/api/purstream/") { return (502, #"{"error":"Erreur temporaire PurStream"}"#) }
                if path.hasPrefix("/api/wiflix/") { return (500, "{}") }
                if path.hasPrefix("/api/j1f/") { return (200, "pas du json") }
                if path == "/api/voltaflux/movie/42" || path == "/api/voltaflux/tv/7/season/2" {
                    return (200, #"{"success":true,"tmdb_id":42,"source":"voltaflux","hls":{"available":true,"entries":[{"index":0,"label":"HLS 1080p","quality":"1080p","language":null}]}}"#)
                }
                if path.hasPrefix("/api/voltaflux/movie/") { return (200, #"{"success":false,"pending":true}"#) }
                return (404, #"{"error":"Not found"}"#)
            }
            return SourceRepository(api: SourcesStubServer.api())
        }

        @Test func movieCallsEveryRouteWithoutResolveAndSendsTheKeyOnlyWhereItIsUsed() async throws {
            let sources = await Self.repository().load(PlayRequest(type: .movie, tmdbId: 42, imdbId: "tt0000042"), vipKey: "VIP-x")
            #expect(sources.count == 3)
            // Un lecteur « embed » n'est pas extrait par le serveur : la télé s'en charge.
            let embed = try #require(sources.first { $0.provider == .fstream })
            #expect(!embed.playable && embed.embedUrl == "https://voe.sx/e/1")
            // Bravo avec une clé : adresse du relais, sans en-tête.
            let bravo = try #require(sources.first { $0.provider == .purstream })
            #expect(bravo.playable && bravo.headers.isEmpty)
            // MiamMiam : annoncé sans URL, à demander au moment de lire.
            let volta = try #require(sources.first { $0.provider == .voltaflux })
            #expect(volta.onDemand)
            #expect(volta.streamUrl == nil)
            let requests = SourcesStubServer.requests
            let paths = Set(requests.map(\.path))
            #expect(paths.contains("/api/imdb/movie/tt0000042"))
            #expect(paths.contains("/api/purstream/movie/42/stream"))
            #expect(!paths.contains { $0.contains("swiftflux") })
            // Découverte seulement : la route de résolution n'est jamais appelée ici.
            #expect(paths.contains("/api/voltaflux/movie/42"))
            #expect(!paths.contains { $0.hasSuffix("/resolve") })
            for r in requests {
                #expect(r.header("Origin") == nil && r.header("Referer") == nil)
                #expect(r.query("resolve") == nil)
                if r.path.hasPrefix("/api/purstream") || r.path.hasPrefix("/api/kisskh") {
                    #expect(r.header("x-access-key") == "VIP-x")
                } else {
                    #expect(r.header("x-access-key") == nil, "\(r.path)")
                }
            }
        }

        @Test func bravoPlaysWithoutAKey() async throws {
            let sources = await Self.repository().load(PlayRequest(type: .movie, tmdbId: 42), vipKey: nil)
            let bravo = try #require(sources.first { $0.provider == .purstream })
            #expect(bravo.playable)
            #expect(bravo.streamUrl == "https://cdn.example/film/master.m3u8")
            #expect(bravo.headers == SourceParsers.bravoHeaders)
        }

        @Test func voltafluxPendingCatalogIsAbsentWithoutRetry() async {
            let sources = await Self.repository().load(PlayRequest(type: .movie, tmdbId: 99), vipKey: nil)
            #expect(!sources.contains { $0.provider == .voltaflux })
            // `pending` : indisponible, demandé une seule fois (pas d'attente de 2,5 s).
            #expect(SourcesStubServer.requests.filter { $0.path == "/api/voltaflux/movie/99" }.count == 1)
        }

        @Test func episodeRoutesCarrySeasonAndEpisode() async {
            _ = await Self.repository().load(PlayRequest(type: .tv, tmdbId: 7, season: 2, episode: 5), vipKey: nil)
            let requests = SourcesStubServer.requests
            func request(_ path: String) -> SourcesStubServer.Recorded? { requests.first { $0.path == path } }
            #expect(request("/api/fstream/tv/7/season/2")?.query("episode") == "5")
            #expect(request("/api/cpasmal/tv/7/2/5")?.query("episode") == "5")
            #expect(request("/api/drama/tv/7")?.query("season") == "2")
            #expect(request("/api/voltaflux/tv/7/season/2")?.query("episode") == "5")
            // Sans clé : ni resolve ni en-tête.
            #expect(requests.allSatisfy { $0.query("resolve") == nil && $0.header("x-access-key") == nil })
            // Pas d'Omega pour une série (le serveur ne la résout pas).
            #expect(!requests.contains { $0.path.hasPrefix("/api/imdb") })
        }

        @Test func pendingAnswerIsAskedThreeTimes() async {
            SourcesStubServer.reset { r in r.path.hasPrefix("/api/kisskh/") ? (202, "{}") : (404, "{}") }
            let repo = SourceRepository(api: SourcesStubServer.api())
            _ = await repo.load(PlayRequest(type: .movie, tmdbId: 1), vipKey: nil)
            #expect(SourcesStubServer.requests.filter { $0.path == "/api/kisskh/movie/1" }.count == 3)
        }

        @Test func slowRouteIsDroppedAfterItsDelay() async {
            let value = await SourceRepository.withTimeout(.milliseconds(50)) {
                try? await Task.sleep(for: .seconds(5))
                return 1
            }
            #expect(value == nil)
            #expect(await SourceRepository.withTimeout(.seconds(5)) { 2 } == 2)
        }

        @Test func vodixAndSwiftFluxAreMerged() async throws {
            SourcesStubServer.reset { r in
                r.path == "/api/swiftflow/movie/5"
                    ? (200, #"{"success":true,"mp4":{"available":true,"entries":[{"index":0,"label":"1080p","quality":"1080p"}]}}"#)
                    : (404, "{}")
            }
            let vodixSource = PlaybackSource(provider: .vodix, label: "Vodix", language: .vf, streamUrl: "https://vodix.test/m.m3u8")
            let repo = SourceRepository(api: SourcesStubServer.api(), vodix: { _ in [vodixSource] })
            let sources = await repo.load(PlayRequest(type: .movie, tmdbId: 5), vipKey: nil, swiftflux: { _ in ("https://cdn.example/a.mp4", "720p") })
            #expect(sources.contains(vodixSource))
            // Fichier MP4 annoncé : l'URL demandée et le Referer du site.
            let file = try #require(sources.first { $0.provider == .swiftflux })
            #expect(file.streamUrl == "https://cdn.example/a.mp4")
            #expect(file.headers == ["Referer": SourceRepository.siteReferer])
        }

        @Test func animeSourcesFollowTheTmdbEpisode() async {
            SourcesStubServer.reset { r in
                switch r.path {
                case "/anime/tmdb/tv/9":
                    (200, #"[{"name":"A","slug":"a-b","seasons":[{"path":"saison1","episodes":[{"index":1}]},{"path":"saison2","episodes":[{"index":1},{"index":2}]}]}]"#)
                case "/anime/episode/a-b":
                    (200, #"{"streaming_links":[{"language":"vf","players":["https://vidmoly.to/embed-x.html"]}]}"#)
                default: (404, "{}")
                }
            }
            let details = [false, true].map { animation in
                Details(item: MediaItem(id: 9, type: .tv, title: "A", posterPath: nil, backdropPath: nil, overview: "", rating: nil, year: nil),
                        genres: [], runtime: nil, seasonNumbers: [1], studio: nil, certification: nil, trailerKey: nil, similar: [], cast: [],
                        animation: animation, episodeCounts: [1: 3])
            }
            let request = PlayRequest(type: .tv, tmdbId: 9, season: 1, episode: 3)
            let live = AnimeSources(api: SourcesStubServer.api()) { [live = details[0]] _, _ in live }
            #expect(await live.load(request).isEmpty)
            #expect(SourcesStubServer.requests.isEmpty)
            let anime = AnimeSources(api: SourcesStubServer.api()) { [anime = details[1]] _, _ in anime }
            #expect(await anime.load(request).map(\.embedUrl) == ["https://vidmoly.to/embed-x.html"])
            let asked = SourcesStubServer.requests.last
            #expect(asked?.query("season") == "saison2")
            #expect(asked?.query("episode") == "2")

            // « Reprendre » : le serveur dit s'il s'agit du mode anime ; sinon, la règle du lecteur.
            func entry(_ season: Int, _ episode: Int, animeMode: Bool? = nil) -> ContinueEntry {
                ContinueEntry(key: "", id: 9, type: .tv, season: season, episode: episode,
                              progress: Progress(position: 60, duration: 600, timestamp: ""), animeMode: animeMode)
            }
            #expect(await anime.resumesInAnimeMode(entry(2, 2)))
            #expect(await !anime.resumesInAnimeMode(entry(1, 3))) // numéros de TMDB
            #expect(await !anime.resumesInAnimeMode(entry(2, 2, animeMode: false)))
            #expect(await !live.resumesInAnimeMode(entry(1, 1)))
            #expect(await live.resumesInAnimeMode(entry(1, 1, animeMode: true)))
        }
    }
}

/// Compteur partagé entre requêtes concurrentes.
nonisolated final class Counter: @unchecked Sendable {
    private let lock = NSLock()
    private var value = 0
    func next() -> Int { lock.withLock { value += 1; return value } }
}

struct SwiftFluxClientTests {
    @Test func readsTheFileOrNothing() {
        let file = SwiftFluxClient.file(["url": "https://cdn.test/a.mp4", "quality": "1080p", "language": "vf"])
        #expect(file == SwiftFluxFile(url: "https://cdn.test/a.mp4", quality: "1080p", label: nil, language: "vf"))
        #expect(SwiftFluxClient.file(["url": "ftp://x"]) == nil)
        #expect(SwiftFluxClient.file(nil) == nil)
    }
}
