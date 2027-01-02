import Foundation

/// Recommandations du profil, calculées par le serveur (`GET /api/recommendations/personalized`).
nonisolated struct Recommendations: Decodable, Sendable {
    nonisolated struct Group: Decodable, Sendable {
        /// Titre regardé, ou nom du genre.
        var title: String?
        var genreName: String?
        var sourceId: Int?
        var sourceType: String?
        var genreId: Int?
        var items: [Lenient<Item>]?
    }

    nonisolated struct Item: Decodable, Sendable {
        var id: Int
        var title: String?
        var mediaType: String?
        var posterPath: String?
        var backdropPath: String?
        var overview: String?
        var voteAverage: Double?
        var releaseDate: String?

        var item: MediaItem? {
            guard let type = MediaType(rawValue: mediaType ?? ""), let title, !title.isEmpty, posterPath != nil else { return nil }
            return MediaItem(id: id, type: type, title: title, posterPath: posterPath, backdropPath: backdropPath,
                             overview: overview ?? "", rating: voteAverage.flatMap { $0 > 0 ? $0 : nil }, year: TmdbItem.year(releaseDate))
        }
    }

    var success: Bool?
    var becauseYouWatched: [Lenient<Group>]?
    var topGenres: [Lenient<Group>]?
    var usersAlsoWatched: [Lenient<Item>]?

    /// Réglages du site qui coupent les recommandations ; la télé les reçoit sans les changer.
    static let collectionKey = "privacy_data_collection"
    static let disabledKey = "settings_disable_recommendations"
    /// En dessous, une rangée n'apprend rien (même seuil que le serveur).
    static let minItems = 3

    static func enabled(_ values: [String: String]) -> Bool {
        values[collectionKey] != "false" && values[disabledKey] != "true"
    }

    /// Rangées de `spec`, une par groupe, dans l'ordre reçu ; leurs titres ne sont pas encore filtrés par âge.
    func rows(_ spec: RowSpec, title: RowRegistry.RowText?) -> [CatalogRow] {
        let groups: [(id: String, name: String, items: [Lenient<Item>]?)] = switch spec.source {
        case .because: (becauseYouWatched ?? []).compactMap(\.value).filter { $0.title?.isEmpty == false }.map { ("\($0.sourceType ?? "")-\($0.sourceId ?? 0)", $0.title ?? "", $0.items) }
        case .genres: (topGenres ?? []).compactMap(\.value).filter { $0.genreName?.isEmpty == false }.map { ("\($0.genreId ?? 0)", $0.genreName ?? "", $0.items) }
        case .also: [("", "", usersAlsoWatched)]
        default: []
        }
        return groups.map { group in
            var row = spec
            row.id = group.id.isEmpty ? spec.id : "\(spec.id):\(group.id)"
            if let title {
                row.title = title.fr.replacing("{{name}}", with: group.name)
                row.english = title.en.replacing("{{name}}", with: group.name)
            }
            var seen = Set<String>()
            return CatalogRow(spec: row, items: (group.items ?? []).compactMap(\.value?.item).filter { seen.insert($0.key).inserted })
        }
    }
}

extension Catalog {
    /// Rangées personnelles permises au profil. Une panne ne montre rien et ne retient pas l'accueil.
    func recommended(_ specs: [RowSpec], registry: RowRegistry, from found: Recommendations) async -> [String: [CatalogRow]] {
        var out: [String: [CatalogRow]] = [:]
        for spec in specs {
            for var row in found.rows(spec, title: registry.groupTitles[spec.id]) {
                row.items = await allowedOnly(row.items) { TitleRef(type: $0.type, id: $0.id, adult: $0.adult) }
                if row.items.count >= Recommendations.minItems { out[spec.id, default: []].append(row) }
            }
        }
        return out
    }
}
