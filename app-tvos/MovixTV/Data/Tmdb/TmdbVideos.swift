import Foundation

/// Vidéo d'un titre telle que TMDB la donne (`/{type}/{id}/videos`).
nonisolated struct TmdbVideoEntry: Decodable, Sendable {
    var key: String?
    var site: String?
    var type: String?
    var name: String?
    var language: String?
    var official: Bool?

    enum CodingKeys: String, CodingKey {
        case key, site, type, name, official
        case language = "iso_639_1"
    }
}

/// Vidéo YouTube d'un titre : bande-annonce, teaser, extrait, bonus.
nonisolated struct VideoClip: Sendable, Hashable, Identifiable {
    var key: String
    var name: String
    var type: String

    var id: String { key }
    var thumbnail: URL? { YouTubeClient.thumbnail(key) }
    var isTrailer: Bool { type == "Trailer" || type == "Teaser" }
}

nonisolated enum VideoClips {
    static let order = ["Trailer", "Teaser", "Clip", "Featurette", "Behind the Scenes", "Bloopers"]
    static let maxCount = 12

    /// Comme Android TV : YouTube seulement, par genre (bande-annonce d'abord),
    /// puis dans la langue de l'appli, puis officielles ; sans doublon, 12 au plus.
    static func sorted(_ entries: [TmdbVideoEntry], language: String) -> [VideoClip] {
        let lang = String(language.prefix(2)).lowercased()
        func rank(_ type: String?) -> Int { type.flatMap { order.firstIndex(of: $0) } ?? order.count }
        let usable = entries.enumerated().filter { $0.element.site == "YouTube" && !($0.element.key ?? "").isEmpty }
        let ordered = usable.sorted { a, b in
            let x = a.element, y = b.element
            if rank(x.type) != rank(y.type) { return rank(x.type) < rank(y.type) }
            let xl = x.language == lang, yl = y.language == lang
            if xl != yl { return xl }
            let xo = x.official == true, yo = y.official == true
            if xo != yo { return xo }
            return a.offset < b.offset
        }
        var seen = Set<String>()
        var clips: [VideoClip] = []
        for (_, entry) in ordered {
            guard let key = entry.key, seen.insert(key).inserted else { continue }
            clips.append(VideoClip(key: key, name: entry.name ?? "", type: entry.type ?? ""))
            if clips.count == maxCount { break }
        }
        return clips
    }

    /// Vidéo du bouton « Bande-annonce » : bande-annonce ou teaser, sinon rien.
    static func trailer(in clips: [VideoClip]) -> VideoClip? {
        clips.first { $0.isTrailer }
    }
}

nonisolated extension TmdbClient {
    /// Vidéos YouTube d'un titre, triées (`VideoClips.sorted`). `language` :
    /// langue de l'appli (« fr », « en-US »…), préférée à l'anglais.
    func videos(type: MediaType, id: Int, language: String) async throws -> [VideoClip] {
        let found: TmdbResults<TmdbVideoEntry> = try await get("/\(type.path)/\(id)/videos", ["include_video_language": "fr,en,null"])
        return VideoClips.sorted(found.results ?? [], language: language)
    }
}
