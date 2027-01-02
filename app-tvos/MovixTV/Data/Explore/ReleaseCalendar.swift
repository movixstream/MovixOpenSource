import Foundation

/// Sortie d'un jour : film, nouvelle série ou épisode d'une série suivie.
nonisolated struct CalendarEvent: Sendable, Hashable, Identifiable {
    enum Kind: Hashable, Sendable {
        case cinema, digital, series
        /// `last` : dernier épisode, quand plusieurs sortent le même jour.
        case episode(season: Int, number: Int, name: String, last: Int? = nil)
        /// Sortie annoncée par anime-sama ; `id` : œuvre, saison et langue.
        case anime(id: String, note: AnimeNote?, time: String?, label: String)
    }

    enum AnimeNote: Hashable, Sendable {
        case delayed
        /// Recopiée de la semaine d'avant : pas encore annoncée.
        case estimated
    }

    /// `AAAA-MM-JJ`.
    var day: String
    var item: MediaItem
    var kind: Kind
    /// Titre d'« À voir », des alertes ou de « Reprendre ».
    var mine: Bool

    var isEpisode: Bool {
        switch kind {
        case .episode, .anime: true
        default: false
        }
    }

    var id: String {
        switch kind {
        case .episode(let season, let number, _, _): "\(item.key):\(season):\(number)"
        case .anime(let id, _, _, let label): "\(id):\(day):\(label)"
        default: item.key
        }
    }
}

