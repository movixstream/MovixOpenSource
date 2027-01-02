import Foundation
import Testing
@testable import MovixTV

/// Explorer : filtres, sagas, Top 10, calendrier, alertes et anti-spoiler.
struct ExploreTests {
    private func movie(_ id: Int, year: String? = "2020") -> MediaItem {
        MediaItem(id: id, type: .movie, title: "F\(id)", posterPath: nil, backdropPath: nil, overview: "", rating: nil, year: year, releasedOn: year.map { "\($0)-12-20" })
    }

    private func episode(_ number: Int, title: String = "Le Nom", airDate: String? = nil) -> Episode {
        var episode = Episode(number: number, title: title, overview: "Résumé", stillPath: "/s.jpg", runtime: nil)
        episode.airDate = airDate
        return episode
    }

    // MARK: Filtres

    @Test func filtersBecomeADiscoverQuery() {
        var filter = DiscoverFilter(type: .tv, genres: [18, 16], sort: .rating, years: 1990...1999, minRating: 7, origin: .korean, provider: 8)
        let p = filter.spec.params
        #expect(filter.spec.path == "/discover/tv")
        #expect(p["with_genres"] == "16,18")
        #expect(p["sort_by"] == "vote_average.desc")
        #expect(p["first_air_date.gte"] == "1990-01-01")
        #expect(p["first_air_date.lte"] == "1999-12-31")
        #expect(p["vote_average.gte"] == "7")
        #expect(p["vote_count.gte"] == "100")
        #expect(p["with_origin_country"] == "KR")
        #expect(p["with_watch_providers"] == "8" && p["watch_region"] == "FR")
        filter = DiscoverFilter(sort: .newest)
        #expect(filter.spec.params["primary_release_date.lte"] == "-0")
        #expect(DiscoverFilter().spec.params["vote_count.gte"] == nil)
    }

    @Test func genresFollowTheType() {
        let tv = DiscoverFilter(type: .movie, genres: [28, 18, 27]).with(type: .tv)
        #expect(tv.type == .tv)
        // L'horreur n'existe pas en série.
        #expect(tv.genres == [10759, 18])
        #expect(tv.with(type: .movie).genres == [28, 18])
    }

    // MARK: Sagas

    @Test func sagaFilmsAreInReleaseOrder() throws {
        let json = #"{"id":10,"name":"S","parts":[{"id":3,"title":"C","release_date":""},{"id":2,"title":"B","release_date":"1980-05-20"},{"id":1,"title":"A","release_date":"1977-05-25"}]}"#
        let saga = try JSONDecoder().decode(TmdbSaga.self, from: Data(json.utf8)).saga
        #expect(saga.films.map(\.id) == [1, 2, 3])
        #expect(saga.films.allSatisfy { $0.type == .movie })
    }

