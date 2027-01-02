import Foundation
import Testing
@testable import MovixTV

/// Faux serveur de la Main API : garde chaque requête reçue (corps compris).
nonisolated final class StubMainApi: URLProtocol, @unchecked Sendable {
    struct Received: Sendable {
        let method: String
        let url: URL
        let headers: [String: String]
        let body: Data?
    }

    nonisolated(unsafe) static var handler: (@Sendable (URL) -> (Int, String))?
    nonisolated(unsafe) static var received: [Received] = []

    override class func canInit(with request: URLRequest) -> Bool { true }
    override class func canonicalRequest(for request: URLRequest) -> URLRequest { request }
    override func startLoading() {
        let url = request.url!
        Self.received.append(Received(method: request.httpMethod ?? "GET", url: url,
                                      headers: request.allHTTPHeaderFields ?? [:], body: Self.body(of: request)))
        let (code, body) = Self.handler?(url) ?? (404, "{}")
        client?.urlProtocol(self, didReceive: HTTPURLResponse(url: url, statusCode: code, httpVersion: nil, headerFields: nil)!, cacheStoragePolicy: .notAllowed)
        client?.urlProtocol(self, didLoad: Data(body.utf8))
        client?.urlProtocolDidFinishLoading(self)
    }
    override func stopLoading() {}

    /// URLSession remet le corps en flux au protocole.
    private static func body(of request: URLRequest) -> Data? {
        if let body = request.httpBody { return body }
        guard let stream = request.httpBodyStream else { return nil }
        stream.open()
        defer { stream.close() }
        var data = Data()
        var buffer = [UInt8](repeating: 0, count: 4096)
        while stream.hasBytesAvailable {
            let read = stream.read(&buffer, maxLength: buffer.count)
            guard read > 0 else { break }
            data.append(buffer, count: read)
        }
        return data
    }

    static func reset(_ handler: @escaping @Sendable (URL) -> (Int, String)) {
        self.handler = handler
        received = []
    }

    /// API dont l'hôte est déjà connu : aucune recherche d'adresse.
    static func api(host: String = "api.test.example") -> AccountApi {
        let defaults = UserDefaults(suiteName: "movix-tests-\(UUID().uuidString)")!
        defaults.set(host, forKey: "movix_tv_api_host")
        let config = URLSessionConfiguration.ephemeral
        config.protocolClasses = [StubMainApi.self]
        let session = URLSession(configuration: config)
        return AccountApi(session: session, hosts: ApiHostResolver(defaults: defaults, session: session,
                                                                          official: [String(host.dropFirst("api.".count))]))
    }
}

