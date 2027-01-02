import Foundation
import Network
import Observation
import os
import SwiftUI

/// Les adresses demandées par l'appli passent par le DNS chiffré de Cloudflare
/// (1.1.1.1) : certains opérateurs bloquent ou détournent des domaines dans le leur.
///
/// Le réglage ne vaut que pour l'appli. Sur un réseau qui coupe 1.1.1.1, plus
/// rien ne se résoudrait : l'appli l'essaie d'abord, puis à chaque changement de
/// réseau, et garde le DNS du système tant qu'il ne répond pas.
@Observable
final class EncryptedDns {
    static let shared = EncryptedDns()

    enum State: Equatable { case off, checking, on, unreachable }

    nonisolated static let key = "movix_dns_cloudflare"
    /// Adresse écrite telle quelle : la joindre ne demande aucun DNS.
    nonisolated static let probeURL = URL(string: "https://1.1.1.1/dns-query?dns=\(probeQuery)")!
    /// Question DNS « . NS » en base64url (RFC 8484).
    nonisolated static let probeQuery = "AAABAAABAAAAAAAAAAACAAE"

    private(set) var state = State.off

    /// Une ligne pour les réglages.
    var summary: LocalizedStringKey {
        switch state {
        case .off: "DNS du réseau."
        case .checking: "Vérification…"
        case .on: "Actif : contourne les blocages par le DNS de certains opérateurs. Seule l'appli est concernée."
        case .unreachable: "1.1.1.1 ne répond pas sur ce réseau : le DNS du réseau sert en attendant."
        }
    }

    /// La télé a un réseau.
    private(set) var online = true
    @ObservationIgnored private var monitor: NWPathMonitor?
    @ObservationIgnored private var check: Task<Void, Never>?
    @ObservationIgnored private let log = Logger(subsystem: "com.movix.tvos", category: "dns")

    private(set) var wanted = UserDefaults.standard.object(forKey: EncryptedDns.key) as? Bool ?? true

    func setWanted(_ on: Bool) {
        wanted = on
        UserDefaults.standard.set(on, forKey: Self.key)
        refresh()
    }

    /// Au lancement, avant la première requête.
    func start() {
        guard monitor == nil else { return }
        // Actif d'emblée : la première adresse demandée en profite, la vérification suit.
        if wanted { apply(true) }
        let monitor = NWPathMonitor()
        monitor.pathUpdateHandler = { [weak self] path in
            let online = path.status == .satisfied
            Task { @MainActor in
                self?.online = online
                if online { self?.refresh() }
            }
        }
        monitor.start(queue: DispatchQueue(label: "movix.dns"))
        self.monitor = monitor
    }

    private func refresh() {
        check?.cancel()
        guard wanted else {
            apply(false)
            state = .off
            return
        }
        if state != .on { state = .checking }
        check = Task {
            let answers = await Self.answers()
            guard !Task.isCancelled else { return }
            apply(answers)
            state = answers ? .on : .unreachable
            log.info("1.1.1.1 \(answers ? "répond" : "ne répond pas : DNS du système", privacy: .public)")
        }
    }

    private func apply(_ on: Bool) {
        let resolver = NWParameters.PrivacyContext.ResolverConfiguration.https(
            URL(string: "https://cloudflare-dns.com/dns-query")!,
            serverAddresses: ["1.1.1.1", "1.0.0.1", "2606:4700:4700::1111", "2606:4700:4700::1001"]
                .map { .hostPort(host: NWEndpoint.Host($0), port: 443) }
        )
        NWParameters.PrivacyContext.default.requireEncryptedNameResolution(on, fallbackResolver: on ? resolver : nil)
    }

    private nonisolated static func answers() async -> Bool {
        let config = URLSessionConfiguration.ephemeral
        config.timeoutIntervalForRequest = 4
        config.timeoutIntervalForResource = 5
        let session = URLSession(configuration: config)
        defer { session.finishTasksAndInvalidate() }
        var request = URLRequest(url: probeURL)
        request.setValue("application/dns-message", forHTTPHeaderField: "Accept")
        // Un réseau qui vient de s'ouvrir peut perdre le premier essai.
        for attempt in 0..<2 {
            if attempt > 0 { try? await Task.sleep(for: .seconds(1)) }
            guard let (data, response) = try? await session.data(for: request) else { continue }
            // Une page de connexion au Wi-Fi répond aussi, mais pas dans ce format.
            if (response as? HTTPURLResponse)?.statusCode == 200, response.mimeType == "application/dns-message", data.count >= 12 { return true }
        }
        return false
    }
}