    @Test func sagaProgressSkipsUnreleasedFilms() {
        let films = [movie(1, year: "2001"), movie(2, year: "2002"), movie(3, year: "2030"), movie(4, year: nil)]
        var progress = SagaProgress(films, values: ["watched_movie": #"[{"id":1}]"#], today: "2026-05-01")
        #expect(progress.watched == [1])
        #expect(progress.next?.id == 2)
        progress = SagaProgress(films, values: ["watched_movie": #"[{"id":1},{"id":2}]"#], today: "2026-05-01")
        #expect(progress.next == nil)
        // Sorti en décembre : pas proposé dès janvier de la même année.
        progress = SagaProgress(films, values: ["watched_movie": #"[{"id":1},{"id":2}]"#], today: "2030-01-05")
        #expect(progress.next == nil)
        // « Vu » retiré d'un film regardé jusqu'au bout.
        progress = SagaProgress(films, values: ["progress_1": #"{"position":100,"duration":100,"timestamp":"t"}"#], today: "2026-05-01")
        #expect(progress.watched.isEmpty)
    }

    @Test func sagasAreSavedInTheSiteFormat() throws {
        let saga = Saga(id: 10, name: "Star Wars", posterPath: "/p.jpg")
        let saved = try #require(Library.toggleSaga([:], .watchlist, saga, now: "t")["watchlist_collections"] ?? nil)
        #expect(saved.contains(#""type":"collection""#))
        let values = ["watchlist_collections": saved]
        #expect(Library.sagas(values, .watchlist).map(\.name) == ["Star Wars"])
        #expect(Library.sagas(values, .favorites).isEmpty)
        #expect(Library.toggleSaga(values, .watchlist, saga)["watchlist_collections"] == "[]")
    }

    @Test func sagasKeepTheirDateTheLastAddedFirst() throws {
        let first = try #require(Library.toggleSaga([:], .watchlist, Saga(id: 10, name: "A", posterPath: nil), now: "2026-01-01")["watchlist_collections"] ?? nil)
        let both = try #require(Library.toggleSaga(["watchlist_collections": first], .watchlist, Saga(id: 11, name: "B", posterPath: nil), now: "2026-02-01")["watchlist_collections"] ?? nil)
        let dated = Library.datedSagas(["watchlist_collections": both], .watchlist)
        #expect(dated.map(\.saga.id) == [11, 10])
        #expect(dated.map(\.added) == ["2026-02-01", "2026-01-01"])
    }

    // MARK: Top 10

    @Test func topTenIgnoresUnreadableEntries() throws {
        let json = #"{"top10":[{"contentId":"12","title":"A","posterPath":"/a.jpg","releaseDate":"2024-01-02"},{"contentId":"x","title":"B"},{"title":"C"}]}"#
        let items = try TopTen.parse(Data(json.utf8), kind: .anime)
        #expect(items.map(\.key) == ["tv:12"])
        #expect(items.first?.year == "2024")
    }

    // MARK: Calendrier

    @Test func calendarKeepsATitleOnceAndFollowedTitlesFirst() {
        func event(_ id: Int, _ day: String, _ kind: CalendarEvent.Kind = .cinema, mine: Bool = false) -> CalendarEvent {
            CalendarEvent(day: day, item: movie(id), kind: kind, mine: mine)
        }
        let days = ReleaseCalendar.merge([[event(1, "2026-01-02"), event(2, "2026-01-01"), event(9, "2026-03-01")],
                                          [event(1, "2026-01-05", .digital), event(3, "2026-01-02", .digital, mine: true)]],
                                         from: "2026-01-01", to: "2026-01-31")
        #expect(days.map(\.day) == ["2026-01-01", "2026-01-02"])
        #expect(days[1].events.map(\.item.id) == [3, 1])
        let named = { Saga(id: 1, name: $0).title }
        #expect(named("Harry Potter - Saga") == "Harry Potter" && named("Star Wars - Collection") == "Star Wars" && named("Alien Collection") == "Alien")
        #expect(named("La Saga du siècle") == "La Saga du siècle" && named("Collection") == "Collection")
        #expect(ReleaseCalendar.label("2026-12-30", locale: Locale(identifier: "fr_FR")) == "Mercredi 30 décembre")
    }

    // MARK: Alertes

    @Test func alertsToggle() throws {
        var show = movie(7)
        show.type = .tv
        let added = try #require(Library.toggleAlert([:], show: show, season: 2, episode: episode(3), airDate: "2026-05-01")[Library.alertsKey] ?? nil)
        #expect(SyncMerge.isSynced(Library.alertsKey))
        let alert = try #require(Library.alerts([Library.alertsKey: added]).first)
        #expect(alert == EpisodeAlert(id: "7_s2_e3", showId: 7, showName: "F7", season: 2, episode: 3, airDate: "2026-05-01"))
        #expect(Library.toggleAlert([Library.alertsKey: added], show: show, season: 2, episode: episode(3), airDate: "2026-05-01")[Library.alertsKey] == "{}")
    }

    @Test func alertsAreShownOnTheirDayThenLeave() throws {
        let day = try #require(ISO8601DateFormatter().date(from: "2026-05-01T12:00:00Z"))
        let json = #"{"7_s1_e1":{"showId":"7","showName":"A","season":1,"episode":1,"airDate":"2026-05-01"},"8_s1_e1":{"showId":8,"season":1,"episode":1,"airDate":"2026-05-03"},"9_s1_e1":{"showId":"9","season":1,"episode":1,"airDate":"2026-04-20"}}"#
        let first = Library.dueAlerts([Library.alertsKey: json], now: day, in: .gmt)
        #expect(first.due.map(\.id) == ["7_s1_e1"])
        let after = try #require(first.changes[Library.alertsKey] ?? nil)
        #expect(Library.alerts([Library.alertsKey: after]).map(\.showId) == [7, 8])
        // Montrée : elle attend.
        let second = Library.dueAlerts([Library.alertsKey: after], now: day.addingTimeInterval(3600), in: .gmt)
        #expect(second.due.isEmpty && second.changes.isEmpty)
    }

    /// En soirée à Montréal, il est déjà demain en UTC : le jour est celui de l'appareil.
    @Test func daysFollowTheDevice() throws {
        let evening = try #require(ISO8601DateFormatter().date(from: "2026-05-02T01:00:00Z"))
        let montreal = try #require(TimeZone(identifier: "America/Montreal"))
        #expect(RowSpec.isoDay(evening, in: montreal) == "2026-05-01")
        #expect(RowSpec.isoDay(evening, in: .gmt) == "2026-05-02")
    }

    // MARK: Anti-spoiler

    @Test func spoilersAreMaskedUntilWatched() {
        let on = AntiSpoiler().toggled()
        #expect(AntiSpoiler.read([AntiSpoiler.key: on.encoded]) == on)
        let hidden = on.masked(episode(1), watched: false)
        #expect(hidden.title.isEmpty && hidden.overview.isEmpty && hidden.stillPath == nil)
        #expect(on.masked(episode(1), watched: true).title == "Le Nom")
        #expect(AntiSpoiler().masked(episode(1), watched: false).title == "Le Nom")
        // Réglage du site incomplet : le reste est désactivé.
        let partial = AntiSpoiler.read([AntiSpoiler.key: #"{"enabled":true,"episodeNames":true}"#])
        #expect(partial.masked(episode(1), watched: false).stillPath != nil)
        #expect(!on.toggled().enabled && on.toggled().episodeNames)
    }

    /// Résumé de la série et noms de saisons : cachés avec les réglages des épisodes, comme sur le site.
    @Test func showOverviewAndSeasonNamesFollowTheEpisodeSettings() {
        let on = AntiSpoiler().toggled()
        #expect(on.hidesShowOverview && on.hidesSeasonNames)
        #expect(!AntiSpoiler().hidesShowOverview && !AntiSpoiler().hidesSeasonNames)
    }

    // MARK: Heure exacte de sortie

    @Test func exactAirTimeComesFromTvmaze() throws {
        let list = Data(#"[{"season":1,"number":2,"airdate":"2026-05-01","airtime":"21:00","airstamp":"2026-05-02T01:00:00+00:00"},{"season":1,"number":3,"airdate":"2026-05-08","airtime":"","airstamp":"2026-05-08T16:00:00+00:00"},"oops"]"#.utf8)
        let instant = try #require(Airing.instant(in: list, season: 1, episode: 2, day: "2026-05-01"))
        #expect(instant == ISO8601DateFormatter().date(from: "2026-05-02T01:00:00Z"))
        // Autre découpage que TMDB, ou heure inconnue : la date seule décide.
        #expect(Airing.instant(in: list, season: 1, episode: 2, day: "2026-05-02") == nil)
        #expect(Airing.instant(in: list, season: 1, episode: 3, day: "2026-05-08") == nil)
        let fr = Locale(identifier: "fr")
        #expect(Airing.upcoming(instant, now: instant.addingTimeInterval(-60), locale: fr, bundle: .main) != nil)
        #expect(Airing.upcoming(instant, now: instant, locale: fr, bundle: .main) == nil)
    }

    /// Cas communs : `tests/fixtures/heure-de-sortie.json`.
    @Test func sharedAirTimes() throws {
        let root = URL(filePath: #filePath).deletingLastPathComponent().deletingLastPathComponent().deletingLastPathComponent()
        let data = try Data(contentsOf: root.appending(path: "tests/fixtures/heure-de-sortie.json"))
        let zone = try #require(TimeZone(identifier: "Europe/Brussels"))
        for c in try #require(JSONSerialization.jsonObject(with: data) as? [[String: Any]]) {
            let name = c["name"] as? String ?? "", day = c["airDate"] as? String
            let now = try Date(#require(c["now"] as? String), strategy: .iso8601)
            #expect(Airing.matters(day, now: now, zone: zone) == c["needsTime"] as? Bool, "\(name)")
            let instant = c["needsTime"] as? Bool == true ? Airing.exact(c["airtime"] as? String, c["airstamp"] as? String) : nil
            for (code, region) in [("fr", "fr_FR"), ("en", "en_US")] {
                let bundle = try #require(Bundle.main.path(forResource: code, ofType: "lproj").flatMap(Bundle.init(path:)))
                let locale = Locale(identifier: region)
                let said = instant.map { Airing.upcoming($0, now: now, zone: zone, locale: locale, bundle: bundle) }
                    ?? ReleaseCalendar.scheduled(day, today: RowSpec.isoDay(now, in: zone), locale: locale, bundle: bundle)
                #expect(said?.replacing("\u{202F}", with: " ") == c[code] as? String, "\(name)")
            }
        }
    }

    /// Mêmes cas que « missing » dans `sources.json`.
    @Test func languageIsMissingOnlyWhenEverySourceSaysItsOwn() {
        #expect(Lang.missing(.vf, launched: .vostfr, known: [.vostfr, .vo]))
        #expect(!Lang.missing(.vf, launched: .vostfr, known: [.vostfr, .vf]))
        #expect(!Lang.missing(.vf, launched: .vostfr, known: [.vostfr, .unknown]))
        #expect(!Lang.missing(.vf, launched: .unknown, known: [.unknown]) && !Lang.missing(.vf, launched: .vf, known: [.vf]))
    }

    @Test func airTimeIsOnlyAskedAroundTheDay() throws {
        let now = try #require(ISO8601DateFormatter().date(from: "2026-05-10T12:00:00Z"))
        #expect(Airing.matters("2026-05-09", now: now) && Airing.matters("2026-05-10", now: now) && Airing.matters("2026-05-11", now: now))
        #expect(!Airing.matters("2026-05-20", now: now) && !Airing.matters("2026-04-20", now: now) && !Airing.matters(nil, now: now))
    }

    @Test func alertBannerSaysTheDay() throws {
        let now = try #require(ISO8601DateFormatter().date(from: "2026-05-01T12:00:00Z"))
        func out(_ day: String) -> String { ReleaseCalendar.outOn(day, now: now, locale: Locale(identifier: "fr"), bundle: .main) }
        #expect(Set([out("2026-05-01"), out("2026-05-02"), out("2026-05-04")]).count == 3)
        #expect(out("2026-05-04").contains("4 mai"))
    }

    @Test func nextEpisodeSettingHidesNameAndImage() {
        var rules = AntiSpoiler()
        rules.enabled = true
        rules.nextEpisodeInfo = true
        let next = rules.maskedNext(episode(4), watched: false)
        #expect(next.title.isEmpty && next.stillPath == nil)
        #expect(rules.masked(episode(4), watched: false).title == "Le Nom")
        #expect(rules.maskedNext(episode(4), watched: true).title == "Le Nom")
    }

    @Test func onlyClosingCreditsGiveWayToTheNextEpisode() {
        let opening = MediaSegment(kind: .credits, start: 60, end: 120), closing = MediaSegment(kind: .credits, start: 1300, end: 1400)
        #expect(!PlaybackRules.isClosing(opening, duration: 1440) && PlaybackRules.isClosing(closing, duration: 1440))
    }
}
