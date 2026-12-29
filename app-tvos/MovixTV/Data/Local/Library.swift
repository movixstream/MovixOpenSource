import Foundation

// Formats du site, à l'identique (voir app-tv/docs/backend-compte.md).
// Port des fonctions pures de `Library.kt`.

nonisolated struct Progress: Codable, Sendable, Equatable {
    var position: Double
    var duration: Double
    var timestamp: String
}

nonisolated struct WatchlistEntry: Sendable, Equatable {
    var id: Int
    var type: String
    var title: String
    var poster_path: String?
    var addedAt: String
}

nonisolated struct WatchMeta: Codable, Sendable, Equatable {
    var title: String
    var backdropPath: String?
    var episodeName: String?
    var overview: String?
    var rating: Double?
    var year: String?
}

nonisolated struct ContinueEntry: Sendable, Identifiable, Equatable {
    var key: String
    var id: Int
    var type: MediaType
    var season: Int?
    var episode: Int?
    var progress: Progress
    var meta: WatchMeta?

    var ratio: Double { progress.duration > 0 ? progress.position / progress.duration : 0 }
    var remainingSeconds: Int { max(0, Int(progress.duration - progress.position)) }
    var mediaKey: String { "\(type.path):\(id)" }
}

nonisolated enum Library {
    static let minSeconds = 30.0
    static let finishedRatio = 0.95
    static let continueKey = "continueWatching"

    static func movieProgressKey(_ id: Int) -> String { "progress_\(id)" }
    static func episodeProgressKey(_ id: Int, season: Int, episode: Int) -> String { "progress_tv_\(id)_s\(season)_e\(episode)" }
    static func watchlistKey(_ type: MediaType) -> String { "watchlist_\(type.path)" }
    static func watchedEpisodesKey(_ tvId: Int) -> String { "watched_episodes_tv_\(tvId)" }

    static func now() -> String { iso(Date()) }

    static func iso(_ date: Date) -> String {
        let f = ISO8601DateFormatter()
        f.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
        return f.string(from: date)
    }

    private static func decode<T: Decodable>(_ type: T.Type, _ raw: String?) -> T? {
        guard let raw, let data = raw.data(using: .utf8) else { return nil }
        return try? JSONDecoder().decode(type, from: data)
    }

    private static func encode<T: Encodable>(_ value: T) -> String {
        let encoder = JSONEncoder()
        encoder.outputFormatting = [.sortedKeys, .withoutEscapingSlashes]
        return String(decoding: (try? encoder.encode(value)) ?? Data("null".utf8), as: UTF8.self)
    }

    static func progress(_ values: [String: String], _ key: String) -> Progress? {
        decode(Progress.self, values[key])
    }

    static func isFinished(_ p: Progress) -> Bool {
        p.duration > 0 && p.position / p.duration >= finishedRatio
    }

    /// Valeur à écrire pour une position, ou nil : rien avant 30 s ni dans les 30 dernières secondes.
    static func encodeProgress(position: Double, duration: Double, now: String = now()) -> String? {
        guard position >= minSeconds, duration > 0, duration - position >= minSeconds else { return nil }
        return encode(Progress(position: position, duration: duration, timestamp: now))
    }

    /// À l'arrêt : progression normale, ou titre « fini » (position = durée) passé 95 %.
    static func progressOnStop(position: Double, duration: Double, now: String = now()) -> String? {
        if duration > 0, position / duration >= finishedRatio {
            return encode(Progress(position: duration, duration: duration, timestamp: now))
        }
        return encodeProgress(position: position, duration: duration, now: now)
    }

    // MARK: Ma liste

    /// Entrées affichables ; un champ manquant n'écarte ni l'entrée ni les autres.
    static func watchlist(_ values: [String: String], _ type: MediaType) -> [WatchlistEntry] {
        rawWatchlist(values, type).compactMap { element in
            guard let id = idOf(element) else { return nil }
            let entry = element as? [String: Any] ?? [:]
            return WatchlistEntry(id: id, type: type.path, title: entry["title"] as? String ?? entry["name"] as? String ?? "",
                                  poster_path: entry["poster_path"] as? String, addedAt: entry["addedAt"] as? String ?? "")
        }
    }

    private static func rawWatchlist(_ values: [String: String], _ type: MediaType) -> [Any] {
        json(values[watchlistKey(type)]) as? [Any] ?? []
    }

    static func json(_ raw: String?) -> Any? {
        raw.flatMap { try? JSONSerialization.jsonObject(with: Data($0.utf8)) }
    }

    /// Texte JSON d'une valeur du site modifiée sur place : ce que la télé ne connaît pas reste tel quel.
    static func text(_ value: Any) -> String {
        let data = try? JSONSerialization.data(withJSONObject: value, options: [.sortedKeys, .withoutEscapingSlashes])
        return String(decoding: data ?? Data("null".utf8), as: UTF8.self)
    }

    /// Identifiant TMDB d'un élément du site : objet avec `id`, ou `id` seul ; nombre ou texte.
    static func idOf(_ element: Any) -> Int? {
        let raw = (element as? [String: Any])?["id"] ?? element
        return (raw as? NSNumber)?.intValue ?? (raw as? String).flatMap { Int($0) }
    }

    static func isInWatchlist(_ values: [String: String], _ item: MediaItem) -> Bool {
        watchlist(values, item.type).contains { $0.id == item.id }
    }

    /// Nouvelle valeur de `watchlist_<type>` après ajout (en tête) ou retrait de `item`.
    static func toggleWatchlist(_ values: [String: String], _ item: MediaItem, now: String = now()) -> String {
        var current = rawWatchlist(values, item.type)
        if current.contains(where: { idOf($0) == item.id }) {
            current.removeAll { idOf($0) == item.id }
        } else {
            var entry: [String: Any] = ["id": item.id, "type": item.type.path, "title": item.title, "addedAt": now]
            entry["poster_path"] = item.posterPath
            current.insert(entry, at: 0)
        }
        return text(current)
    }

    // MARK: Épisodes vus

    /// En majuscules : d'anciennes versions du site écrivaient « s1e3 ».
    static func watchedEpisodes(_ values: [String: String], _ tvId: Int) -> Set<String> {
        let map = json(values[watchedEpisodesKey(tvId)]) as? [String: Any] ?? [:]
        return Set(map.filter { $0.value as? Bool != false }.keys.map { $0.uppercased() })
    }

    static func markWatched(_ values: [String: String], tvId: Int, season: Int, episode: Int) -> String {
        var map = json(values[watchedEpisodesKey(tvId)]) as? [String: Any] ?? [:]
        map["S\(season)E\(episode)"] = true
        return text(map)
    }

    // MARK: Reprendre

    static func watchMeta(_ values: [String: String]) -> [String: WatchMeta] {
        decode([String: WatchMeta].self, values[TvKeys.watchMeta]) ?? [:]
    }

    static let watchMetaMax = 400

    /// Range les infos de la carte « Reprendre » de `key`. Au-delà de
    /// `watchMetaMax`, les infos sans progression partent d'abord.
    static func putWatchMeta(_ values: [String: String], key: String, meta: WatchMeta) -> String {
        var current = watchMeta(values)
        current[key] = meta
        if current.count > watchMetaMax {
            let orphans = current.keys.filter { $0 != key && values[$0] == nil }.sorted()
            for victim in orphans.prefix(current.count - watchMetaMax) { current[victim] = nil }
            for victim in current.keys.filter({ $0 != key }).sorted().prefix(max(0, current.count - watchMetaMax)) {
                current[victim] = nil
            }
        }
        return encode(current)
    }

    /// Met le titre ouvert sur la télé en tête de la liste « Reprendre » du
    /// site (`{movies:[{id,lastAccessed}], tv:[{id,currentEpisode,lastAccessed}]}`).
    static func touchContinue(_ values: [String: String], type: MediaType, id: Int, season: Int?, episode: Int?,
                              now: String = now()) -> String {
        var root = values[continueKey].flatMap { $0.data(using: .utf8) }
            .flatMap { try? JSONSerialization.jsonObject(with: $0) as? [String: Any] } ?? [:]
        let field = type == .tv ? "tv" : "movies"
        let other = type == .tv ? "movies" : "tv"
        let rest = (root[field] as? [Any] ?? []).filter { idOf($0) != id }
        var entry: [String: Any] = ["id": id, "lastAccessed": now]
        if type == .tv { entry["currentEpisode"] = ["season": season ?? 1, "episode": episode ?? 1] }
        root[field] = [entry] + rest
        if root[other] == nil { root[other] = [Any]() }
        let data = (try? JSONSerialization.data(withJSONObject: root, options: [.sortedKeys, .withoutEscapingSlashes])) ?? Data("{}".utf8)
        return String(decoding: data, as: UTF8.self)
    }

    private static var tvKeyPattern: Regex<(Substring, Substring, Substring, Substring)> { /^progress_tv_(\d+)_s(\d+)_e(\d+)$/ }
    private static var movieKeyPattern: Regex<(Substring, Substring)> { /^progress_(\d+)$/ }

    private struct SiteEntry {
        var type: MediaType
        var id: Int
        var season: Int?
        var episode: Int?
        var lastAccessed: String
    }

    /// Liste `continueWatching` du site : `{movies:[{id,lastAccessed}|id], tv:[{id,currentEpisode:{season,episode},lastAccessed}]}`.
    private static func siteList(_ values: [String: String]) -> [SiteEntry] {
        guard let raw = values[continueKey], let data = raw.data(using: .utf8),
              let root = try? JSONSerialization.jsonObject(with: data) as? [String: Any] else { return [] }
        func int(_ any: Any?) -> Int? {
            if let n = any as? NSNumber { return n.intValue }
            if let s = any as? String { return Int(s) }
            return nil
        }
        let movies: [SiteEntry] = (root["movies"] as? [Any] ?? []).compactMap { e in
            if let obj = e as? [String: Any] {
                return int(obj["id"]).map { SiteEntry(type: .movie, id: $0, lastAccessed: obj["lastAccessed"] as? String ?? "") }
            }
            return int(e).map { SiteEntry(type: .movie, id: $0, lastAccessed: "") }
        }
        let shows: [SiteEntry] = (root["tv"] as? [Any] ?? []).compactMap { e in
            guard let obj = e as? [String: Any], let id = int(obj["id"]) else { return nil }
            let ep = obj["currentEpisode"] as? [String: Any]
            return SiteEntry(type: .tv, id: id, season: int(ep?["season"]), episode: int(ep?["episode"]), lastAccessed: obj["lastAccessed"] as? String ?? "")
        }
        return movies + shows
    }

    /// Rangée « Reprendre » locale, avec les règles du serveur : liste
    /// `continueWatching` et toutes les progressions. Un épisode par série, la
    /// plus récente d'abord. Film fini (≥ 95 %) absent ; épisode fini → le suivant.
    static func continueWatching(_ values: [String: String]) -> [ContinueEntry] {
        let meta = watchMeta(values)
        var best: [String: (entry: ContinueEntry, recency: String)] = [:]
        func offer(_ e: ContinueEntry, _ recency: String) {
            if let current = best[e.mediaKey], current.recency >= recency { return }
            best[e.mediaKey] = (e, recency)
        }
        func offerEpisode(_ id: Int, _ s: Int, _ e: Int, _ p: Progress?, _ recency: String) {
            if let p, isFinished(p) {
                let next = episodeProgressKey(id, season: s, episode: e + 1)
                offer(ContinueEntry(key: next, id: id, type: .tv, season: s, episode: e + 1,
                                    progress: progress(values, next) ?? Progress(position: 0, duration: 0, timestamp: recency), meta: meta[next]), recency)
            } else {
                let key = episodeProgressKey(id, season: s, episode: e)
                offer(ContinueEntry(key: key, id: id, type: .tv, season: s, episode: e,
                                    progress: p ?? Progress(position: 0, duration: 0, timestamp: recency), meta: meta[key]), recency)
            }
        }
        for (key, raw) in values where key.hasPrefix("progress_") {
            guard let p = decode(Progress.self, raw) else { continue }
            if let m = key.wholeMatch(of: tvKeyPattern), let id = Int(m.1), let s = Int(m.2), let e = Int(m.3) {
                offerEpisode(id, s, e, p, p.timestamp)
            } else if let m = key.wholeMatch(of: movieKeyPattern), let id = Int(m.1), !isFinished(p) {
                offer(ContinueEntry(key: key, id: id, type: .movie, progress: p, meta: meta[key]), p.timestamp)
            }
        }
        for s in siteList(values) {
            if s.type == .tv {
                let season = s.season ?? 1, episode = s.episode ?? 1
                let p = progress(values, episodeProgressKey(s.id, season: season, episode: episode))
                offerEpisode(s.id, season, episode, p, max(s.lastAccessed, p?.timestamp ?? ""))
                continue
            }
            let key = movieProgressKey(s.id)
            let p = progress(values, key)
            if let p, isFinished(p) { continue }
            let recency = max(s.lastAccessed, p?.timestamp ?? "")
            offer(ContinueEntry(key: key, id: s.id, type: .movie, progress: p ?? Progress(position: 0, duration: 0, timestamp: recency), meta: meta[key]), recency)
        }
        return best.values.sorted { $0.recency > $1.recency }.map(\.entry)
    }

    /// Rangée « Reprendre » du serveur, lue à `readAt`, avec ce que la télé a changé depuis.
    static func continueWatching(_ values: [String: String], server: [ContinueEntry], readAt: String) -> [ContinueEntry] {
        let local = continueWatching(values)
        let newer = local.filter { $0.progress.timestamp > readAt }
        let changed = Set(newer.map(\.mediaKey))
        return newer + server.filter { !changed.contains($0.mediaKey) }.compactMap { entry in
            guard let p = progress(values, entry.key), p.timestamp > readAt, isFinished(p) else { return entry }
            // Fini depuis : l'épisode suivant, ou rien pour un film.
            return local.first { $0.mediaKey == entry.mediaKey }
        }
    }

    /// Épisode à proposer sur la fiche : le plus récent commencé s'il n'est pas fini,
    /// le suivant s'il l'est, sinon nil (on propose le début).
    static func resumeEpisode(_ values: [String: String], tvId: Int) -> (season: Int, episode: Int)? {
        let prefix = "progress_tv_\(tvId)_"
        var last: (s: Int, e: Int, p: Progress)?
        for (key, _) in values where key.hasPrefix(prefix) {
            guard let m = key.wholeMatch(of: tvKeyPattern), let s = Int(m.2), let e = Int(m.3),
                  let p = progress(values, key) else { continue }
            if last == nil || p.timestamp > last!.p.timestamp { last = (s, e, p) }
        }
        guard let last else { return nil }
        return isFinished(last.p) ? (last.s, last.e + 1) : (last.s, last.e)
    }
}
