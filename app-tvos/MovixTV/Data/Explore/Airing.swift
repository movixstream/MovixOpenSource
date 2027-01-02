import Foundation

/// Heure exacte de sortie d'un épisode, donnée par TVmaze, avec la règle du site
/// (`tvAiringService.ts`, `tvAiring.ts`) ; cas communs : `tests/fixtures/heure-de-sortie.json`. Une panne laisse la date de TMDB décider.
nonisolated enum Airing {
    private struct Show: Decodable {
        struct Externals: Decodable { var imdb: String? }
        var id: Int
        var externals: Externals?
    }

    private struct Entry: Decodable, Sendable {
        var season: Int?
        var number: Int?
        var airdate: String?
        var airtime: String?
        var airstamp: String?
    }

    /// L'heure ne change la réponse que la veille, le jour même et le lendemain, selon le fuseau du pays de diffusion.
    static func matters(_ day: String?, now: Date = Date(), zone: TimeZone = .current) -> Bool {
        guard let day else { return false }
        return [-86_400.0, 0, 86_400].contains { RowSpec.isoDay(now.addingTimeInterval($0), in: zone) == day }
    }

    static func instant(imdb: String, season: Int, episode: Int, day: String, session: URLSession = .shared) async -> Date? {
        guard imdb.wholeMatch(of: /tt\d+/) != nil,
              let found = await get("lookup/shows?imdb=\(imdb)", session),
              let show = try? JSONDecoder().decode(Show.self, from: found), show.externals?.imdb == imdb,
              let list = await get("shows/\(show.id)/episodes", session) else { return nil }
        return instant(in: list, season: season, episode: episode, day: day)
    }

    /// `nil` si TVmaze ne connaît pas l'heure, ou range un autre épisode sous ce numéro (autre date que TMDB).
    static func instant(in data: Data, season: Int, episode: Int, day: String) -> Date? {
        let all = (try? JSONDecoder().decode([Lenient<Entry>].self, from: data))?.compactMap(\.value) ?? []
        guard let entry = all.first(where: { $0.season == season && $0.number == episode }), entry.airdate == day else { return nil }
        return exact(entry.airtime, entry.airstamp)
    }

    /// Sans heure connue, TVmaze en écrit une par défaut dans `airstamp`.
    static func exact(_ airtime: String?, _ airstamp: String?) -> Date? {
        guard airtime?.wholeMatch(of: /([01]\d|2[0-3]):[0-5]\d/) != nil, let airstamp else { return nil }
        return try? Date(airstamp, strategy: .iso8601)
    }

    private static func get(_ path: String, _ session: URLSession) async -> Data? {
        guard let url = URL(string: "https://api.tvmaze.com/" + path),
              let (data, response) = try? await session.data(for: URLRequest(url: url, timeoutInterval: 5)),
              (response as? HTTPURLResponse)?.statusCode == 200 else { return nil }
        return data
    }

    /// « À venir · aujourd’hui à 21:00 » ; `nil` si l'épisode est sorti.
    static func upcoming(_ instant: Date, now: Date = Date(), zone: TimeZone = .current, locale: Locale = L10n.locale,
                         bundle: Bundle = L10n.bundle) -> String? {
        guard now < instant else { return nil }
        let clock = DateFormatter()
        clock.locale = locale
        clock.timeZone = zone
        clock.dateFormat = locale.language.languageCode == .french ? "HH:mm" : "hh:mm a"
        let time = clock.string(from: instant)
        let today = RowSpec.isoDay(now, in: zone), day = RowSpec.isoDay(instant, in: zone)
        if day == today { return String(localized: "À venir · aujourd’hui à \(time)", bundle: bundle) }
        if day == RowSpec.isoDay(now.addingTimeInterval(86_400), in: zone) { return String(localized: "À venir · demain à \(time)", bundle: bundle) }
        let date = ReleaseCalendar.shortDate(day, after: today, locale: locale) ?? day
        return String(localized: "À venir · \(date) à \(time)", bundle: bundle)
    }
}
