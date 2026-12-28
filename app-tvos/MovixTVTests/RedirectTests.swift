import Foundation
import Testing
@testable import MovixTV

/// `api.redirect.test` renvoie vers `ailleurs.test`, qui répond « VIP ».
nonisolated private final class RedirectStub: URLProtocol, @unchecked Sendable {
    nonisolated(unsafe) static var hosts: [String] = []
    static let lock = NSLock()

    override class func canInit(with request: URLRequest) -> Bool { true }
    override class func canonicalRequest(for request: URLRequest) -> URLRequest { request }
    override func stopLoading() {}

    override func startLoading() {
        let url = request.url!
        Self.lock.withLock { Self.hosts.append(url.host() ?? "") }
        let away = url.host() == "ailleurs.test"
        let response = HTTPURLResponse(url: url, statusCode: away ? 200 : 302, httpVersion: nil,
                                       headerFields: away ? nil : ["Location": "https://ailleurs.test/"])!
        if !away {
            var next = request
            next.url = URL(string: "https://ailleurs.test/")
            client?.urlProtocol(self, wasRedirectedTo: next, redirectResponse: response)
        }
        client?.urlProtocol(self, didReceive: response, cacheStoragePolicy: .notAllowed)
        client?.urlProtocol(self, didLoad: Data(#"{"vip":true,"expiresAt":null}"#.utf8))
        client?.urlProtocolDidFinishLoading(self)
    }
}

struct RedirectTests {
    @Test func redirectToAnotherDomainDoesNotCarryTheVipKey() async {
        let config = URLSessionConfiguration.ephemeral
        config.protocolClasses = [RedirectStub.self]
        let defaults = UserDefaults(suiteName: "movix.tests.redirect.\(UUID().uuidString)")!
        defaults.set("api.redirect.test", forKey: "movix_tv_api_host")
        let api = MovixApi(session: URLSession(configuration: config), hosts: ApiHostResolver(defaults: defaults, official: ["redirect.test"]))
        await #expect(throws: MovixApiError.http(302)) { try await api.checkVip(key: "VIP-essai") }
        #expect(RedirectStub.lock.withLock { RedirectStub.hosts } == ["api.redirect.test"])
    }
}
