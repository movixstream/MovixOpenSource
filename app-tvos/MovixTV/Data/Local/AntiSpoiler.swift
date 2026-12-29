import Foundation

/// Réglage anti-spoiler du site (`anti_spoiler`), suivi d'un appareil à
/// l'autre : ce qui est masqué des épisodes pas encore vus.
nonisolated struct AntiSpoiler: Codable, Equatable, Sendable {
    var enabled = false
    var seasonImages = false
    var episodeNames = false
    var episodeImages = false
    var episodeOverviews = false
    var nextEpisodeInfo = false

    static let key = "anti_spoiler"

    init() {}

    init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        func flag(_ key: CodingKeys) -> Bool { (try? c.decodeIfPresent(Bool.self, forKey: key)) ?? false }
        enabled = flag(.enabled)
        seasonImages = flag(.seasonImages)
        episodeNames = flag(.episodeNames)
        episodeImages = flag(.episodeImages)
        episodeOverviews = flag(.episodeOverviews)
        nextEpisodeInfo = flag(.nextEpisodeInfo)
    }

    static func read(_ values: [String: String]) -> AntiSpoiler {
        values[key].flatMap { try? JSONDecoder().decode(AntiSpoiler.self, from: Data($0.utf8)) } ?? AntiSpoiler()
    }

    var encoded: String {
        let encoder = JSONEncoder()
        encoder.outputFormatting = .sortedKeys
        return String(decoding: (try? encoder.encode(self)) ?? Data("{}".utf8), as: UTF8.self)
    }

    /// Activé d'un geste : tout est masqué si rien n'était choisi.
    func toggled() -> AntiSpoiler {
        var next = self
        next.enabled.toggle()
        if next.enabled, !(episodeNames || episodeImages || episodeOverviews) {
            next.episodeNames = true
            next.episodeImages = true
            next.episodeOverviews = true
            next.nextEpisodeInfo = true
        }
        return next
    }

    /// Épisode tel qu'il est montré : sans ce que le réglage masque, s'il n'est pas vu.
    func masked(_ episode: Episode, watched: Bool) -> Episode {
        guard enabled, !watched else { return episode }
        var masked = episode
        if episodeNames { masked.title = "" }
        if episodeImages { masked.stillPath = nil }
        if episodeOverviews { masked.overview = "" }
        return masked
    }
}
