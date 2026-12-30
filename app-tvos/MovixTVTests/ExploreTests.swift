import Foundation
import Testing
@testable import MovixTV

/// Explorer : filtres, sagas, Top 10, calendrier, alertes et anti-spoiler.
struct ExploreTests {
    private func movie(_ id: Int, year: String? = "2020") -> MediaItem {
        MediaItem(id: id, type: .movie, title: "F\(id)", posterPath: nil, backdropPath: nil, overview: "", rating: nil, year: year)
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
        #expect(filter.spec.params["primary_release_date.lte"] == "@today")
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
        var progress = SagaProgress(films, values: ["watched_movie": #"[{"id":1}]"#], year: 2026)
        #expect(progress.watched == [1])
        #expect(progress.next?.id == 2)
        progress = SagaProgress(films, values: ["watched_movie": #"[{"id":1},{"id":2}]"#], year: 2026)
        #expect(progress.next == nil)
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
        #expect(first.due.map(\.showId) == [7])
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
}
