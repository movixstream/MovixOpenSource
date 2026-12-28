import Foundation
import Testing
@testable import MovixTV

/// `api.redirect.test` renvoie vers `ailleurs.test` ; `api.bon.test` et
/// `ailleurs.test` répondent « VIP » ; rien d'autre n'existe. Requêtes gardées
/// par test (en-tête) : ils tournent en parallèle.
nonisolated private final class RedirectStub: URLProtocol, @unchecked Sendable {
    static let header = "X-Redirect-Stub"
    nonisolated(unsafe) private static var log: [(id: String, host: String, key: String?)] = []
    private static let lock = NSLock()

    /// Domaines qui ont reçu la clé VIP, dans l'ordre.
    static func hostsWithKey(_ id: String) -> [String] {
        lock.withLock { log.filter { $0.id == id && $0.key != nil }.map(\.host) }
    }

    override class func canInit(with request: URLRequest) -> Bool { true }
    override class func canonicalRequest(for request: URLRequest) -> URLRequest { request }
    override func stopLoading() {}

    override func startLoading() {
        let url = request.url!
        let host = url.host() ?? ""
        Self.lock.withLock {
            Self.log.append((request.value(forHTTPHeaderField: Self.header) ?? "", host, request.value(forHTTPHeaderField: "x-access-key")))
        }
        guard ["api.redirect.test", "api.bon.test", "ailleurs.test"].contains(host) else {
            client?.urlProtocol(self, didFailWithError: URLError(.cannotFindHost))
            return
        }
        let away = host == "api.redirect.test"
        let response = HTTPURLResponse(url: url, statusCode: away ? 302 : 200, httpVersion: nil,
                                       headerFields: away ? ["Location": "https://ailleurs.test/"] : nil)!
        if away {
            var next = request
            next.url = URL(string: "https://ailleurs.test/")
            client?.urlProtocol(self, wasRedirectedTo: next, redirectResponse: response)
        }
        client?.urlProtocol(self, didReceive: response, cacheStoragePolicy: .notAllowed)
        client?.urlProtocol(self, didLoad: Data(#"{"vip":true,"expiresAt":null,"profiles":[]}"#.utf8))
        client?.urlProtocolDidFinishLoading(self)
    }
}

struct RedirectTests {
    private let id = UUID().uuidString
    private let session: URLSession

    init() {
        let config = URLSessionConfiguration.ephemeral
        config.protocolClasses = [RedirectStub.self]
        config.httpAdditionalHeaders = [RedirectStub.header: id]
        session = URLSession(configuration: config)
    }

    /// `kept` : domaine gardé d'un lancement précédent.
    private func hosts(_ official: [String], kept: String? = "api.redirect.test") -> ApiHostResolver {
        let defaults = UserDefaults(suiteName: "movix.tests.redirect.\(id)")!
        if let kept { defaults.set(kept, forKey: "movix_tv_api_host") }
        return ApiHostResolver(defaults: defaults, session: session, official: official)
    }

    @Test func redirectToAnotherDomainDoesNotCarryTheVipKey() async {
        let api = MovixApi(session: session, hosts: hosts(["redirect.test"]))
        await #expect(throws: URLError.self) { try await api.checkVip(key: "VIP-essai") }
        #expect(!RedirectStub.hostsWithKey(id).contains("ailleurs.test"))
    }

    /// Ancien domaine qui renvoie vers le nouveau : un autre domaine connu prend la suite.
    @Test func aDomainThatRedirectsIsReplaced() async throws {
        let hosts = hosts(["redirect.test", "bon.test"])
        #expect(try await MovixApi(session: session, hosts: hosts).checkVip(key: "VIP-essai").vip)
        #expect(RedirectStub.hostsWithKey(id) == ["api.redirect.test", "api.bon.test"])
        #expect(await hosts.current() == "api.bon.test")
    }

    @Test func accountCallsAlsoLeaveADomainThatRedirects() async throws {
        let hosts = hosts(["redirect.test", "bon.test"])
        _ = try await AccountApi(session: session, hosts: hosts).profiles(token: "jeton")
        #expect(await hosts.current() == "api.bon.test")
    }

    /// Première recherche : un domaine qui renvoie ailleurs n'est pas retenu.
    @Test func searchSkipsADomainThatRedirects() async {
        #expect(await hosts(["redirect.test", "bon.test"], kept: nil).current() == "api.bon.test")
    }
}
