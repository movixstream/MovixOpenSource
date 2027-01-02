import Foundation

/// Fusion entre la bibliothèque de la télé et le profil du serveur, reprise de
/// `SyncMerge.kt` d'Android TV. Fonctions pures.
///
/// - `progress_*` : le `timestamp` le plus récent gagne, dans les deux sens ;
///   une suppression est suivie, sauf écriture en attente de l'autre côté.
/// - Autres clés : le serveur gagne (comme le site), sauf si la télé a une
///   écriture en attente sur la clé (`pending`) : on fusionne alors les deux
///   (listes réunies par identifiant, objets réunis, les changements de la télé
///   prioritaires) et on renvoie ces changements au serveur.
nonisolated enum SyncMerge {
    /// `applyLocal` : valeurs à écrire sur la télé (`nil` = supprimer).
    /// `push` : clés dont la valeur (après `applyLocal`) doit partir au serveur.
    struct Result: Equatable, Sendable {
        let applyLocal: [String: String?]
        let push: Set<String>
    }

    /// Refus définitif de `POST /api/sync` : le même envoi serait toujours refusé, il est abandonné.
    /// Gardés pour plus tard : 401 (session à renouveler), 408, 429, 5xx et pas de réponse.
    static func isRefused(_ status: Int?) -> Bool {
        guard let status else { return false }
        return (400..<500).contains(status) && ![401, 408, 429].contains(status)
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
            /favorite_(?:movie|collections)/,
            /favorites_tv/,
            /watchlist_collections/,
            /custom_lists/,
            /(?:episode|movie|show)ReleaseAlerts/,
            /live_tv_favorite_channels/,
            /anti_spoiler/,
            /settings_disable_history/,
            /playerSkipSegments/,
            /privacy_data_collection/,
            /settings_disable_recommendations/,
        ]
    }

    /// Réglages du site : reçus, jamais envoyés, pour qu'une vieille valeur de la télé ne les change pas.
    private static let received = [Library.historyDisabledKey, Library.dataCollectionKey, SkipSettings.key, Recommendations.disabledKey]

    /// Clé du site recopiée entre la télé et le profil. Les clés propres à la
    /// télé (`movix_tv_*`) et la clé VIP (`access_code`) n'en sont jamais.
    static func isSynced(_ key: String) -> Bool {
        FollowedSettings.keys.contains(key) || syncedPatterns.contains { key.wholeMatch(of: $0) != nil }
    }

    private static func isProgress(_ key: String) -> Bool { key.hasPrefix("progress_") }

    /// `base` : pour les clés en attente, la valeur du serveur dont est partie la télé.
    static func merge(local: [String: String], remote: [String: String], pending: Set<String>, base: [String: String] = [:]) -> Result {
        var apply: [String: String?] = [:]
        var push = Set<String>()
        let keys = Set(local.keys).union(remote.keys).filter(isSynced).sorted()
        for key in keys {
            let l = local[key]
            let r = remote[key]
            if l == r { continue }
            // Profil entièrement vide (serveur en panne) : gardé.
            if received.contains(key) {
                if !remote.isEmpty { apply.updateValue(r, forKey: key) }
                continue
            }
            // Réglage qui suit le compte, profil entièrement vide : gardé aussi.
            if remote.isEmpty, FollowedSettings.keys.contains(key), !pending.contains(key) { continue }
            // `updateValue` : une affectation de `nil` par l'indice retirerait la clé au lieu d'y ranger « supprimer ».
            if isProgress(key) {
                if l == nil || r == nil {
                    // Absente d'un côté : écrite ou supprimée sur la télé et pas encore envoyée, elle part ;
                    // sinon c'est le serveur qui l'a ajoutée ou supprimée. Profil entièrement vide : le
                    // serveur répond ainsi quand il n'a pas pu lire son fichier, rien n'est effacé.
                    if remote.isEmpty || (pending.contains(key) && (l != nil || r == base[key])) { push.insert(key) } else { apply.updateValue(r, forKey: key) }
                } else if timestamp(of: r!) > timestamp(of: l!) {
                    apply.updateValue(r, forKey: key)
                } else {
                    push.insert(key)
                }
                continue
            }
            if pending.contains(key) {
                let merged: String? = if let l, let r { union(l, r, base: base[key]) } else { l }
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

    /// Réunit deux valeurs JSON : tableaux par identité (`id` + `type`, puis
    /// `season`/`episode`), objets clé par clé, y compris les listes qu'ils
    /// contiennent (`continueWatching`). Seul ce que la télé a changé depuis
    /// `base` l'emporte sur le serveur ; sans `base`, tout ce qu'elle a. Autre
    /// forme ou JSON illisible : la valeur de la télé.
    static func union(_ localRaw: String, _ remoteRaw: String, base baseRaw: String? = nil) -> String {
        guard let l = parse(localRaw), let r = parse(remoteRaw) else { return localRaw }
        let b = baseRaw.flatMap(parse)
        if let la = l as? [Any], let ra = r as? [Any] {
            return serialize(unionLists(la, ra, base: b as? [Any] ?? [])) ?? localRaw
        }
        if let lo = l as? [String: Any], let ro = r as? [String: Any] {
            let bo = b as? [String: Any] ?? [:]
            var out: [String: Any] = [:]
            for key in Set(lo.keys).union(ro.keys) {
                if let la = lo[key] as? [Any], let ra = ro[key] as? [Any] {
                    out[key] = unionLists(la, ra, base: bo[key] as? [Any] ?? [])
                } else if let value = pick(lo[key], ro[key], base: bo[key]) {
                    out[key] = value
                }
            }
            return serialize(out) ?? localRaw
        }
        return localRaw
    }

    private static func unionLists(_ local: [Any], _ remote: [Any], base: [Any]) -> [Any] {
        let l = byIdentity(local), r = byIdentity(remote), b = byIdentity(base)
        var seen = Set<String>()
        return (local + remote).compactMap { element in
            let id = identity(element)
            guard seen.insert(id).inserted else { return nil }
            return pick(l[id], r[id], base: b[id])
        }
    }

    /// Valeur gardée ; `nil` : supprimée d'un côté et inchangée de l'autre, ou supprimée sur la télé.
    private static func pick(_ local: Any?, _ remote: Any?, base: Any?) -> Any? {
        if same(local, base) { return remote }
        // Titre ouvert des deux côtés : la dernière ouverture gagne.
        if let l = lastAccessed(local), let r = lastAccessed(remote), r > l { return remote }
        // Liste perso changée des deux côtés : ses titres sont réunis.
        if var l = local as? [String: Any], let r = remote as? [String: Any], let li = l["items"] as? [Any], let ri = r["items"] as? [Any] {
            let b = base as? [String: Any]
            l["items"] = unionLists(li, ri, base: b?["items"] as? [Any] ?? [])
            if same(l["name"], b?["name"]) { l["name"] = r["name"] }
            return l
        }
        return local
    }

    private static func lastAccessed(_ value: Any?) -> String? { (value as? [String: Any])?["lastAccessed"] as? String }

    private static func byIdentity(_ list: [Any]) -> [String: Any] {
        Dictionary(list.map { (identity($0), $0) }, uniquingKeysWith: { first, _ in first })
    }

    private static func same(_ a: Any?, _ b: Any?) -> Bool { a.flatMap(serialize) == b.flatMap(serialize) }

    // MARK: Envoi

    /// Au plus autant de changements par opération : le serveur en refuse plus de 200.
    static let maxChanges = 100

    /// Opérations qui portent au serveur ce que la télé a changé depuis
    /// `base`, comme le site : envoyer la valeur entière effacerait ce qu'un
    /// autre appareil vient d'y ajouter. Vide si rien n'a changé.
    static func ops(key: String, value: String?, base baseRaw: String?) -> [SyncOp] {
        if received.contains(key) { return [] }
        guard let value else { return [SyncOp(key: key, value: nil)] }
        guard !isProgress(key), let new = parse(value) else { return [SyncOp(key: key, value: value)] }
        let base = baseRaw.flatMap(parse)
        if let list = new as? [Any] {
            let (added, removed) = changes(list, base: base as? [Any] ?? [])
            // `arrayAdd` ne remplace pas un élément déjà là : il est d'abord retiré.
            return (removed.compactMap(serialize).map { SyncOp(key: key, change: .arrayRemove($0)) })
                + (added.compactMap(serialize).map { SyncOp(key: key, change: .arrayAdd($0)) })
        }
        guard let object = new as? [String: Any] else { return [SyncOp(key: key, value: value)] }
        let old = base as? [String: Any] ?? [:]
        var patches: [[String: Any]] = []
        var set: [(String, Any)] = []
        for (name, value) in object.sorted(by: { $0.key < $1.key }) where !same(value, old[name]) {
            // Le serveur perdrait les éléments sans identifiant (anciens films, un simple nombre) : liste entière.
            guard let list = value as? [Any], !list.contains(where: { serverIdentity($0) == nil }) else { set.append((name, value)); continue }
            let (added, removed) = changes(list, base: old[name] as? [Any] ?? [])
            // Les ajouts remplacent ici l'élément de même identité : seuls les disparus sont à retirer.
            let kept = Set(list.map(identity))
            let gone = removed.filter { !kept.contains(identity($0)) }
            for part in chunks(added) { patches.append(["set": [name: ["__arrayPatch": ["add": part]]]]) }
            for part in chunks(gone) { patches.append(["set": [name: ["__arrayPatch": ["remove": part]]]]) }
        }
        for part in chunks(set) { patches.append(["set": Dictionary(uniqueKeysWithValues: part)]) }
        for part in chunks(old.keys.filter { object[$0] == nil }.sorted()) { patches.append(["remove": part]) }
        return patches.compactMap(serialize).map { SyncOp(key: key, change: .objPatch($0)) }
    }

    /// Éléments nouveaux ou modifiés de `list`, et anciennes versions à retirer.
    private static func changes(_ list: [Any], base: [Any]) -> (added: [Any], removed: [Any]) {
        let new = byIdentity(list), old = byIdentity(base)
        return (list.filter { !same($0, old[identity($0)]) }, base.filter { !same($0, new[identity($0)]) })
    }

    private static func chunks<T>(_ list: [T]) -> [[T]] {
        stride(from: 0, to: list.count, by: maxChanges).map { Array(list[$0..<min($0 + maxChanges, list.count)]) }
    }

    private static func identity(_ element: Any) -> String {
        serverIdentity(element) ?? serialize(element) ?? ""
    }

    private static func serverIdentity(_ element: Any) -> String? {
        guard let object = element as? [String: Any] else { return nil }
        let id = ["id", "type", "season", "episode"].map { primitiveText(object[$0]) ?? "" }.joined(separator: "|")
        return id == "|||" ? nil : id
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
