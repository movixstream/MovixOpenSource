import Foundation
import Security

/// Où le compte relié est gardé. Le Trousseau dans l'appli ; la mémoire dans les tests.
nonisolated protocol AccountVault: Sendable {
    func load() -> Account?
    func save(_ account: Account?)
}

/// Compte dans le Trousseau : le jeton de session est un secret, et le
/// Trousseau survit au vidage du cache par tvOS.
nonisolated struct KeychainVault: AccountVault {
    var service = "com.movix.tvos.account"
    var name = "account"

    func load() -> Account? {
        var query = baseQuery
        query[kSecReturnData as String] = true
        query[kSecMatchLimit as String] = kSecMatchLimitOne
        var result: AnyObject?
        guard SecItemCopyMatching(query as CFDictionary, &result) == errSecSuccess, let data = result as? Data else { return nil }
        return try? JSONDecoder().decode(Account.self, from: data)
    }

    func save(_ account: Account?) {
        SecItemDelete(baseQuery as CFDictionary)
        guard let account, let data = try? JSONEncoder().encode(account) else { return }
        var item = baseQuery
        item[kSecValueData as String] = data
        item[kSecAttrAccessible as String] = kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly
        SecItemAdd(item as CFDictionary, nil)
    }

    private var baseQuery: [String: Any] {
        [kSecClass as String: kSecClassGenericPassword,
         kSecAttrService as String: service,
         kSecAttrAccount as String: name]
    }
}

/// Compte en mémoire (tests).
nonisolated final class MemoryVault: AccountVault, @unchecked Sendable {
    private let lock = NSLock()
    private var stored: Account?

    init(_ account: Account? = nil) { stored = account }

    func load() -> Account? { lock.withLock { stored } }
    func save(_ account: Account?) { lock.withLock { stored = account } }
}