/// Réseau de `ApiHostTests`, séparé par test (en-tête) : ils tournent en parallèle.
nonisolated final class HostStubProtocol: URLProtocol, @unchecked Sendable {
    static let header = "X-Host-Stub"
    private struct Net { var directory: [String]; var up: Set<String>; var seen: [(host: String, method: String)] = [] }
    private static let lock = NSLock()
    nonisolated(unsafe) private static var nets: [String: Net] = [:]

    static func add(_ id: String, directory: [String], up: Set<String>) {
        lock.withLock { nets[id] = Net(directory: directory, up: up) }
    }
    static func seen(_ id: String) -> [(host: String, method: String)] { lock.withLock { nets[id]?.seen ?? [] } }

    override class func canInit(with request: URLRequest) -> Bool { true }
    override class func canonicalRequest(for request: URLRequest) -> URLRequest { request }
    override func stopLoading() {}

    override func startLoading() {
        let url = request.url!
        let host = url.host() ?? ""
        let method = request.httpMethod ?? "GET"
        let id = request.value(forHTTPHeaderField: Self.header) ?? ""
        let body: String? = Self.lock.withLock {
            guard var net = Self.nets[id] else { return nil }
            defer { Self.nets[id] = net }
            if host == "movix.online" {
                let active = net.directory.map { #"{"url":"https://\#($0)"}"# }.joined(separator: ",")
                return #"{"active":[\#(active)]}"#
            }
            net.seen.append((host, method))
            return net.up.contains(String(host.dropFirst("api.".count))) ? "" : nil
        }
        guard let body else {
            client?.urlProtocol(self, didFailWithError: URLError(.cannotFindHost))
            return
        }
        client?.urlProtocol(self, didReceive: HTTPURLResponse(url: url, statusCode: 200, httpVersion: nil, headerFields: nil)!, cacheStoragePolicy: .notAllowed)
        client?.urlProtocol(self, didLoad: Data(body.utf8))
        client?.urlProtocolDidFinishLoading(self)
    }
}

struct ApiHostTests {
    @Test func activeDomainsPrimaryFirstWithoutWww() {
        let json = #"{"primary":{"url":"https://www.movix.dog/"},"active":[{"url":"https://movix.luxe"},{"url":"https://www.movix.dog"},{"nope":1},{"url":"https://movix.fun/path"}]}"#
        #expect(ApiHostResolver.parseActiveDomains(Data(json.utf8)) == ["movix.dog", "movix.luxe", "movix.fun"])
        #expect(ApiHostResolver.parseActiveDomains(Data("nope".utf8)).isEmpty)
    }

    @Test func rentryMirrorSkipsRentryLinks() {
        let html = """
        <a href="https://rentry.co/other">x</a>
        <article class="entry"><p><a href="https://rentry.co/movix/edit">e</a> <a href='https://Movix.Online/address.json'>m</a></p></article>
        """
        #expect(ApiHostResolver.rentryMirror(html: html) == "movix.online")
        #expect(ApiHostResolver.rentryMirror(html: "<p>rien</p>") == nil)
    }

    @Test func siteHostDropsApiPrefix() {
        #expect(ApiHostResolver.siteHost(ofApiHost: "api.movix.dog") == "movix.dog")
        #expect(ApiHostResolver.siteHost(ofApiHost: "movix.dog") == nil)
        #expect(ApiHostResolver.siteHost(ofApiHost: "api.localhost") == nil)
    }

    @Test func verificationUrlMovesToSiteDomain() {
        let start = LinkStart(deviceCode: "d", userCode: "K7M2Q", verificationUrl: "http://movix.men:8080/tv?code=K7M2Q")
        #expect(ApiHostResolver.verificationURL(start, apiHost: "api.movix.dog") == "https://movix.dog/tv?code=K7M2Q")
        #expect(ApiHostResolver.verificationURL(start, apiHost: "localhost") == start.verificationUrl)
        let broken = LinkStart(deviceCode: "d", userCode: "AB123", verificationUrl: "pas une adresse")
        #expect(ApiHostResolver.verificationURL(broken, apiHost: "api.movix.dog") == "https://movix.dog/tv?code=AB123")
    }

    @Test func storedHostIsUsedWithoutSearching() async {
        let defaults = UserDefaults(suiteName: "movix-tests-\(UUID().uuidString)")!
        defaults.set("api.movix.dog", forKey: "movix_tv_api_host")
        let resolver = ApiHostResolver(defaults: defaults)
        #expect(await resolver.current() == "api.movix.dog")
        // Un autre hôte a échoué : celui gardé reste.
        #expect(await resolver.refresh(failed: "api.movix.men") == "api.movix.dog")
    }

    // MARK: Domaines de confiance

    @Test func directoryOrdersTrustedDomainsButAddsNone() {
        let list = ApiHostResolver.candidates(active: ["movix.evil", "movix.dog", "movix.men"], trusted: ["movix.men", "movix.fun", "movix.dog"])
        #expect(list == ["movix.dog", "movix.men", "movix.fun"])
        #expect(ApiHostResolver.candidates(active: [], trusted: ["movix.men"]) == ["movix.men"])
    }

    @Test func lookalikeDomainsAreNotPlain() {
        #expect(ApiHostResolver.isPlainDomain("movix.dog"))
        #expect(!ApiHostResolver.isPlainDomain("mоvix.dog"))
        #expect(!ApiHostResolver.isPlainDomain("xn--mvix-55d.dog"))
        #expect(!ApiHostResolver.isPlainDomain("localhost"))
    }

    @Test func storedUnknownHostIsForgotten() async {
        let net = HostStub(directory: ["movix.good"], up: ["movix.good"])
        net.defaults.set("api.movix.evil", forKey: "movix_tv_api_host")
        #expect(await net.resolver(official: ["movix.good"]).current() == "api.movix.good")
    }

    @Test func unknownDomainIsNeverUsedAloneOnlyProposed() async {
        let net = HostStub(directory: ["movix.evil"], up: ["movix.evil"])
        let resolver = net.resolver(official: ["movix.good"])
        // Aucun domaine connu ne répond : l'adresse de repli, jamais l'inconnue.
        #expect(await resolver.current() == ApiHostResolver.canonical)
        var proposals = resolver.proposals.makeAsyncIterator()
        #expect(await proposals.next() == "movix.evil")
        // Seule la sonde, sans jeton, lui a parlé.
        #expect(net.methods(of: "api.movix.evil") == ["HEAD"])
    }

    @Test func acceptedDomainIsUsedAndKept() async {
        let net = HostStub(directory: ["movix.new"], up: ["movix.new"])
        let resolver = net.resolver(official: ["movix.good"])
        // Jamais proposé : refusé.
        await resolver.trust("movix.other")
        #expect(await resolver.current() == ApiHostResolver.canonical)
        await resolver.trust("movix.new")
        #expect(await resolver.current() == "api.movix.new")
        #expect(await net.resolver(official: ["movix.good"]).current() == "api.movix.new")
    }

    @Test func nothingIsProposedWhileAnAnnouncedDomainWorks() async {
        let net = HostStub(directory: ["movix.new", "movix.good"], up: ["movix.new", "movix.good"])
        let resolver = net.resolver(official: ["movix.good"])
        #expect(await resolver.current() == "api.movix.good")
        #expect(!net.apiHosts.contains("api.movix.new"))
    }

    /// Une session dont le réseau est faux : page rentry, `address.json` et domaines joignables.
    private struct HostStub {
        let id = UUID().uuidString
        /// Une instance par appel (mêmes valeurs) : elle passe à l'acteur.
        var defaults: UserDefaults { UserDefaults(suiteName: "movix-tests-\(id)")! }

        init(directory: [String], up: Set<String>) {
            HostStubProtocol.add(id, directory: directory, up: up)
        }

        func resolver(official: [String]) -> ApiHostResolver {
            let config = URLSessionConfiguration.ephemeral
            config.protocolClasses = [HostStubProtocol.self]
            config.httpAdditionalHeaders = [HostStubProtocol.header: id]
            return ApiHostResolver(defaults: UserDefaults(suiteName: "movix-tests-\(id)")!, session: URLSession(configuration: config), official: official)
        }

        var apiHosts: [String] { HostStubProtocol.seen(id).map(\.host) }
        func methods(of host: String) -> [String] { HostStubProtocol.seen(id).filter { $0.host == host }.map(\.method) }
    }
}

@Suite(.serialized)
struct AccountApiTests {
    @Test func profileDataTurnsEveryValueIntoText() async throws {
        StubMainApi.reset { _ in
            (200, #"{"success":true,"data":{"s":"[1,2]","n":12,"d":1.5,"b":true,"o":{"a":"x/y"},"a":[1],"z":null}}"#)
        }
        let data = try await StubMainApi.api().profileData(token: "t", profileId: "p1")
        #expect(data["s"] == "[1,2]")
        #expect(data["n"] == "12")
        #expect(data["d"] == "1.5")
        #expect(data["b"] == "true")
        #expect(data["o"] == #"{"a":"x/y"}"#)
        #expect(data["a"] == "[1]")
        #expect(data["z"] == nil)
        #expect(StubMainApi.received.first?.url.absoluteString == "https://api.test.example/api/profiles/p1/data")
    }

    @Test func unauthorizedWithTokenMeansRevokedSession() async {
        StubMainApi.reset { _ in (401, #"{"error":"unauthorized"}"#) }
        await #expect(throws: AccountError.sessionRevoked) {
            try await StubMainApi.api().profiles(token: "t")
        }
    }

    @Test func otherErrorsKeepTheirCode() async {
        StubMainApi.reset { _ in (503, "{}") }
        await #expect(throws: AccountError.http(503)) {
            try await StubMainApi.api().poll(deviceCode: "d")
        }
        StubMainApi.reset { _ in (200, "pas du json") }
        await #expect(throws: AccountError.badResponse) {
            try await StubMainApi.api().start(deviceName: "Apple TV", clientId: "c")
        }
    }

    @Test func syncSendsSetAndRemoveWithBearer() async throws {
        StubMainApi.reset { _ in (200, #"{"success":true}"#) }
        try await StubMainApi.api().sync(token: "jeton", userType: "oauth", userId: "42", profileId: "p1",
                                          ops: [SyncOp(key: "watchlist_movie", value: "[]"), SyncOp(key: "progress_1", value: nil)])
        let request = try #require(StubMainApi.received.first)
        #expect(request.method == "POST")
        #expect(request.url.absoluteString == "https://api.test.example/api/sync")
        #expect(request.headers["Authorization"] == "Bearer jeton")
        #expect(request.headers["Origin"] == nil)
        #expect(request.headers["Referer"] == nil)
        let body = try #require(try JSONSerialization.jsonObject(with: request.body ?? Data()) as? [String: Any])
        #expect(body["userType"] as? String == "oauth")
        #expect(body["userId"] as? String == "42")
        #expect(body["profileId"] as? String == "p1")
        let ops = try #require(body["ops"] as? [[String: Any]])
        #expect(ops.count == 2)
        #expect(ops[0]["op"] as? String == "set")
        #expect(ops[0]["key"] as? String == "watchlist_movie")
        #expect(ops[0]["value"] as? String == "[]")
        #expect(ops[1]["op"] as? String == "remove")
        #expect(ops[1]["key"] as? String == "progress_1")
        #expect(ops[1]["value"] == nil)
    }

    @Test func continueRowIsReadOnlyWhenComplete() async throws {
        let item = #"{"mediaType":"tv","tmdbId":7,"season":1,"episode":2,"position":60,"duration":600,"lastWatchedAt":"2026-12-10T00:00:00.000Z","title":"A","posterPath":"/p.jpg","year":2020,"animeMode":true}"#
        StubMainApi.reset { _ in (200, #"{"items":[\#(item),{"mediaType":"movie","tmdbId":8,"title":null}],"complete":true}"#) }
        let row = try await StubMainApi.api().continueWatching(token: "t", profileId: "p1", language: "fr-FR")
        #expect(row.map(\.key) == ["progress_tv_7_s1_e2"])
        #expect(row.first?.meta?.backdropPath == "/p.jpg")
        #expect(row.first?.meta?.year == "2020")
        #expect(row.first?.animeMode == true)
        StubMainApi.reset { _ in (200, #"{"items":[],"complete":false}"#) }
        await #expect(throws: AccountError.badResponse) {
            try await StubMainApi.api().continueWatching(token: "t", profileId: "p1", language: "fr-FR")
        }
    }

    @Test func inProgressReadsEveryPage() async throws {
        StubMainApi.reset { request in
            let first = request.absoluteString.contains("page=1&")
            let id = first ? 7 : 8
            return (200, #"{"items":[{"mediaType":"tv","tmdbId":\#(id),"season":4,"episode":1,"title":"A","posterPath":"/p.jpg","newSeason":\#(first)}],"total":51}"#)
        }
        let found = try await StubMainApi.api().inProgress(token: "t", profileId: "p1", language: "fr-FR")
        #expect(found.map(\.id) == [7, 8] && found.map(\.newSeason) == [true, false] && found[0].posterPath == "/p.jpg")
        #expect(StubMainApi.received[0].url.query()?.contains("status=in_progress") == true)
    }

    @Test func accountTellsIfATitleIsInProgress() async throws {
        let cases: [(String, Bool?)] = [(#"{"title":{"status":"in_progress","retired":false}}"#, true), (#"{"title":{"status":"in_progress","retired":true}}"#, false),
                                        (#"{"title":{"status":"watched"}}"#, false), (#"{"title":null}"#, nil)]
        for (body, expected) in cases {
            StubMainApi.reset { _ in (200, body) }
            #expect(try await StubMainApi.api().isInProgress(token: "t", profileId: "p1", type: .movie, id: 7) == expected, "\(body)")
        }
    }

    @Test func emptySyncSendsNothing() async throws {
        StubMainApi.reset { _ in (200, "{}") }
        try await StubMainApi.api().sync(token: "t", userType: "oauth", userId: "1", profileId: "p", ops: [])
        #expect(StubMainApi.received.isEmpty)
    }

    @Test func linkStartWithoutToken() async throws {
        StubMainApi.reset { _ in
            (200, #"{"deviceCode":"dc","userCode":"K7M2Q","verificationUrl":"https://movix.men/tv?code=K7M2Q"}"#)
        }
        let start = try await StubMainApi.api().start(deviceName: "Apple TV salon", clientId: "cid")
        #expect(start.userCode == "K7M2Q")
        #expect(start.expiresIn == 600)
        #expect(start.interval == 5)
        let request = try #require(StubMainApi.received.first)
        #expect(request.headers["Authorization"] == nil)
        let body = try #require(try JSONSerialization.jsonObject(with: request.body ?? Data()) as? [String: String])
        #expect(body == ["deviceName": "Apple TV salon", "clientId": "cid"])
    }

    @Test func profilesSkipEmptyIdsAndUnreadableEntries() async throws {
        StubMainApi.reset { _ in
            (200, #"{"profiles":[{"id":"p1","name":"A"},{"id":"","name":"vide"},{"name":"sans id"},{"id":7,"name":"nombre"}]}"#)
        }
        let profiles = try await StubMainApi.api().profiles(token: "t").profiles
        #expect(profiles.map(\.id) == ["p1", "7"])
    }
}

struct AccountDecodingTests {
    private func age(_ raw: String) throws -> Int? {
        try JSONDecoder().decode(LinkedProfile.self, from: Data(#"{"id":"p","name":"n"\#(raw)}"#.utf8)).ageRestriction
    }

    @Test func ageRestrictionIsReadLeniently() throws {
        #expect(try age(#","ageRestriction":"12""#) == 12)
        #expect(try age(#","ageRestriction":12.0"#) == 12)
        #expect(try age(#","ageRestriction":16"#) == 16)
        #expect(try age(#","ageRestriction":"abc""#) == 7)
        #expect(try age(#","ageRestriction":null"#) == nil)
        #expect(try age("") == nil)
    }

    @Test func sessionIdComesFromTokenPayload() {
        // {"sessionId":"s-1?","userId":42} : base64url sans remplissage.
        let payload = Data(#"{"sessionId":"s-1?","userId":42}"#.utf8).base64EncodedString()
            .replacingOccurrences(of: "+", with: "-").replacingOccurrences(of: "/", with: "_").replacingOccurrences(of: "=", with: "")
        #expect(Account.sessionId(ofToken: "h.\(payload).sig") == "s-1?")
        #expect(Account.sessionId(ofToken: "pas-un-jwt") == nil)
        #expect(Account.sessionId(ofToken: "h.!!!.sig") == nil)
    }

    @Test func approvedPollKeepsNumericIds() throws {
        let raw = #"{"status":"approved","token":"t","userType":"oauth","userId":42,"profileId":"p1","profile":{"id":"p1","name":"G"},"vip":{"active":false}}"#
        let poll = try JSONDecoder().decode(LinkPoll.self, from: Data(raw.utf8))
        #expect(poll.userId == "42")
        #expect(poll.profile?.name == "G")
    }
}
