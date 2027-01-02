import Foundation
import Testing
@testable import MovixTV

struct EncryptedDnsTests {
    @Test func probeIsAValidQuestion() {
        var text = EncryptedDns.probeQuery
        while text.count % 4 != 0 { text += "=" }
        let data = Data(base64Encoded: text)
        // En-tête (12 octets), nom racine, type NS, classe IN.
        #expect(data?.count == 17)
        #expect(data?.suffix(5) == Data([0, 0, 2, 0, 1]))
    }
}
