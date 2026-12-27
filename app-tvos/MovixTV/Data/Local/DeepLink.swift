import Foundation

/// Liens `movix://` du Top Shelf : `movix://title/movie/693134` ouvre la fiche,
/// `movix://play/tv/94997/1/2` lance l'épisode.
nonisolated enum DeepLink: Equatable {
    case title(MediaType, Int)
    case play(PlayRequest)

    static let scheme = "movix"

    var url: URL {
        var c = URLComponents()
        c.scheme = Self.scheme
        switch self {
        case .title(let type, let id):
            c.host = "title"
            c.path = "/\(type.rawValue)/\(id)"
        case .play(let r):
            c.host = "play"
            let episode = r.isTv ? "/\(r.season ?? 1)/\(r.episode ?? 1)" : ""
            c.path = "/\(r.type.rawValue)/\(r.tmdbId)" + episode
        }
        return c.url!
    }

    init?(url: URL) {
        guard url.scheme == Self.scheme, let host = url.host() else { return nil }
        let parts = url.pathComponents.filter { $0 != "/" }
        guard parts.count >= 2, let type = MediaType(rawValue: parts[0]), let id = Int(parts[1]), id > 0 else { return nil }
        switch host {
        case "title":
            self = .title(type, id)
        case "play":
            let tv = type == .tv
            let season = tv ? (parts.count > 2 ? Int(parts[2]) : nil) ?? 1 : nil
            let episode = tv ? (parts.count > 3 ? Int(parts[3]) : nil) ?? 1 : nil
            self = .play(PlayRequest(type: type, tmdbId: id, season: season, episode: episode))
        default:
            return nil
        }
    }
}
