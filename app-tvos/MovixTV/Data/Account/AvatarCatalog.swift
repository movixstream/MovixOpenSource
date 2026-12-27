import Foundation

/// Une série d'avatars du site (« One Piece »).
nonisolated struct AvatarCategory: Decodable, Sendable, Hashable {
    let name: String
    let avatars: [String]
}

/// Une plateforme du sélecteur d'avatars du site (« Netflix », « Classiques »).
nonisolated struct AvatarGroup: Decodable, Sendable, Hashable {
    let name: String
    let categories: [AvatarCategory]
}

/// Catalogue des avatars du site, embarqué dans l'appli (`avatars.json`) :
/// aucune route ne le liste. Repris de `src/data/new_avatars.ts` puis
/// `src/data/avatars.ts` (« Classiques », en dernier), dans l'ordre du
/// sélecteur du site. Chemins `/avatars/…`, servis par le domaine du site.
nonisolated enum AvatarCatalog {
    /// Plateforme des premiers avatars du site, nommée ainsi dans son sélecteur.
    static let classics = "Classiques"

    /// Lu à la première ouverture du choix d'avatar (≈ 1 500 chemins).
    static let groups: [AvatarGroup] = {
        guard let url = Bundle.main.url(forResource: "avatars", withExtension: "json"),
              let data = try? Data(contentsOf: url) else { return [] }
        return parse(data)
    }()

    /// Plateformes et séries vides écartées ; un fichier illisible donne une liste vide.
    static func parse(_ data: Data) -> [AvatarGroup] {
        guard let groups = try? JSONDecoder().decode([AvatarGroup].self, from: data) else { return [] }
        return groups.compactMap { group in
            let categories = group.categories.filter { !$0.avatars.isEmpty }
            return categories.isEmpty ? nil : AvatarGroup(name: group.name, categories: categories)
        }
    }

    /// Plateforme et série de `path` (première occurrence) ; `nil` hors catalogue.
    static func locate(_ path: String?, in groups: [AvatarGroup] = groups) -> (group: Int, category: Int)? {
        guard let path, !path.isEmpty else { return nil }
        for (g, group) in groups.enumerated() {
            for (c, category) in group.categories.enumerated() where category.avatars.contains(path) {
                return (g, c)
            }
        }
        return nil
    }
}
