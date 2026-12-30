import Foundation

/// Sortie d'un jour : film, nouvelle série ou épisode d'une série suivie.
nonisolated struct CalendarEvent: Sendable, Hashable, Identifiable {
    enum Kind: Hashable, Sendable {
        case cinema, digital, series
        case episode(season: Int, number: Int, name: String)
    }

    /// `AAAA-MM-JJ`.
    var day: String
    var item: MediaItem
    var kind: Kind
    /// Titre de Ma liste, des favoris, des alertes ou de « Reprendre ».
    var mine: Bool

    var id: String {
        if case .episode(let season, let number, _) = kind { return "\(item.key):\(season):\(number)" }
        return item.key
    }
}

nonisolated enum ReleaseCalendar {
    static let days = 30

    /// Un titre une seule fois (la première liste l'emporte), triés par jour, titres suivis d'abord.
    static func merge(_ lists: [[CalendarEvent]], from: String, to: String) -> [(day: String, events: [CalendarEvent])] {
        var seen = Set<String>()
        let kept = lists.joined().filter { $0.day >= from && $0.day <= to && seen.insert($0.id).inserted }
        let byDay = Dictionary(grouping: kept, by: \.day)
        return byDay.keys.sorted().map { day in
            (day, byDay[day]!.filter(\.mine) + byDay[day]!.filter { !$0.mine })
        }
    }

    /// Nom du jour montré : « mercredi 30 décembre ».
    static func label(_ day: String, locale: Locale) -> String {
        let parser = DateFormatter()
        parser.locale = Locale(identifier: "en_US_POSIX")
        parser.dateFormat = "yyyy-MM-dd"
        guard let date = parser.date(from: day) else { return day }
        return date.formatted(.dateTime.weekday(.wide).day().month(.wide).locale(locale)).capitalizedFirst
    }
}

nonisolated extension String {
    var capitalizedFirst: String { prefix(1).uppercased() + dropFirst() }
}

extension Catalog {
    /// Sorties de `from` à `to` : cinéma, plateformes, nouvelles séries.
    func releases(from: String, to: String) async throws -> [[CalendarEvent]] {
        func query(_ path: String, _ params: [String: String], _ kind: CalendarEvent.Kind, pages: Int) async throws -> [CalendarEvent] {
            var events: [CalendarEvent] = []
            for page in 1...pages {
                let found = try await client.list(path: path, params: params.merging(["sort_by": "popularity.desc"]) { $1 }, page: page)
                events += found.results.compactMap { raw in
                    guard let day = raw.releaseDate ?? raw.firstAirDate, raw.posterPath != nil,
                          let item = raw.toMediaItem(fallback: path.hasSuffix("tv") ? .tv : .movie) else { return nil }
                    return CalendarEvent(day: day, item: item, kind: kind, mine: false)
                }
                if page >= found.totalPages { break }
            }
            return await allowedOnly(events) { TitleRef(type: $0.item.type, id: $0.item.id, adult: $0.item.adult) }
        }
        let window = ["release_date.gte": from, "release_date.lte": to, "region": "FR"]
        async let cinema = query("/discover/movie", window.merging(["with_release_type": "3|2"]) { $1 }, .cinema, pages: 3)
        async let digital = query("/discover/movie", window.merging(["with_release_type": "4|5"]) { $1 }, .digital, pages: 2)
        // Sans les journaux, talk-shows et feuilletons quotidiens.
        async let series = query("/discover/tv", ["first_air_date.gte": from, "first_air_date.lte": to, "without_genres": "10763,10766,10767"],
                                 .series, pages: 2)
        return try await [cinema, digital, series]
    }