nonisolated enum ReleaseCalendar {
    static let days = 30

    /// Un titre une seule fois (la première liste l'emporte), triés par jour, titres suivis d'abord.
    static func merge(_ lists: [[CalendarEvent]], from: String, to: String) -> [(day: String, events: [CalendarEvent])] {
        var seen = Set<String>()
        // Une sortie s'efface devant l'épisode du même jour, qui dit plus.
        let told = Set(lists.joined().filter(\.isEpisode).map { "\($0.day):\($0.item.key)" })
        let kept = lists.joined().filter {
            $0.day >= from && $0.day <= to && ($0.isEpisode || !told.contains("\($0.day):\($0.item.key)")) && seen.insert($0.id).inserted
        }
        let byDay = Dictionary(grouping: kept, by: \.day)
        return byDay.keys.sorted().map { day in
            (day, grouped(byDay[day]!.filter(\.mine) + byDay[day]!.filter { !$0.mine }))
        }
    }

    /// Plusieurs épisodes d'une saison le même jour : une seule carte, comme sur le site.
    private static func grouped(_ events: [CalendarEvent]) -> [CalendarEvent] {
        var all: [CalendarEvent] = [], places: [String: Int] = [:]
        for event in events {
            guard case .episode(let season, let number, _, _) = event.kind else { all.append(event); continue }
            let key = "\(event.item.key):\(season)"
            guard let place = places[key], case .episode(_, let first, let name, let last) = all[place].kind else {
                places[key] = all.count
                all.append(event)
                continue
            }
            let numbers = [first, last ?? first, number]
            all[place].kind = .episode(season: season, number: numbers.min()!, name: name, last: numbers.max()!)
        }
        return all
    }

    /// Journaux, talk-shows, téléréalité, feuilletons : diffusés chaque jour, ils noieraient le reste.
    static let dailyGenres = [10763, 10767, 10764, 10766]

    /// Une nouvelle série sort une fois : seuls les journaux et les talk-shows sont écartés.
    static let newShowGenresExcluded = [10763, 10767]

    /// Pays des dates de sortie, selon la langue (`fr-FR` → `FR`) : un film ne sort pas partout le même jour.
    static func region(_ language: String) -> String {
        language.firstIndex(of: "-").map { String(language[language.index(after: $0)...]) } ?? "FR"
    }

    /// Séries dont on cherche les épisodes : les quarante plus populaires, puis les plus votées. La popularité grimpe
    /// après une sortie, pas avant : une série connue passe donc en plus du plafond.
    static func airingShows(today: [TmdbItem], week: [TmdbItem], airing: [TmdbItem], known: [TmdbItem]) -> [Int] {
        // `/tv/airing_today` et `/tv/on_the_air` ne savent pas écarter un genre.
        let daily = (today + week).filter { Set($0.genreIds ?? []).isDisjoint(with: dailyGenres) }
        var best: [Int: Double] = [:], order: [Int] = []
        for show in daily + airing {
            if best[show.id] == nil { order.append(show.id) }
            best[show.id] = max(best[show.id] ?? 0, show.popularity ?? 0)
        }
        let popular = order.sorted { best[$0]! > best[$1]! }.prefix(40)
        var seen = Set<Int>()
        return (popular + known.map(\.id)).filter { seen.insert($0).inserted }
    }

    /// Titre surtout en lettres latines : sans traduction, TMDB rend le titre d'origine.
    static func isReadable(_ title: String) -> Bool {
        let letters = title.unicodeScalars.filter(\.properties.isAlphabetic)
        return letters.count { $0.value < 0x250 || (0x1E00...0x1EFF).contains($0.value) } * 2 >= letters.count
    }

    /// Nom du jour montré : « Mercredi 30 décembre ».
    static func label(_ day: String, locale: Locale) -> String {
        date(day)?.formatted(.dateTime.weekday(.wide).day().month(.wide).locale(locale)).capitalizedFirst ?? day
    }

    /// « sort aujourd'hui », « sort demain », « sort le 12 janvier » : une alerte peut être montrée des jours avant.
    static func outOn(_ day: String, now: Date = Date(), locale: Locale = L10n.locale, bundle: Bundle = L10n.bundle) -> String {
        if day == RowSpec.isoDay(now) { return String(localized: "sort aujourd'hui", bundle: bundle) }
        if day == RowSpec.isoDay(now.addingTimeInterval(86_400)) { return String(localized: "sort demain", bundle: bundle) }
        let name = date(day)?.formatted(.dateTime.day().month(.wide).locale(locale)) ?? day
        return String(localized: "sort le \(name)", bundle: bundle)
    }

    /// « Diffusion prévue le 13 janv. 2027 » ; `nil` pour un épisode sorti (dès le jour même) ou sans date lisible.
    static func scheduled(_ day: String?, today: String = RowSpec.isoDay(Date()), locale: Locale = L10n.locale, bundle: Bundle = L10n.bundle) -> String? {
        shortDate(day, after: today, locale: locale).map { String(localized: "Diffusion prévue le \($0)", bundle: bundle) }
    }

    /// « Sortie prévue le 13 janv. 2027 » ; `nil` pour un film sorti ou sans date lisible.
    static func releasing(_ day: String?, today: String = RowSpec.isoDay(Date()), locale: Locale = L10n.locale, bundle: Bundle = L10n.bundle) -> String? {
        shortDate(day, after: today, locale: locale).map { String(localized: "Sortie prévue le \($0)", bundle: bundle) }
    }

    /// « 13 janv. 2027 », si ce jour vient après `today`.
    static func shortDate(_ day: String?, after today: String, locale: Locale) -> String? {
        guard let day, day > today else { return nil }
        return date(day)?.formatted(.dateTime.day().month(.abbreviated).year().locale(locale))
    }

    private static func date(_ day: String) -> Date? {
        let parser = DateFormatter()
        parser.locale = Locale(identifier: "en_US_POSIX")
        parser.dateFormat = "yyyy-MM-dd"
        return parser.date(from: day)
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
                          let item = raw.toMediaItem(fallback: path.hasSuffix("tv") ? .tv : .movie), ReleaseCalendar.isReadable(item.title) else { return nil }
                    return CalendarEvent(day: day, item: item, kind: kind, mine: false)
                }
                if page >= found.totalPages { break }
            }
            return await allowedOnly(events) { TitleRef(type: $0.item.type, id: $0.item.id, adult: $0.item.adult) }
        }
        let window = ["release_date.gte": from, "release_date.lte": to, "region": ReleaseCalendar.region(client.language)]
        async let cinema = query("/discover/movie", window.merging(["with_release_type": "3|2"]) { $1 }, .cinema, pages: 3)
        async let digital = query("/discover/movie", window.merging(["with_release_type": "4|5"]) { $1 }, .digital, pages: 2)
        let excluded = ReleaseCalendar.newShowGenresExcluded.map(String.init).joined(separator: ",")
        async let series = query("/discover/tv", ["first_air_date.gte": from, "first_air_date.lte": to, "without_genres": excluded],
                                 .series, pages: 2)
        return try await [cinema, digital, series]
    }

    /// Séries du moment, suivies ou non : TMDB ne cherche que les séries, pas leurs épisodes.
    /// `partial` : une des listes n'a pas répondu.
    func airingShows(from: String, to: String) async -> (shows: [Int], partial: Bool) {
        func list(_ path: String, _ params: [String: String], pages: Int = 1) async -> (items: [TmdbItem], partial: Bool) {
            var found: (items: [TmdbItem], partial: Bool) = ([], false)
            for page in 1...pages {
                if let results = try? await client.list(path: path, params: params, page: page).results { found.items += results } else { found.partial = true }
            }
            return found
        }
        let dates = ["air_date.gte": from, "air_date.lte": to, "without_genres": ReleaseCalendar.dailyGenres.map(String.init).joined(separator: ",")]
        let region = ReleaseCalendar.region(client.language)
        async let today = list("/tv/airing_today", ["region": region])
        async let week = list("/tv/on_the_air", ["region": region])
        async let popular = list("/discover/tv", dates.merging(["sort_by": "popularity.desc"]) { $1 }, pages: 2)
        async let known = list("/discover/tv", dates.merging(["sort_by": "vote_count.desc"]) { $1 }, pages: 2)
        let (a, b, c, d) = await (today, week, popular, known)
        return (ReleaseCalendar.airingShows(today: a.items, week: b.items, airing: c.items, known: d.items), a.partial || b.partial || c.partial || d.partial)
    }

    /// Épisodes qui ont une alerte, et prochain épisode des séries qui en ont une.
    func alertedEpisodes(_ alerts: [EpisodeAlert], from: String, to: String) async -> [CalendarEvent] {
        var events: [CalendarEvent] = []
        for alert in alerts where alert.airDate >= from && alert.airDate <= to {
            guard let show = try? await details(type: .tv, id: alert.showId).item else { continue }
            events.append(CalendarEvent(day: alert.airDate, item: show, kind: .episode(season: alert.season, number: alert.episode, name: ""), mine: true))
        }
        return await allowedOnly(events) { TitleRef(type: .tv, id: $0.item.id, adult: $0.item.adult) }
    }

    /// Films qui ont une alerte, le jour de la sortie choisie.
    func alertedMovies(_ raw: String?, from: String, to: String) async -> [CalendarEvent] {
        var events: [CalendarEvent] = []
        for alert in ReleaseAlerts.movies(raw) where alert.airDate >= from && alert.airDate <= to {
            guard let movie = try? await details(type: .movie, id: alert.id).item else { continue }
            events.append(CalendarEvent(day: alert.airDate, item: movie, kind: alert.release == .cinema ? .cinema : .digital, mine: true))
        }
        return await allowedOnly(events) { TitleRef(type: .movie, id: $0.item.id, adult: $0.item.adult) }
    }

    /// Sorties du planning d'anime-sama ; sans fiche TMDB, une ligne ne mènerait nulle part.
    func animeReleases(_ entries: [AnimePlanning.Entry], from: String, to: String) async -> [CalendarEvent] {
        let events = entries.compactMap { $0.event(from: from, to: to) }
        return await allowedOnly(events) { TitleRef(type: $0.item.type, id: $0.item.id, adult: $0.item.adult) }
    }

    /// Prochains épisodes de ces séries ; une série illisible est ignorée.
    func upcomingEpisodes(_ shows: [Int], from: String, to: String, mine: Bool = true) async -> [CalendarEvent] {
        var events: [CalendarEvent] = []
        for start in stride(from: 0, to: shows.count, by: 6) {
            let found = await withTaskGroup(of: (Int, [CalendarEvent]).self) { group in
                for (place, id) in shows[start..<min(start + 6, shows.count)].enumerated() {
                    group.addTask {
                        guard let details = try? await self.details(type: .tv, id: id), !details.ended, let last = details.seasonNumbers.last,
                              mine || ReleaseCalendar.isReadable(details.item.title) else { return (place, []) }
                        var found: [CalendarEvent] = []
                        // La prochaine saison existe souvent sans épisode daté : l'avant-dernière peut être en cours.
                        for season in Set([last, max(1, last - 1)]).sorted() {
                            let coming = ((try? await self.episodes(tvId: id, season: season)) ?? []).filter { e in e.airDate.map { $0 >= from && $0 <= to } ?? false }
                            // Une quotidienne remplirait la page.
                            found += coming.prefix(12).map { e in
                                CalendarEvent(day: e.airDate ?? "", item: details.item, kind: .episode(season: season, number: e.number, name: e.title), mine: mine)
                            }
                        }
                        return (place, found)
                    }
                }
                var byPlace: [Int: [CalendarEvent]] = [:]
                for await (place, events) in group { byPlace[place] = events }
                return byPlace
            }
            // L'ordre des séries suivies, pas celui des réponses, qui change d'une ouverture à l'autre.
            for place in found.keys.sorted() { events += found[place] ?? [] }
        }
        return await allowedOnly(events) { TitleRef(type: .tv, id: $0.item.id, adult: $0.item.adult) }
    }
}

