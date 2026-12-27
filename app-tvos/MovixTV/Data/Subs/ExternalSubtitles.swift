import Foundation

/// Sous-titres externes du lecteur du site : Shegu (subs.wing.st) et
/// l'ancienne API REST d'OpenSubtitles, appelés en direct, sans clé. Port de
/// `ExternalSubtitles.kt` d'Android TV.
nonisolated struct ExternalSubtitles: Sendable {
    static let userAgent = "Movix/1.0"

    let session: URLSession

    /// Toutes les langues ; celle de l'appli d'abord, puis français et anglais,
    /// puis les plus téléchargés. `imdbId` avec ou sans « tt » ; sans lui,
    /// OpenSubtitles est sauté.
    func search(tmdbId: Int, imdbId: String?, season: Int?, episode: Int?, preferredLang: String) async -> [SubtitleTrack] {
        async let shegu = shegu(tmdbId: tmdbId, season: season, episode: episode)
        async let os = openSubtitles(imdbId: imdbId, season: season, episode: episode)
        return Self.ranked(await shegu + os, preferredLang: preferredLang)
    }

    static func ranked(_ all: [SubtitleTrack], preferredLang: String) -> [SubtitleTrack] {
        var seen = Set<String>()
        let unique = all.filter { seen.insert($0.url).inserted }
        var first: [String] = []
        for lang in [preferredLang, "fr", "en"] where !first.contains(lang) { first.append(lang) }
        func rank(_ t: SubtitleTrack) -> Int { first.firstIndex(of: t.lang) ?? first.count }
        return unique.enumerated().sorted { a, b in
            let (x, y) = (a.element, b.element)
            if rank(x) != rank(y) { return rank(x) < rank(y) }
            if (x.downloads ?? -1) != (y.downloads ?? -1) { return (x.downloads ?? -1) > (y.downloads ?? -1) }
            if x.label != y.label { return x.label < y.label }
            return a.offset < b.offset
        }.map(\.element)
    }

    private func shegu(tmdbId: Int, season: Int?, episode: Int?) async -> [SubtitleTrack] {
        let query = season.map { "type=tv&tmdb=\(tmdbId)&season=\($0)&episode=\(episode ?? 1)" } ?? "type=movie&tmdb=\(tmdbId)"
        guard let root = await json("https://subs.wing.st/subtitles?\(query)") as? [String: Any] else { return [] }
        return Self.shegu(root)
    }

    static func shegu(_ root: [String: Any]) -> [SubtitleTrack] {
        ((root["subtitles"] as? [[String: Any]]) ?? []).compactMap { o in
            guard let url = text(o["url"]), let lang = text(o["language"])?.lowercased() else { return nil }
            let format = text(o["type"])?.lowercased() ?? "srt"
            guard format == "srt" || format == "vtt" else { return nil }
            return SubtitleTrack(url: url, label: text(o["display"]) ?? lang, lang: lang, format: format, source: "Shegu")
        }
    }

    private func openSubtitles(imdbId: String?, season: Int?, episode: Int?) async -> [SubtitleTrack] {
        guard let imdb = imdbId.map({ $0.hasPrefix("tt") ? String($0.dropFirst(2)) : $0 }), !imdb.isEmpty else { return [] }
        let path = season.map { "episode-\(episode ?? 1)/imdbid-\(imdb)/season-\($0)" } ?? "imdbid-\(imdb)"
        guard let root = await json("https://rest.opensubtitles.org/search/\(path)") as? [[String: Any]] else { return [] }
        return Self.openSubtitles(root)
    }

    static func openSubtitles(_ root: [[String: Any]]) -> [SubtitleTrack] {
        root.compactMap { o in
            guard let url = text(o["SubDownloadLink"]),
                  let raw = (text(o["ISO639"]) ?? text(o["SubLanguageID"]))?.lowercased() else { return nil }
            let format = text(o["SubFormat"])?.lowercased() ?? "srt"
            guard format == "srt" || format == "vtt" else { return nil }
            return SubtitleTrack(url: url, label: text(o["SubFileName"]) ?? text(o["MovieReleaseName"]) ?? raw,
                                 lang: iso6392[raw] ?? raw, format: format, source: "OpenSubtitles",
                                 downloads: text(o["SubDownloadsCnt"]).flatMap { Int($0) })
        }
    }

    private func json(_ url: String) async -> Any? {
        guard let url = URL(string: url) else { return nil }
        var request = URLRequest(url: url, timeoutInterval: 12)
        request.setValue(Self.userAgent, forHTTPHeaderField: "User-Agent")
        guard let (data, response) = try? await session.data(for: request),
              (response as? HTTPURLResponse)?.statusCode == 200 else { return nil }
        return try? JSONSerialization.jsonObject(with: data)
    }

    private static func text(_ value: Any?) -> String? {
        let s = (value as? String) ?? (value as? NSNumber)?.stringValue
        return s.flatMap { $0.trimmingCharacters(in: .whitespaces).isEmpty ? nil : $0 }
    }

    private static let iso6392 = [
        "fre": "fr", "fra": "fr", "eng": "en", "ger": "de", "deu": "de", "spa": "es", "ita": "it",
        "por": "pt", "pob": "pt", "dut": "nl", "nld": "nl", "ara": "ar", "rus": "ru", "tur": "tr",
        "pol": "pl", "jpn": "ja", "kor": "ko", "chi": "zh", "zho": "zh", "rum": "ro", "ron": "ro",
    ]
}