    /// Prochains épisodes des séries suivies ; une série illisible est ignorée.
    func upcomingEpisodes(_ shows: [Int], from: String, to: String) async -> [CalendarEvent] {
        var events: [CalendarEvent] = []
        for start in stride(from: 0, to: shows.count, by: 6) {
            await withTaskGroup(of: [CalendarEvent].self) { group in
                for id in shows[start..<min(start + 6, shows.count)] {
                    group.addTask {
                        guard let details = try? await self.details(type: .tv, id: id), !details.ended, let last = details.seasonNumbers.last else { return [] }
                        var found: [CalendarEvent] = []
                        // La prochaine saison existe souvent sans épisode daté : l'avant-dernière peut être en cours.
                        for season in Set([last, max(1, last - 1)]) {
                            for e in (try? await self.episodes(tvId: id, season: season)) ?? [] {
                                guard let day = e.airDate, day >= from, day <= to else { continue }
                                found.append(CalendarEvent(day: day, item: details.item,
                                                           kind: .episode(season: season, number: e.number, name: e.title), mine: true))
                            }
                        }
                        return found
                    }
                }
                for await list in group { events += list }
            }
        }
        return await allowedOnly(events) { TitleRef(type: .tv, id: $0.item.id, adult: $0.item.adult) }
    }
}

// MARK: - Alertes

/// Alerte de sortie d'un épisode, au format du site (`episodeReleaseAlerts`).
nonisolated struct EpisodeAlert: Sendable, Equatable, Identifiable {
    var id: String
    var showId: Int
    var showName: String
    var season: Int
    var episode: Int
    var airDate: String
}

nonisolated extension Library {
    static let alertsKey = "episodeReleaseAlerts"

    static func alertId(_ showId: Int, _ season: Int, _ episode: Int) -> String { "\(showId)_s\(season)_e\(episode)" }

    private static func alertMap(_ values: [String: String]) -> [String: [String: Any]] {
        (json(values[alertsKey]) as? [String: Any] ?? [:]).compactMapValues { $0 as? [String: Any] }
    }

    static func alerts(_ values: [String: String]) -> [EpisodeAlert] {
        func int(_ any: Any?) -> Int? { (any as? NSNumber)?.intValue ?? (any as? String).flatMap { Int($0) } }
        return alertMap(values).compactMap { id, raw in
            guard let show = int(raw["showId"]), let season = int(raw["season"]), let episode = int(raw["episode"]),
                  let date = raw["airDate"] as? String else { return nil }
            return EpisodeAlert(id: id, showId: show, showName: raw["showName"] as? String ?? "", season: season, episode: episode,
                                airDate: String(date.prefix(10)))
        }.sorted { ($0.airDate, $0.id) < ($1.airDate, $1.id) }
    }

    static func toggleAlert(_ values: [String: String], show: MediaItem, season: Int, episode: Episode, airDate: String,
                            now: String = now()) -> [String: String?] {
        var map = alertMap(values)
        let id = alertId(show.id, season, episode.number)
        if map.removeValue(forKey: id) == nil {
            var alert: [String: Any] = ["id": id, "showId": String(show.id), "showName": show.title, "season": season, "episode": episode.number,
                                        "airDate": airDate, "notifyBeforeDays": 0, "createdAt": now, "dismissed": false]
            if !episode.title.isEmpty { alert["episodeName"] = episode.title }
            map[id] = alert
        }
        return [alertsKey: text(map)]
    }

    /// Alertes à montrer maintenant, et la liste mise à jour : celles d'un
    /// épisode sorti hier ou avant partent, une alerte montrée attend 12 h.
    static func dueAlerts(_ values: [String: String], now date: Date = Date(), in zone: TimeZone = .current) -> (due: [EpisodeAlert], changes: [String: String?]) {
        var map = alertMap(values)
        let before = map.count
        let today = RowSpec.isoDay(date, in: zone)
        var due: [EpisodeAlert] = []
        for alert in alerts(values) {
            guard alert.airDate >= today else { map[alert.id] = nil; continue }
            let raw = map[alert.id] ?? [:]
            if raw["dismissed"] as? Bool == true { continue }
            let days = (raw["notifyBeforeDays"] as? NSNumber)?.doubleValue ?? 0
            guard RowSpec.isoDay(date.addingTimeInterval(days * 86_400), in: zone) >= alert.airDate else { continue }
            if let last = raw["lastNotified"] as? String, last > iso(date.addingTimeInterval(-12 * 3600)) { continue }
            due.append(alert)
            map[alert.id]?["lastNotified"] = iso(date)
        }
        return (due, due.isEmpty && map.count == before ? [:] : [alertsKey: text(map)])
    }
}