/// Planning d'anime-sama relu par la Main API (`/anime/planning`).
nonisolated struct AnimePlanning: Decodable, Sendable {
    struct Title: Decodable, Sendable { var type: String; var id: Int }

    struct Entry: Decodable, Sendable {
        var day: String
        var slug: String
        var name: String
        var seasonPath: String
        var lang: String
        var releaseAt: Double?
        var label: String?
        var state: String?
        var estimated: Bool?
        var tmdb: Title?
        var posterPath: String?

        /// L'heure est celle d'ici : une sortie de 23 h 30 à Paris tombe le lendemain plus à l'est.
        func event(from: String, to: String, in zone: TimeZone = .current) -> CalendarEvent? {
            guard let tmdb else { return nil }
            let released = releaseAt.map { Date(timeIntervalSince1970: $0) }
            let day = released.map { RowSpec.isoDay($0, in: zone) } ?? day
            guard day >= from, day <= to else { return nil }
            var calendar = Calendar(identifier: .gregorian)
            calendar.timeZone = zone
            let time = released.map { calendar.dateComponents([.hour, .minute], from: $0) }.map { String(format: "%02d:%02d", $0.hour ?? 0, $0.minute ?? 0) }
            let note: CalendarEvent.AnimeNote? = state == "delayed" ? .delayed : estimated == true ? .estimated : nil
            // « Saison 1 · Épisode 6 » : la saison ne tient pas sous l'affiche.
            let short = (label ?? "").components(separatedBy: " · ").last ?? ""
            return CalendarEvent(day: day,
                                 item: MediaItem(id: tmdb.id, type: tmdb.type == "movie" ? .movie : .tv, title: name, posterPath: posterPath,
                                                 backdropPath: nil, overview: "", rating: nil, year: nil),
                                 kind: .anime(id: "\(slug):\(seasonPath):\(lang)", note: note, time: time,
                                              label: [short, lang.uppercased()].filter { !$0.isEmpty }.joined(separator: " · ")),
                                 mine: false)
        }
    }

    var entries: [Lenient<Entry>]
}

