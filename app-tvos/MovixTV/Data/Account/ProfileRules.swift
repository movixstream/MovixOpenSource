import Foundation

/// Champs envoyés par `PUT /api/profiles/{id}` : le serveur ne modifie que
/// ceux qu'il reçoit.
nonisolated struct ProfileEdit: Sendable, Equatable {
    var name: String?
    var avatar: String?
    var ageRestriction: Int?

    var isEmpty: Bool { name == nil && avatar == nil && ageRestriction == nil }

    var body: [String: Any] {
        var body: [String: Any] = [:]
        if let name { body["name"] = name }
        if let avatar { body["avatar"] = avatar }
        if let ageRestriction { body["ageRestriction"] = ageRestriction }
        return body
    }
}

/// Règles des profils créés ou modifiés depuis la télé, aux bornes du serveur
/// (`API/Mainapi/routes/profiles.js`) : nom de 1 à 32 caractères, avatar
/// `/avatars/…`, cinq profils au plus. Comme `ProfileRules.kt` d'Android TV.
nonisolated enum ProfileRules {
    /// Longueur maximale d'un nom (`validateProfileName`, comptée comme en JavaScript).
    static let nameMax = 32
    /// Nombre de profils d'un compte (limite du serveur).
    static let maxProfiles = 5
    /// Limite d'âge d'un nouveau profil : aucune, comme sur le site ; le choix reste visible dans la fenêtre.
    static let newProfileLimit = 0

    /// Avatars proposés d'office à un profil créé sur la télé (on peut le changer).
    static let newProfileAvatars = [
        "/avatars/pixar/pixar_avatar_1.png",
        "/avatars/mickey/mickey_avatar_1.png",
        "/avatars/pixar/pixar_avatar_2.png",
        "/avatars/mickey/mickey_avatar_2.png",
        "/avatars/pixar/pixar_avatar_3.png",
    ]

    /// Premier avatar que les autres profils n'ont pas : on les distingue dans « Qui regarde ? ».
    static func newProfileAvatar(taken: [String?]) -> String {
        newProfileAvatars.first { !taken.contains($0) } ?? newProfileAvatars[0]
    }

    /// Caractères que le serveur retire du nom (contrôle, espaces de largeur nulle).
    private static func isDropped(_ scalar: Unicode.Scalar) -> Bool {
        switch scalar.value {
        case 0x00...0x1F, 0x7F, 0x200B...0x200D, 0xFEFF: return true
        default: return false
        }
    }

    /// Saisie bornée à `nameMax` unités UTF-16 (la mesure du serveur), sans couper un caractère.
    static func clip(_ raw: String) -> String {
        var count = 0
        var out = ""
        for character in raw {
            count += character.utf16.count
            guard count <= nameMax else { break }
            out.append(character)
        }
        return out
    }

    /// Nom tel que le serveur le gardera ; `nil` s'il est vide.
    static func profileName(_ raw: String) -> String? {
        var scalars = String.UnicodeScalarView()
        scalars.append(contentsOf: raw.unicodeScalars.filter { !isDropped($0) })
        let cleaned = clip(String(scalars).trimmingCharacters(in: .whitespacesAndNewlines))
            .trimmingCharacters(in: .whitespacesAndNewlines)
        return cleaned.isEmpty ? nil : cleaned
    }

    /// Avatar que le serveur accepte : un chemin du site.
    static func isSiteAvatar(_ path: String?) -> Bool {
        path?.hasPrefix("/avatars/") == true
    }

    /// Ce qui part au serveur pour enregistrer `original` avec ces valeurs :
    /// seulement les champs changés. Un nom vide ou un avatar hors du site ne
    /// part jamais (le serveur les refuserait).
    static func changes(_ original: LinkedProfile, name: String, avatar: String, limit: Int) -> ProfileEdit {
        let safeName = profileName(name).flatMap { $0 == original.name ? nil : $0 }
        let safeAvatar = isSiteAvatar(avatar) && avatar != original.avatar ? avatar : nil
        let age = AgeRules.profileLimit(limit)
        return ProfileEdit(
            name: safeName,
            avatar: safeAvatar,
            ageRestriction: age == AgeRules.profileLimit(original.ageRestriction) ? nil : age
        )
    }

    /// Pourquoi un profil ne peut pas être supprimé depuis la télé.
    enum DeleteBlock: Equatable {
        /// Le profil qui regarde : il faut d'abord passer sur un autre.
        case current
        /// Le dernier du compte : le serveur le remplacerait par un profil vide.
        case last
    }

    /// `nil` : le profil peut être supprimé. `count` : nombre de profils du compte.
    static func deleteBlock(profileId: String, currentId: String?, count: Int) -> DeleteBlock? {
        if profileId == currentId { return .current }
        if count <= 1 { return .last }
        return nil
    }
}
