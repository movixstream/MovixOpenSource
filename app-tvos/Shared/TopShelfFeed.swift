import Foundation
import Security

/// « Reprendre » tel que l'extension Top Shelf l'affiche. L'appli l'écrit en
/// passant en arrière-plan, pour le profil en cours (restriction d'âge
/// comprise) ; l'extension ne fait que le lire.
nonisolated struct TopShelfFeed: Codable, Sendable, Equatable {
    struct Item: Codable, Sendable, Equatable {
        /// Clé de progression (`progress_…`), unique dans la liste.
        var id: String
        var title: String
        var imageURL: String?
        /// Lien `movix://` de la fiche (clic), puis de la lecture (bouton lecture).
        var displayURL: String
        var playURL: String
        var progress: Double
    }

    /// Titre de la section, dans la langue de l'appli.
    var sectionTitle: String
    var items: [Item]
}

/// Liste partagée par le trousseau : les équipes de développement gratuites
/// n'ont pas droit aux App Groups, mais un groupe de trousseau commun à
/// l'appli et à l'extension leur est permis.
nonisolated enum TopShelfStore {
    private static let service = "movix.topshelf"
    private static let account = "continue"

    /// `MovixSharedKeychainGroup` de l'Info.plist : préfixe de l'équipe, puis `com.movix.tvos.shared`.
    private static var group: String? {
        (Bundle.main.object(forInfoDictionaryKey: "MovixSharedKeychainGroup") as? String).flatMap { $0.isEmpty ? nil : $0 }
    }

    private static func query() -> [String: Any]? {
        guard let group else { return nil }
        return [
            kSecClass as String: kSecClassGenericPassword,
            kSecAttrService as String: service,
            kSecAttrAccount as String: account,
            kSecAttrAccessGroup as String: group,
        ]
    }

    static func read() -> TopShelfFeed? { lookup().feed }

    /// La liste, et sinon pourquoi elle manque (pour les journaux).
    static func lookup() -> (feed: TopShelfFeed?, problem: String?) {
        guard var q = query() else { return (nil, "groupe de trousseau absent") }
        q[kSecReturnData as String] = true
        q[kSecMatchLimit as String] = kSecMatchLimitOne
        var out: CFTypeRef?
        let status = SecItemCopyMatching(q as CFDictionary, &out)
        guard status == errSecSuccess, let data = out as? Data else { return (nil, "trousseau : \(status)") }
        do {
            return (try JSONDecoder().decode(TopShelfFeed.self, from: data), nil)
        } catch {
            return (nil, "décodage : \(error)")
        }
    }

    /// `false` si le trousseau refuse (simulateur sans signature, groupe absent).
    @discardableResult
    static func write(_ feed: TopShelfFeed) -> Bool {
        guard let q = query(), let data = try? JSONEncoder().encode(feed) else { return false }
        let update: [String: Any] = [kSecValueData as String: data]
        let status = SecItemUpdate(q as CFDictionary, update as CFDictionary)
        if status == errSecSuccess { return true }
        guard status == errSecItemNotFound else { return false }
        var add = q
        add[kSecValueData as String] = data
        add[kSecAttrAccessible as String] = kSecAttrAccessibleAfterFirstUnlock
        return SecItemAdd(add as CFDictionary, nil) == errSecSuccess
    }
}