extension MovixApi {
    /// `nil` : panne. Un jour de marge de chaque côté, le tri se fait ensuite sur la date d'ici.
    func animePlanning(from: Date, to: Date) async -> [AnimePlanning.Entry]? {
        let query = ["from": RowSpec.isoDay(from.addingTimeInterval(-86_400)), "to": RowSpec.isoDay(to.addingTimeInterval(86_400))]
        guard let (data, code) = try? await request("GET", "anime/planning", query: query), code == 200 else { return nil }
        return (try? JSONDecoder().decode(AnimePlanning.self, from: data))?.entries.compactMap(\.value)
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

/// Alerte à montrer ; `release` : sortie d'un film, `nil` pour un épisode.
nonisolated struct DueAlert: Sendable, Equatable {
    var id: String
    var title: String
    var season: Int?
    var episode: Int?
    var release: MovieRelease?
    var airDate: String
}

nonisolated extension Library {
    static let alertsKey = "episodeReleaseAlerts"

    /// Séries suivies, la règle du site : « À voir » et reprises. Un favori seul ne compte pas, une alerte vaut pour son épisode.
    static func followedShows(_ values: [String: String], watching: [Int] = []) -> [Int] {
        var seen = Set<Int>()
        let listed = entries(values, .watchlist, .tv).map(\.id)
        return (Array(listed.prefix(100)) + watching.prefix(100)).filter { seen.insert($0).inserted }
    }

    static func alertId(_ showId: Int, _ season: Int, _ episode: Int) -> String { "\(showId)_s\(season)_e\(episode)" }

    static func alertMap(_ raw: String?) -> [String: [String: Any]] {
        (json(raw) as? [String: Any] ?? [:]).compactMapValues { $0 as? [String: Any] }
    }

    static func int(_ any: Any?) -> Int? { (any as? NSNumber)?.intValue ?? (any as? String).flatMap { Int($0) } }

    static func alerts(_ values: [String: String]) -> [EpisodeAlert] {
        // D'abord la cloche de l'épisode : le calendrier garde la première.
        return [alertsKey, ReleaseAlerts.showsKey].flatMap { alertMap(values[$0]) }.compactMap { id, raw in
            guard let show = int(raw["showId"]), let season = int(raw["season"]), let episode = int(raw["episode"]),
                  let date = raw["airDate"] as? String else { return nil }
            return EpisodeAlert(id: id, showId: show, showName: raw["showName"] as? String ?? "", season: season, episode: episode,
                                airDate: String(date.prefix(10)))
        }.sorted { ($0.airDate, $0.id) < ($1.airDate, $1.id) }
    }

    /// Prévenue un jour avant la sortie, comme sur le site.
    static func toggleAlert(_ values: [String: String], show: MediaItem, season: Int, episode: Episode, airDate: String,
                            now: String = now()) -> [String: String?] {
        var map = alertMap(values[alertsKey])
        let id = alertId(show.id, season, episode.number)
        if map.removeValue(forKey: id) == nil {
            var alert: [String: Any] = ["id": id, "showId": String(show.id), "showName": show.title, "season": season, "episode": episode.number,
                                        "airDate": airDate, "notifyBeforeDays": 1, "createdAt": now, "dismissed": false]
            if !episode.title.isEmpty { alert["episodeName"] = episode.title }
            map[id] = alert
        }
        return [alertsKey: text(map)]
    }

    /// Alertes à montrer maintenant, épisodes, films et séries, et les listes mises à jour : celles d'un titre sorti hier
    /// ou avant partent, sauf si sa date n'a pas pu être relue (`fresh` faux) ; une alerte montrée attend 12 h.
    /// Celle d'une série reste, et se tait si l'épisode a déjà sa cloche.
    static func dueAlerts(_ values: [String: String], now date: Date = Date(), in zone: TimeZone = .current,
                          fresh: Bool = true) -> (due: [DueAlert], changes: [String: String?]) {
        let today = RowSpec.isoDay(date, in: zone)
        var due: [DueAlert] = [], changes: [String: String?] = [:]
        let episodes = alertMap(values[alertsKey])
        for key in ReleaseAlerts.keys {
            let all = alertMap(values[key])
            var map = all, shown = false
            for (id, raw) in all {
                // Sans date connue, l'alerte attend.
                guard let airDate = (raw["airDate"] as? String).map({ String($0.prefix(10)) }) else { continue }
                guard airDate >= today else {
                    if fresh, !ReleaseAlerts.isShow(raw) { map[id] = nil }
                    continue
                }
                if ReleaseAlerts.isShow(raw), let show = int(raw["showId"]), let season = int(raw["season"]), let episode = int(raw["episode"]),
                   episodes[alertId(show, season, episode)] != nil { continue }
                if raw["dismissed"] as? Bool == true { continue }
                let days = (raw["notifyBeforeDays"] as? NSNumber)?.doubleValue ?? 0
                guard RowSpec.isoDay(date.addingTimeInterval(days * 86_400), in: zone) >= airDate else { continue }
                if let last = raw["lastNotified"] as? String, last > iso(date.addingTimeInterval(-12 * 3600)) { continue }
                due.append(DueAlert(id: id, title: (raw["showName"] ?? raw["title"]) as? String ?? "", season: int(raw["season"]), episode: int(raw["episode"]),
                                    release: (raw["release"] as? String).flatMap(MovieRelease.init), airDate: airDate))
                map[id]?["lastNotified"] = iso(date)
                shown = true
            }
            if shown || map.count != all.count { changes[key] = text(map) }
        }
        return (due.sorted { ($0.airDate, $0.id) < ($1.airDate, $1.id) }, changes)
    }
}
