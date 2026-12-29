import Foundation

/// Adresses de la maison (box, NAS, la télé elle-même) : une vidéo ou une page
/// venue d'Internet n'a pas à y envoyer l'appli.
nonisolated enum LocalNetwork {
    static func contains(_ url: URL) -> Bool {
        guard let raw = url.host(percentEncoded: false)?.lowercased(), !raw.isEmpty else { return true }
        var host = raw.trimmingCharacters(in: CharacterSet(charactersIn: "[]."))
        if let zone = host.firstIndex(of: "%") { host = String(host[..<zone]) }
        if host == "localhost" || host.hasSuffix(".localhost") || host.hasSuffix(".local") { return true }
        // `inet_aton` lit aussi les écritures détournées : 127.1, 0x7f000001, 2130706433.
        var v4 = in_addr()
        if inet_aton(host, &v4) != 0 { return isLocal(UInt32(bigEndian: v4.s_addr)) }
        var v6 = in6_addr()
        guard inet_pton(AF_INET6, host, &v6) == 1 else { return false }
        let bytes = withUnsafeBytes(of: v6) { [UInt8]($0) }
        // `::`, `::1` et IPv4 écrite en IPv6 (`::ffff:192.168.1.1`).
        if bytes[..<10].allSatisfy({ $0 == 0 }), bytes[10] == bytes[11], bytes[10] == 0 || bytes[10] == 0xff {
            return isLocal(bytes[12...].reduce(0) { $0 << 8 | UInt32($1) })
        }
        return bytes[0] & 0xfe == 0xfc || (bytes[0] == 0xfe && bytes[1] & 0xc0 == 0x80)
    }

    private static func isLocal(_ ip: UInt32) -> Bool {
        let ranges: [(UInt32, UInt32)] = [
            (0x0000_0000, 8), (0x0A00_0000, 8), (0x6440_0000, 10), (0x7F00_0000, 8),
            (0xA9FE_0000, 16), (0xAC10_0000, 12), (0xC0A8_0000, 16),
        ]
        return ranges.contains { network, bits in ip >> (32 - bits) == network >> (32 - bits) }
    }
}

/// Une redirection vers le réseau de la maison n'est pas suivie.
nonisolated final class PublicRedirects: NSObject, URLSessionTaskDelegate {
    // Pas la forme `async` : voir `SameHostRedirects`.
    func urlSession(_ session: URLSession, task: URLSessionTask, willPerformHTTPRedirection response: HTTPURLResponse,
                    newRequest request: URLRequest, completionHandler: @escaping @Sendable (URLRequest?) -> Void) {
        completionHandler(request.url.map(LocalNetwork.contains) == false ? request : nil)
    }
}
