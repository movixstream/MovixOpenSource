import Foundation
import Network
import Testing
@testable import MovixTV

struct SecureDnsTests {
    @Test func cloudflareIsPreferredEvenWhenSlower() async {
        let chosen = await SecureDns.choose { resolver in
            if resolver == .cloudflare { try? await Task.sleep(for: .milliseconds(50)) }
            return true
        }
        #expect(chosen == .cloudflare)
    }

    @Test func fdnTakesOverThenTheNetwork() async {
        #expect(await SecureDns.choose { $0 != .cloudflare } == .fdn)
        #expect(await SecureDns.choose { $0 == .fdnSecond } == .fdnSecond)
        #expect(await SecureDns.choose { _ in false } == nil)
    }

    /// Essai réel, à la demande : `TEST_RUNNER_MOVIX_LIVE=1 xcodebuild test …`.
    @Test(.enabled(if: ProcessInfo.processInfo.environment["MOVIX_LIVE"] == "1"))
    func everyResolverAnswersAndServesUrlSession() async throws {
        for resolver in DnsResolver.allCases {
            #expect(await SecureDns.answers(resolver), "\(resolver)")
        }
        await SecureDns.ready()
        defer { SecureDns.apply(.cloudflare) }
        for resolver in DnsResolver.allCases {
            SecureDns.apply(resolver)
            #expect(await reaches("https://movix.online/address.json?\(resolver)"), "\(resolver)")
        }
        // URLSession suit bien ce réglage : avec un résolveur mort, plus rien ne répond.
        NWParameters.PrivacyContext.default.requireEncryptedNameResolution(true, fallbackResolver: .https(
            URL(string: "https://dns.invalid/dns-query")!, serverAddresses: [.hostPort(host: "192.0.2.1", port: 443)]))
        #expect(await !reaches("https://movix.online/address.json?mort"))
    }

    private func reaches(_ raw: String) async -> Bool {
        let config = URLSessionConfiguration.ephemeral
        config.timeoutIntervalForRequest = 8
        return (try? await URLSession(configuration: config).data(from: URL(string: raw)!)) != nil
    }
}
