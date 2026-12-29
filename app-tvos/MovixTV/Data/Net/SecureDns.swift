import Foundation
import Network
import os

/// Résolveur DNS chiffré (DoH), dans l'ordre de préférence.
nonisolated enum DnsResolver: String, CaseIterable, Sendable {
    case cloudflare
    /// FDN (fdn.fr) : deux serveurs, chacun avec son propre certificat.
    case fdn
    case fdnSecond

    var url: URL {
        switch self {
        case .cloudflare: URL(string: "https://cloudflare-dns.com/dns-query")!
        case .fdn: URL(string: "https://ns0.fdn.fr/dns-query")!
        case .fdnSecond: URL(string: "https://ns1.fdn.fr/dns-query")!
        }
    }

    /// Écrites en dur : le DNS du réseau ne sert pas à les trouver.
    var addresses: [String] {
        switch self {
        case .cloudflare: ["1.1.1.1", "1.0.0.1", "2606:4700:4700::1111", "2606:4700:4700::1001"]
        case .fdn: ["80.67.169.12", "2001:910:800::12"]
        case .fdnSecond: ["80.67.169.40", "2001:910:800::40"]
        }
    }

    var configuration: NWParameters.PrivacyContext.ResolverConfiguration {
        .https(url, serverAddresses: addresses.map { .hostPort(host: NWEndpoint.Host($0), port: 443) })
    }
}

/// DNS chiffré pour toute l'appli : les FAI bloquent des domaines Movix par
/// leur DNS. Cloudflare d'abord ; FDN s'il est coupé ou refuse Movix (certains
/// pays, comme la Belgique, lui font bloquer des sites) ; sinon celui du réseau.
///
/// Le système n'accepte qu'un résolveur à la fois pour toute l'appli : le choix
/// se fait par un essai, au lancement, au retour dans l'appli et à chaque
/// changement de réseau, et non nom par nom comme sur Android.
nonisolated enum SecureDns {
    /// Essai en cours.
    private static let running = OSAllocatedUnfairLock<Task<Void, Never>?>(initialState: nil)
    nonisolated(unsafe) private static let monitor = NWPathMonitor()
    private static let queue = DispatchQueue(label: "com.movix.tv.dns")
    private static let log = Logger(subsystem: "com.movix.tv", category: "dns")
    /// Domaine de l'essai : l'annuaire des adresses de Movix.
    private static let probeHost: NWEndpoint.Host = "movix.online"

    /// Au lancement, avant la première requête.
    static func start() {
        apply(.cloudflare)
        check()
        monitor.pathUpdateHandler = { if $0.status == .satisfied { check() } }
        monitor.start(queue: queue)
    }

    /// Nouvel essai, un seul à la fois.
    static func check() {
        running.withLock { task in
            guard task == nil else { return }
            task = Task {
                apply(await choose(answers: answers))
                running.withLock { $0 = nil }
            }
        }
    }

    /// Attend l'essai en cours, s'il y en a un.
    static func ready() async {
        await running.withLock { $0 }?.value
    }

    /// `nil` : DNS du réseau.
    static func apply(_ resolver: DnsResolver?) {
        log.info("DNS : \(resolver?.rawValue ?? "réseau", privacy: .public)")
        NWParameters.PrivacyContext.default.requireEncryptedNameResolution(resolver != nil, fallbackResolver: resolver?.configuration)
    }

    /// Essais en parallèle ; le premier de la liste qui répond, dès que ceux
    /// qui le précèdent ont échoué.
    static func choose(_ candidates: [DnsResolver] = DnsResolver.allCases,
                       answers: @escaping @Sendable (DnsResolver) async -> Bool) async -> DnsResolver? {
        await withTaskGroup(of: (Int, Bool).self) { group in
            for (index, candidate) in candidates.enumerated() {
                group.addTask { (index, await answers(candidate)) }
            }
            var results = [Bool?](repeating: nil, count: candidates.count)
            for await (index, ok) in group {
                results[index] = ok
                for (i, result) in results.enumerated() {
                    guard let result else { break }
                    if result {
                        group.cancelAll()
                        return candidates[i]
                    }
                }
            }
            return nil
        }
    }

    /// Vrai si le résolveur mène au vrai Movix en 3 s : le certificat écarte
    /// une fausse adresse ou une page de blocage.
    static func answers(_ resolver: DnsResolver) async -> Bool {
        let context = NWParameters.PrivacyContext(description: "movix-dns-\(resolver.rawValue)")
        context.requireEncryptedNameResolution(true, fallbackResolver: resolver.configuration)
        let parameters = NWParameters.tls
        parameters.setPrivacyContext(context)
        let connection = NWConnection(host: probeHost, port: 443, using: parameters)
        return await withCheckedContinuation { continuation in
            let done = OSAllocatedUnfairLock(initialState: false)
            let finish: @Sendable (Bool) -> Void = { ok in
                guard done.withLock({ let was = $0; $0 = true; return !was }) else { return }
                connection.cancel()
                continuation.resume(returning: ok)
            }
            connection.stateUpdateHandler = { state in
                switch state {
                case .ready: finish(true)
                case .waiting, .failed, .cancelled: finish(false)
                default: break
                }
            }
            connection.start(queue: queue)
            queue.asyncAfter(deadline: .now() + 3) { finish(false) }
        }
    }
}
