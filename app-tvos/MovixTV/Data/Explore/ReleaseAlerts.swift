import Foundation

/// Sortie d'un film attendue par son alerte ; le nom est le mot du site et du serveur.
nonisolated enum MovieRelease: String, CaseIterable, Sendable { case home, cinema }

/// Prochain épisode daté d'une série.
nonisolated struct DatedEpisode: Sendable { var season: Int, episode: Int, airDate: String }

/// Alertes d'un film pas encore sorti ou de toute une série, et dates relues de toutes les alertes.
/// Port de `movieRelease.ts` et `releaseAlerts.ts` du site, mêmes cas de test
/// (`tests/fixtures/alertes-films.json`, `alertes-series.json`). Fonctions pures.
nonisolated enum ReleaseAlerts {
    /// Clés à part : les anciennes versions ne lisent que des épisodes dans `episodeReleaseAlerts`.
    static let moviesKey = "movieReleaseAlerts"
    static let showsKey = "showReleaseAlerts"
    static let keys = [Library.alertsKey, moviesKey, showsKey]

    private static func day(_ raw: String?) -> String? {
        guard let raw, raw.prefix(10).wholeMatch(of: /\d{4}-\d{2}-\d{2}/) != nil else { return nil }
        return String(raw.prefix(10))
    }

    /// Jour de chaque sortie, comme `GET /api/releases` ; absente : inconnue. `primary` : date principale de TMDB.
    static func days(_ countries: [TmdbReleaseCountry], primary: String?) -> [MovieRelease: String] {
        let dates = countries.flatMap { $0.dates ?? [] }.compactMap { release in day(release.day).map { (type: release.type ?? 0, day: $0) } }
        func first(_ types: ClosedRange<Int>) -> String? { dates.filter { types.contains($0.type) }.map(\.day).min() }
        let home = first(4...6)
        var days: [MovieRelease: String] = [:]
        days[.home] = home
        days[.cinema] = first(2...3) ?? (home != nil ? nil : day(primary) ?? first(1...6))
        return days
    }

    /// Sorties qu'on peut encore attendre. Sortie à la maison inconnue : seulement dans l'année du cinéma,
    /// TMDB n'a souvent pas la date des films plus anciens.
    static func awaited(_ days: [MovieRelease: String], today: String = RowSpec.isoDay(Date())) -> [MovieRelease] {
        let yearAgo = "\((Int(today.prefix(4)) ?? 0) - 1)\(today.dropFirst(4))"
        return MovieRelease.allCases.filter { release in
            if let day = days[release] { return day > today }
            return release == .home ? days[.cinema].map { $0 >= yearAgo } ?? true : days[.home] == nil
        }
    }

    private static func id(_ movie: Int) -> String { "movie_\(movie)" }

    static func has(_ raw: String?, _ movie: Int) -> Bool { Library.alertMap(raw)[id(movie)] != nil }

    /// Pose l'alerte d'un film, une par film ; sans date connue, elle attend.
    static func add(_ raw: String?, movie: MediaItem, release: MovieRelease, airDate: String?, daysBefore: Int, now: String = Library.now()) -> String {
        var map = Library.alertMap(raw)
        map[id(movie.id)] = ["id": id(movie.id), "movieId": movie.id, "title": movie.title, "release": release.rawValue,
                             "airDate": airDate.map { $0 as Any } ?? NSNull(), "notifyBeforeDays": daysBefore, "createdAt": now, "dismissed": false] as [String: Any]
        return Library.text(map)
    }

    static func remove(_ raw: String?, _ movie: Int) -> String {
        var map = Library.alertMap(raw)
        map[id(movie)] = nil
        return Library.text(map)
    }

    private static func showId(_ show: Int) -> String { "show_\(show)" }

    static func isShow(_ alert: [String: Any]) -> Bool { (alert["id"] as? String ?? "").hasPrefix("show_") }

    static func hasShow(_ raw: String?, _ show: Int) -> Bool { Library.alertMap(raw)[showId(show)] != nil }

    /// Pose l'alerte de toute une série ; sans date connue, elle attend.
    static func addShow(_ raw: String?, show: MediaItem, next: DatedEpisode?, daysBefore: Int, now: String = Library.now()) -> String {
        var map = Library.alertMap(raw)
        map[showId(show.id)] = ["id": showId(show.id), "showId": String(show.id), "showName": show.title, "season": next.map { $0.season as Any } ?? NSNull(),
                                "episode": next.map { $0.episode as Any } ?? NSNull(), "airDate": next.map { $0.airDate as Any } ?? NSNull(),
                                "notifyBeforeDays": daysBefore, "createdAt": now, "dismissed": false] as [String: Any]
        return Library.text(map)
    }

    static func removeShow(_ raw: String?, _ show: Int) -> String {
        var map = Library.alertMap(raw)
        map[showId(show)] = nil
        return Library.text(map)
    }

    /// Films attendus et leur date, pour le calendrier.
    static func movies(_ raw: String?) -> [(id: Int, release: MovieRelease, airDate: String)] {
        Library.alertMap(raw).values.compactMap { alert in
            guard let id = Library.int(alert["movieId"]), let day = day(alert["airDate"] as? String) else { return nil }
            return (id, MovieRelease(rawValue: alert["release"] as? String ?? "") ?? .home, day)
        }.sorted { ($0.airDate, $0.id) < ($1.airDate, $1.id) }
    }

    /// Titre d'une alerte pour `GET /api/releases`.
    static func key(_ alert: [String: Any]) -> String? {
        if let movie = Library.int(alert["movieId"]) { return "movie:\(movie)" }
        if isShow(alert) { return Library.int(alert["showId"]).map { "tv:\($0)" } }
        guard let show = Library.int(alert["showId"]), let season = Library.int(alert["season"]), let episode = Library.int(alert["episode"]) else { return nil }
        return "tv:\(show):\(season):\(episode)"
    }

    /// L'alerte avec la date du serveur, de nouveau active ; `nil` : rien ne change.
    /// Titre absent de la réponse, ou épisode sans date : la date connue reste.
    /// Une série passe à son prochain épisode.
    static func moved(_ alert: [String: Any], _ dates: [String: Any]) -> [String: Any]? {
        guard let found = key(alert).flatMap({ dates[$0] }) else { return nil }
        if isShow(alert) {
            let to = found as? [String: Any] ?? [:]
            let season = Library.int(to["season"]), episode = Library.int(to["episode"]), airDate = to["airDate"] as? String
            guard season != Library.int(alert["season"]) || episode != Library.int(alert["episode"]) || airDate != alert["airDate"] as? String else { return nil }
            var next = alert
            next["season"] = season.map { $0 as Any } ?? NSNull()
            next["episode"] = episode.map { $0 as Any } ?? NSNull()
            next["airDate"] = airDate.map { $0 as Any } ?? NSNull()
            next["dismissed"] = false
            next["lastNotified"] = nil
            return next
        }
        let airDate: String?
        if alert["movieId"] != nil {
            guard let days = found as? [String: Any] else { return nil }
            airDate = days[alert["release"] as? String ?? ""] as? String
        } else {
            guard let day = found as? String else { return nil }
            airDate = day
        }
        guard airDate != (alert["airDate"] as? String).map({ String($0.prefix(10)) }) else { return nil }
        var next = alert
        next["airDate"] = airDate.map { $0 as Any } ?? NSNull()
        next["dismissed"] = false
        next["lastNotified"] = nil
        return next
    }

    /// Toutes les alertes d'une clé ; `nil` : aucune date n'a changé.
    static func withDates(_ raw: String?, _ dates: [String: Any]) -> String? {
        let map = Library.alertMap(raw)
        let changed = map.compactMapValues { moved($0, dates) }
        return changed.isEmpty ? nil : Library.text(map.merging(changed) { $1 })
    }
}

extension MovixApi {
    /// Dates de sortie relues par le serveur ; `nil` : panne.
    func releaseDates(_ items: [String]) async -> [String: Any]? {
        var dates: [String: Any] = [:]
        // Le serveur n'en accepte pas plus par appel.
        for start in stride(from: 0, to: items.count, by: 50) {
            let some = items[start..<min(start + 50, items.count)].joined(separator: ",")
            guard let (data, code) = try? await request("GET", "api/releases", query: ["items": some]), code == 200,
                  let found = (try? JSONSerialization.jsonObject(with: data) as? [String: Any])?["dates"] as? [String: Any] else { return nil }
            dates.merge(found) { $1 }
        }
        return dates
    }
}
