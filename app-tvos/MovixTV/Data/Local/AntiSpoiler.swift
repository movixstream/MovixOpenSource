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

    /// Un nom de saison peut en dire trop : son numéro à la place.
    var hidesSeasonNames: Bool { enabled && episodeNames }
    /// Le résumé d'une série raconte aussi la suite.
    var hidesShowOverview: Bool { enabled && episodeOverviews }

    func hidesName(watched: Bool) -> Bool { enabled && episodeNames && !watched }

    func hidesImage(watched: Bool) -> Bool { enabled && episodeImages && !watched }
    func hidesOverview(watched: Bool) -> Bool { enabled && episodeOverviews && !watched }

    /// Annonce de l'épisode suivant : son réglage masque aussi le nom et l'image.
    func maskedNext(_ episode: Episode, watched: Bool) -> Episode {
        var rules = self
        if nextEpisodeInfo {
            rules.episodeNames = true
            rules.episodeImages = true
        }
        return rules.masked(episode, watched: watched)
    }

    /// Épisode tel qu'il est montré : sans ce que le réglage masque, s'il n'est pas vu.
    func masked(_ episode: Episode, watched: Bool) -> Episode {
        guard enabled, !watched else { return episode }
        var masked = episode
        if hidesName(watched: watched) { masked.title = "" }
        if hidesImage(watched: watched) { masked.stillPath = nil }
        if hidesOverview(watched: watched) { masked.overview = "" }
        return masked
    }
}

extension ContinueEntry {
    /// Nom de l'épisode gardé avec la progression, s'il apprend quelque chose et si l'anti-spoil le laisse voir.
    nonisolated func episodeTitle(values: [String: String]) -> String? {
        episodeTitle(meta?.episodeName, values: values)
    }

    private nonisolated func episodeTitle(_ raw: String?, values: [String: String]) -> String? {
        guard let season, let episode, let name = raw?.trimmingCharacters(in: .whitespacesAndNewlines), !name.isEmpty else { return nil }
        let watched = Library.watchedEpisodes(values, id).contains("S\(season)E\(episode)")
        // Titre bouche-trou de TMDB (« Épisode 1 ») : il n'apprend rien.
        let filler = name.range(of: #"^[ÉéEe]pisode\s*\d+$"#, options: .regularExpression) != nil
        return filler || AntiSpoiler.read(values).hidesName(watched: watched) ? nil : name
    }

    /// Bannière d'un épisode à reprendre : « Cheval de Troie · La tension monte… », comme sur Android TV.
    /// Sans résumé d'épisode, celui de la série. `nil` pour un film : son propre résumé.
    nonisolated func bannerOverview(episode found: Episode?, show: String?, values: [String: String]) -> String? {
        guard let season, let episode else { return nil }
        func first(_ texts: String?...) -> String? {
            texts.lazy.compactMap { $0?.trimmingCharacters(in: .whitespacesAndNewlines) }.first { !$0.isEmpty }
        }
        let watched = Library.watchedEpisodes(values, id).contains("S\(season)E\(episode)")
        let spoiler = AntiSpoiler.read(values)
        let name = episodeTitle(first(found?.title, meta?.episodeName), values: values)
        var text = first(found?.overview, meta?.overview, show)
        if text != nil, spoiler.enabled, spoiler.episodeOverviews, !watched {
            text = String(localized: "Résumé caché", bundle: L10n.bundle)
        }
        return [name, text].compactMap(\.self).joined(separator: " · ")
    }
}
