import Foundation

/// Fusion entre la bibliothèque de la télé et le profil du serveur, reprise de
/// `SyncMerge.kt` d'Android TV. Fonctions pures.
///
/// - `progress_*` : le `timestamp` le plus récent gagne, dans les deux sens.
/// - Autres clés : le serveur gagne (comme le site), sauf si la télé a une
///   écriture en attente sur la clé (`pending`) : on fusionne alors les deux
///   (listes réunies par identifiant, objets réunis, la télé prioritaire) et on
///   renvoie le résultat au serveur.
nonisolated enum SyncMerge {
    /// `applyLocal` : valeurs à écrire sur la télé (`nil` = supprimer).
    /// `push` : clés dont la valeur (après `applyLocal`) doit partir au serveur.
    struct Result: Equatable, Sendable {
        let applyLocal: [String: String?]
        let push: Set<String>
    }

    // Propriétés calculées : un `Regex` n'est pas Sendable, il ne peut pas être stocké en statique.
    private static var syncedPatterns: [Regex<Substring>] {
        [
            /progress_\d+/,
            /progress_tv_\d+_s\d+_e\d+/,
            /continueWatching/,
            /watchlist_(?:movie|tv)/,
            /watched_(?:movie|tv)/,
            /watched_episodes_tv_\d+/,
        ]
    }

    /// Clé du site recopiée entre la télé et le profil. Les clés propres à la
    /// télé (`movix_tv_*`) et la clé VIP (`access_code`) n'en sont jamais.
    static func isSynced(_ key: String) -> Bool {
        syncedPatterns.contains { key.wholeMatch(of: $0) != nil }
    }

    private static func isProgress(_ key: String) -> Bool { key.hasPrefix("progress_") }

    static func merge(local: [String: String], remote: [String: String], pending: Set<String>) -> Result {
        var apply: [String: String?] = [:]
        var push = Set<String>()
        let keys = Set(local.keys).union(remote.keys).filter(isSynced).sorted()
        for key in keys {
            let l = local[key]
            let r = remote[key]
            if l == r { continue }
            // `updateValue` : une affectation de `nil` par l'indice retirerait la clé au lieu d'y ranger « supprimer ».
            if isProgress(key) {
                if r == nil {
                    push.insert(key)
                } else if l == nil {
                    apply.updateValue(r, forKey: key)
                } else if timestamp(of: r!) > timestamp(of: l!) {
                    apply.updateValue(r, forKey: key)
                } else {
                    push.insert(key)
                }
                continue
            }
            if pending.contains(key) {
                let merged: String? = if let l, let r { union(l, r) } else { l }
                if merged != l { apply.updateValue(merged, forKey: key) }
                push.insert(key)
            } else {
                apply.updateValue(r, forKey: key)
            }
        }
        return Result(applyLocal: apply, push: push)
    }

    /// `timestamp` d'une progression, en texte (un nombre devient son texte) ;
    /// vide s'il manque ou si la valeur n'est pas un objet JSON. Comparé comme
    /// une chaîne, comme sur Android.
    private static func timestamp(of raw: String) -> String {
        guard let object = parse(raw) as? [String: Any] else { return "" }
        return primitiveText(object["timestamp"]) ?? ""
    }

    /// Réunit deux valeurs JSON : tableaux réunis par identité (`id` + `type`,
    /// puis `season`/`episode`), la version de la télé prioritaire ; objets
    /// réunis clé par clé. Autre forme ou JSON illisible : la valeur de la télé.
    static func union(_ localRaw: String, _ remoteRaw: String) -> String {
        guard let l = parse(localRaw), let r = parse(remoteRaw) else { return localRaw }
        if let la = l as? [Any], let ra = r as? [Any] {
            var seen = Set<String>()
            var out: [Any] = []
            for element in la + ra where seen.insert(identity(element)).inserted {
                out.append(element)
            }
            return serialize(out) ?? localRaw
        }
        if let lo = l as? [String: Any], let ro = r as? [String: Any] {
            return serialize(ro.merging(lo) { _, local in local }) ?? localRaw
        }
        return localRaw
    }

    private static func identity(_ element: Any) -> String {
        guard let object = element as? [String: Any] else { return serialize(element) ?? "" }
        let id = ["id", "type", "season", "episode"].map { primitiveText(object[$0]) ?? "" }.joined(separator: "|")
        return id == "|||" ? (serialize(element) ?? "") : id
    }

    /// Texte d'une valeur JSON simple (chaîne, nombre, booléen) ; `nil` pour
    /// `null`, un objet ou un tableau.
    private static func primitiveText(_ value: Any?) -> String? {
        switch value {
        case let s as String:
            return s
        case let n as NSNumber:
            // Un booléen JSON arrive en NSNumber : il s'écrit `true`/`false`, pas `1`/`0`.
            if CFGetTypeID(n) == CFBooleanGetTypeID() { return n.boolValue ? "true" : "false" }
            return n.stringValue
        default:
            return nil
        }
    }

    private static func parse(_ raw: String) -> Any? {
        try? JSONSerialization.jsonObject(with: Data(raw.utf8), options: [.fragmentsAllowed])
    }

    /// Clés triées : un résultat stable, quel que soit l'ordre des dictionnaires.
    private static func serialize(_ value: Any) -> String? {
        guard let data = try? JSONSerialization.data(
            withJSONObject: value, options: [.fragmentsAllowed, .sortedKeys, .withoutEscapingSlashes]
        ) else { return nil }
        return String(data: data, encoding: .utf8)
    }
}
