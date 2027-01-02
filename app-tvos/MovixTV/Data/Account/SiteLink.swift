import Foundation

/// Pages du site, à partager ou à ouvrir dans le navigateur.
nonisolated enum SiteLink {
    static func title(_ item: MediaItem, host: String?) -> URL { page("\(item.type.path)/\(item.id)", host: host) }
    static func person(_ id: Int, host: String?) -> URL { page("person/\(id)", host: host) }

    /// `host` : domaine actuel du site, inconnu tant qu'il n'a pas été cherché.
    static func page(_ path: String, host: String?) -> URL {
        let host = host ?? String(ApiHostResolver.canonical.dropFirst("api.".count))
        return URL(string: "https://\(host)/\(path)")!
    }
}
