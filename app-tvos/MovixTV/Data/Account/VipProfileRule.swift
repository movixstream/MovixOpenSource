import Foundation

/// Clé VIP entre la télé et le profil du site, comme `VipProfileRule.kt`. La
/// clé vaut pour tout le compte : le serveur la recopie dans tous les profils.
/// - télé sans VIP, profil avec une clé : la télé la prend (revérifiée) ;
/// - télé VIP (clé confirmée par le serveur), profil sans clé : le profil
///   reçoit celle de la télé ;
/// - deux clés différentes : personne n'écrase l'autre ;
/// - compte délié : la télé oublie la clé (`AccountManager.onSignedOut`),
///   sinon elle serait recopiée dans le compte suivant.
nonisolated enum VipProfileRule {
    enum Action: Equatable { case none, importKey, share }

    /// Clé du profil telle que rangée par le site (texte brut, parfois entre guillemets).
    static func profileKey(_ raw: String?) -> String? {
        guard var key = raw?.trimmingCharacters(in: .whitespacesAndNewlines) else { return nil }
        if key.count >= 2, key.hasPrefix("\""), key.hasSuffix("\"") { key = String(key.dropFirst().dropLast()) }
        key = key.trimmingCharacters(in: .whitespacesAndNewlines)
        return key.isEmpty ? nil : key
    }

    static func action(tv: VipState, profileKey: String?) -> Action {
        if !tv.vip { return profileKey != nil ? .importKey : .none }
        if profileKey == nil, tv.checked, tv.key != nil { return .share }
        return .none
    }

    /// Opérations `/api/sync` qui rangent la clé dans le profil, au format du site.
    static func shareOps(_ tv: VipState) -> [SyncOp] {
        guard tv.vip, tv.checked, let key = tv.key else { return [] }
        let expires = tv.expiresAt.flatMap { $0.isEmpty ? nil : $0 } ?? "never"
        return [SyncOp(key: "access_code", value: key),
                SyncOp(key: "access_code_expires", value: expires),
                SyncOp(key: "is_vip", value: "true")]
    }
}
