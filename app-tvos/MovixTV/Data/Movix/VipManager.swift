import Foundation
import Observation
import Security

nonisolated struct VipState: Sendable, Equatable {
    var key: String?
    var vip = false
    var expiresAt: String?
    /// Clé confirmée par le serveur depuis le lancement. Une clé seulement
    /// relue du stockage peut être périmée : on ne la recopie pas dans le compte.
    var checked = false

    /// Fin de la clé : date ISO, ou nombre en secondes ou en millisecondes selon la clé.
    var expiry: Date? {
        guard let raw = expiresAt else { return nil }
        if let n = Double(raw) { return Date(timeIntervalSince1970: n < 1_000_000_000_000 ? n : n / 1000) }
        return (try? Date(raw, strategy: Date.ISO8601FormatStyle(includingFractionalSeconds: true))) ?? (try? Date(raw, strategy: .iso8601))
    }
}

/// Résultat d'une saisie de clé dans les réglages.
nonisolated enum VipSubmitResult: Sendable, Equatable {
    case ok, invalid, expired, inactive, unavailable, network

    /// Raison donnée par le serveur (`checkVip.js`) ; aucune : clé inconnue.
    init(refusal reason: String?) {
        self = switch reason {
        case "key_expired": .expired
        case "key_inactive": .inactive
        default: .invalid
        }
    }
}

/// Où la clé VIP est gardée : le Trousseau dans l'appli, la mémoire dans les tests.
nonisolated protocol VipKeyStore: Sendable {
    func load() -> String?
    func save(_ key: String?)
}

/// Clé VIP dans le Trousseau (service `com.movix.tvos.vip`).
nonisolated struct KeychainVipStore: VipKeyStore {
    var service = "com.movix.tvos.vip"
    var name = "key"

    func load() -> String? {
        var query = baseQuery
        query[kSecReturnData as String] = true
        query[kSecMatchLimit as String] = kSecMatchLimitOne
        var result: AnyObject?
        guard SecItemCopyMatching(query as CFDictionary, &result) == errSecSuccess, let data = result as? Data else { return nil }
        return String(data: data, encoding: .utf8)
    }

    func save(_ key: String?) {
        SecItemDelete(baseQuery as CFDictionary)
        guard let key, !key.isEmpty else { return }
        var item = baseQuery
        item[kSecValueData as String] = Data(key.utf8)
        item[kSecAttrAccessible as String] = kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly
        SecItemAdd(item as CFDictionary, nil)
    }

    private var baseQuery: [String: Any] {
        [kSecClass as String: kSecClassGenericPassword,
         kSecAttrService as String: service,
         kSecAttrAccount as String: name]
    }
}

/// Clé VIP en mémoire (tests).
nonisolated final class MemoryVipStore: VipKeyStore, @unchecked Sendable {
    private let lock = NSLock()
    private var stored: String?

    init(_ key: String? = nil) { stored = key }

    func load() -> String? { lock.withLock { stored } }
    func save(_ key: String?) { lock.withLock { stored = key } }
}

/// État de la clé VIP, comme `VipManager.kt` d'Android TV : vérifiée au
/// démarrage puis toutes les 10 min. `vip: false` efface la clé ; une erreur
/// réseau ou serveur ne change rien (on ne punit pas une coupure de box).
@Observable
final class VipManager {
    private(set) var state = VipState()
    /// Clé gardée que le serveur vient de refuser : les réglages le disent.
    private(set) var refused = false

    @ObservationIgnored private let api: MovixApi
    @ObservationIgnored private let store: VipKeyStore
    @ObservationIgnored private let period: Duration
    @ObservationIgnored private var loop: Task<Void, Never>?
    /// Avance à chaque retrait : une vérification partie avant ne ramène pas la clé.
    @ObservationIgnored private var removals = 0

    init(api: MovixApi, store: VipKeyStore = KeychainVipStore(), period: Duration = .seconds(600)) {
        self.api = api
        self.store = store
        self.period = period
    }

    /// Clé à envoyer en `x-access-key`, seulement si elle est reconnue VIP.
    var activeKey: String? { state.vip ? state.key : nil }

    /// La clé enregistrée est réputée valide jusqu'à preuve du contraire :
    /// l'appli démarre hors ligne sans perdre le VIP.
    func restore() {
        guard let key = store.load(), !key.trimmingCharacters(in: .whitespaces).isEmpty else { return }
        state = VipState(key: key, vip: true)
    }

    /// Vérification au lancement, puis toutes les 10 min (relancer remplace la boucle).
    func start() {
        loop?.cancel()
        loop = Task { [weak self] in
            self?.restore()
            while !Task.isCancelled {
                await self?.refresh()
                guard let period = self?.period else { return }
                try? await Task.sleep(for: period)
            }
        }
    }

    func stop() {
        loop?.cancel()
        loop = nil
    }

    func refresh() async {
        guard let key = state.key else { return }
        let started = removals
        guard let check = try? await api.checkVip(key: key), started == removals, state.key == key else { return }
        if check.vip {
            state = VipState(key: key, vip: true, expiresAt: check.expiresAt, checked: true)
        } else {
            store.save(nil)
            state = VipState()
            refused = true
        }
    }

    /// `typed` : clé tapée, dont le serveur peut corriger une lettre confondue.
    func submit(_ raw: String, typed: Bool = false) async -> VipSubmitResult {
        let key = raw.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !key.isEmpty else { return .invalid }
        let started = removals
        let check: VipCheck
        do { check = try await api.checkVip(key: key) } catch is MovixApiError { return .unavailable } catch { return .network }
        guard check.vip else {
            let refusal = VipSubmitResult(refusal: check.reason)
            guard typed, refusal == .invalid, let exact = await api.exactVipKey(typed: key), exact != key,
                  started == removals else { return refusal }
            return await submit(exact)
        }
        // Télé déconnectée entre-temps : cette clé était celle du compte quitté.
        guard started == removals else { return .invalid }
        store.save(key)
        state = VipState(key: key, vip: true, expiresAt: check.expiresAt, checked: true)
        refused = false
        return .ok
    }

    /// « Retirer la clé », ou compte délié (elle ne doit pas passer au suivant).
    func clear() {
        removals += 1
        refused = false
        store.save(nil)
        state = VipState()
    }
}
