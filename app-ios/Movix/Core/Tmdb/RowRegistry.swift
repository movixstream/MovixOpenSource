import Foundation

/// Registre des rangées TMDB & Animés (port fidèle de `app-tv/.../RowRegistry.kt`).
enum RowRegistry {
  static let defaultVisibleRows = 6
  static let africanCountries = "NG|ZA|GH|KE|EG|MA|DZ|TN|SN|CI|CM|ET|UG|TZ|RW|CD"

  private static func today() -> String {
    isoDate(Date())
  }

  private static func daysAgo(_ days: Int) -> String {
    let date = Calendar(identifier: .gregorian).date(byAdding: .day, value: -days, to: Date()) ?? Date()
    return isoDate(date)
  }

  private static func isoDate(_ date: Date) -> String {
    let fmt = DateFormatter()
    fmt.calendar = Calendar(identifier: .gregorian)
    fmt.timeZone = TimeZone(secondsFromGMT: 0)
    fmt.dateFormat = "yyyy-MM-dd"
    return fmt.string(from: date)
  }

  private static func fixed(_ dict: [String: String]) -> @Sendable () -> [String: String] {
    { dict }
  }

  private static let rows: [RowSpec] = [
    // MARK: Accueil
    RowSpec(
      id: "tendances",
      title: "Tendances du jour",
      path: "/trending/all/day",
      fallbackType: .movie
    ),
    RowSpec(
      id: "nollywood",
      title: "Nollywood, le meilleur du Nigéria",
      path: "/discover/movie",
      fallbackType: .movie,
      collection: true,
      params: fixed([
        "with_origin_country": "NG",
        "sort_by": "popularity.desc",
        "vote_count.gte": "3",
      ])
    ),
    RowSpec(
      id: "k-series",
      title: "Séoul à l’écran",
      path: "/discover/tv",
      fallbackType: .tv,
      collection: true,
      params: fixed([
        "with_original_language": "ko",
        "sort_by": "popularity.desc",
        "vote_count.gte": "20",
      ])
    ),
    RowSpec(
      id: "animes",
      title: "Animés",
      path: "/discover/tv",
      fallbackType: .tv,
      collection: true,
      params: fixed([
        "with_genres": "16",
        "with_original_language": "ja",
        "sort_by": "popularity.desc",
        "vote_count.gte": "20",
      ])
    ),
    RowSpec(
      id: "action-inde",
      title: "Films d’action indiens",
      path: "/discover/movie",
      fallbackType: .movie,
      collection: true,
      params: fixed([
        "with_origin_country": "IN",
        "with_genres": "28",
        "sort_by": "popularity.desc",
        "vote_count.gte": "15",
      ])
    ),
    RowSpec(
      id: "action-asie",
      title: "Action asiatique",
      path: "/discover/movie",
      fallbackType: .movie,
      collection: true,
      params: fixed([
        "with_origin_country": "KR|JP|CN|HK|TW|TH|ID|VN",
        "with_genres": "28",
        "sort_by": "popularity.desc",
        "vote_count.gte": "15",
      ])
    ),
    RowSpec(
      id: "films-recents",
      title: "Films récents",
      path: "/discover/movie",
      fallbackType: .movie,
      collection: true,
      params: {
        [
          "primary_release_date.gte": daysAgo(120),
          "primary_release_date.lte": today(),
          "sort_by": "popularity.desc",
          "vote_count.gte": "20",
        ]
      }
    ),
    RowSpec(
      id: "series-recentes",
      title: "Séries récentes",
      path: "/discover/tv",
      fallbackType: .tv,
      collection: true,
      params: {
        [
          "first_air_date.gte": daysAgo(180),
          "first_air_date.lte": today(),
          "sort_by": "popularity.desc",
          "vote_count.gte": "10",
        ]
      }
    ),
    RowSpec(
      id: "films",
      title: "Films populaires",
      path: "/movie/popular",
      fallbackType: .movie
    ),
    RowSpec(
      id: "series",
      title: "Séries populaires",
      path: "/tv/popular",
      fallbackType: .tv
    ),
    RowSpec(
      id: "top-films",
      title: "Films les mieux notés",
      path: "/movie/top_rated",
      fallbackType: .movie
    ),

    // MARK: Films
    RowSpec(
      id: "films-selection",
      title: "Notre sélection du jour",
      path: "/trending/movie/week",
      fallbackType: .movie
    ),
    RowSpec(
      id: "films-top10",
      title: "Top 10 des films aujourd’hui",
      path: "/trending/movie/day",
      fallbackType: .movie,
      layout: .rank,
      limit: 10,
      dedupe: false
    ),
    RowSpec(
      id: "comedies",
      title: "Comédies",
      path: "/discover/movie",
      fallbackType: .movie,
      collection: true,
      params: fixed(["with_genres": "35", "sort_by": "popularity.desc", "vote_count.gte": "50"])
    ),
    RowSpec(
      id: "thrillers",
      title: "Thrillers",
      path: "/discover/movie",
      fallbackType: .movie,
      collection: true,
      params: fixed(["with_genres": "53", "sort_by": "popularity.desc", "vote_count.gte": "50"])
    ),
    RowSpec(
      id: "science-fiction",
      title: "Science-fiction",
      path: "/discover/movie",
      fallbackType: .movie,
      collection: true,
      params: fixed(["with_genres": "878", "sort_by": "popularity.desc", "vote_count.gte": "50"])
    ),
    RowSpec(
      id: "animation",
      title: "Animation",
      path: "/discover/movie",
      fallbackType: .movie,
      collection: true,
      params: fixed(["with_genres": "16", "sort_by": "popularity.desc", "vote_count.gte": "50"])
    ),
    RowSpec(
      id: "horreur",
      title: "Horreur",
      path: "/discover/movie",
      fallbackType: .movie,
      collection: true,
      params: fixed(["with_genres": "27", "sort_by": "popularity.desc", "vote_count.gte": "50"])
    ),
    RowSpec(
      id: "drames",
      title: "Drames",
      path: "/discover/movie",
      fallbackType: .movie,
      collection: true,
      params: fixed(["with_genres": "18", "sort_by": "popularity.desc", "vote_count.gte": "50"])
    ),
    RowSpec(
      id: "documentaires",
      title: "Documentaires",
      path: "/discover/movie",
      fallbackType: .movie,
      collection: true,
      params: fixed(["with_genres": "99", "sort_by": "popularity.desc", "vote_count.gte": "20"])
    ),
    RowSpec(
      id: "films-francais",
      title: "Films français",
      path: "/discover/movie",
      fallbackType: .movie,
      collection: true,
      params: fixed(["with_origin_country": "FR", "sort_by": "popularity.desc", "vote_count.gte": "20"])
    ),
    RowSpec(
      id: "action",
      title: "Films d’action",
      path: "/discover/movie",
      fallbackType: .movie,
      collection: true,
      params: fixed(["with_genres": "28", "sort_by": "popularity.desc", "vote_count.gte": "100"])
    ),
    RowSpec(
      id: "romance",
      title: "Romance",
      path: "/discover/movie",
      fallbackType: .movie,
      collection: true,
      params: fixed(["with_genres": "10749", "sort_by": "popularity.desc", "vote_count.gte": "50"])
    ),
    RowSpec(
      id: "aventure",
      title: "Aventure",
      path: "/discover/movie",
      fallbackType: .movie,
      collection: true,
      params: fixed(["with_genres": "12", "sort_by": "popularity.desc", "vote_count.gte": "50"])
    ),
    RowSpec(
      id: "films-policier",
      title: "Policier",
      path: "/discover/movie",
      fallbackType: .movie,
      collection: true,
      params: fixed(["with_genres": "80", "sort_by": "popularity.desc", "vote_count.gte": "50"])
    ),
    RowSpec(
      id: "films-fantastique",
      title: "Fantastique",
      path: "/discover/movie",
      fallbackType: .movie,
      collection: true,
      params: fixed(["with_genres": "14", "sort_by": "popularity.desc", "vote_count.gte": "50"])
    ),
    RowSpec(
      id: "films-famille",
      title: "En famille",
      path: "/discover/movie",
      fallbackType: .movie,
      collection: true,
      params: fixed(["with_genres": "10751", "sort_by": "popularity.desc", "vote_count.gte": "50"])
    ),
    RowSpec(
      id: "films-guerre",
      title: "Guerre",
      path: "/discover/movie",
      fallbackType: .movie,
      collection: true,
      params: fixed(["with_genres": "10752", "sort_by": "popularity.desc", "vote_count.gte": "50"])
    ),

    // MARK: Séries
    RowSpec(
      id: "series-selection",
      title: "Notre sélection du jour",
      path: "/trending/tv/week",
      fallbackType: .tv
    ),
    RowSpec(
      id: "series-top10",
      title: "Top 10 des séries aujourd’hui",
      path: "/trending/tv/day",
      fallbackType: .tv,
      layout: .rank,
      limit: 10,
      dedupe: false
    ),
    RowSpec(
      id: "top-series",
      title: "Séries les mieux notés",
      path: "/tv/top_rated",
      fallbackType: .tv
    ),
    RowSpec(
      id: "series-action",
      title: "Action et aventure",
      path: "/discover/tv",
      fallbackType: .tv,
      collection: true,
      params: fixed(["with_genres": "10759", "sort_by": "popularity.desc", "vote_count.gte": "50"])
    ),
    RowSpec(
      id: "series-policier",
      title: "Policier",
      path: "/discover/tv",
      fallbackType: .tv,
      collection: true,
      params: fixed(["with_genres": "80", "sort_by": "popularity.desc", "vote_count.gte": "50"])
    ),
    RowSpec(
      id: "series-sf-fantastique",
      title: "Science-fiction et fantastique",
      path: "/discover/tv",
      fallbackType: .tv,
      collection: true,
      params: fixed(["with_genres": "10765", "sort_by": "popularity.desc", "vote_count.gte": "50"])
    ),
    RowSpec(
      id: "series-comedies",
      title: "Comédies",
      path: "/discover/tv",
      fallbackType: .tv,
      collection: true,
      params: fixed(["with_genres": "35", "sort_by": "popularity.desc", "vote_count.gte": "50"])
    ),
    RowSpec(
      id: "series-drames",
      title: "Drames",
      path: "/discover/tv",
      fallbackType: .tv,
      collection: true,
      params: fixed(["with_genres": "18", "sort_by": "popularity.desc", "vote_count.gte": "50"])
    ),
    RowSpec(
      id: "series-documentaires",
      title: "Documentaires",
      path: "/discover/tv",
      fallbackType: .tv,
      collection: true,
      params: fixed(["with_genres": "99", "sort_by": "popularity.desc", "vote_count.gte": "20"])
    ),
    RowSpec(
      id: "series-francaises",
      title: "Séries françaises",
      path: "/discover/tv",
      fallbackType: .tv,
      collection: true,
      params: fixed(["with_origin_country": "FR", "sort_by": "popularity.desc", "vote_count.gte": "20"])
    ),
    RowSpec(
      id: "series-en-cours",
      title: "En cours de diffusion",
      path: "/tv/on_the_air",
      fallbackType: .tv
    ),
    RowSpec(
      id: "series-animees",
      title: "Séries animées",
      path: "/discover/tv",
      fallbackType: .tv,
      collection: true,
      params: fixed(["with_genres": "16", "sort_by": "popularity.desc", "vote_count.gte": "50"])
    ),
    RowSpec(
      id: "series-mystere",
      title: "Mystère",
      path: "/discover/tv",
      fallbackType: .tv,
      collection: true,
      params: fixed(["with_genres": "9648", "sort_by": "popularity.desc", "vote_count.gte": "50"])
    ),
    RowSpec(
      id: "series-familiales",
      title: "En famille",
      path: "/discover/tv",
      fallbackType: .tv,
      collection: true,
      params: fixed(["with_genres": "10751", "sort_by": "popularity.desc", "vote_count.gte": "30"])
    ),
    RowSpec(
      id: "series-jeunesse",
      title: "Jeunesse",
      path: "/discover/tv",
      fallbackType: .tv,
      collection: true,
      params: fixed(["with_genres": "10762", "sort_by": "popularity.desc", "vote_count.gte": "20"])
    ),
    RowSpec(
      id: "series-mini",
      title: "Mini-séries",
      path: "/discover/tv",
      fallbackType: .tv,
      collection: true,
      params: fixed(["with_type": "2", "sort_by": "popularity.desc", "vote_count.gte": "50"])
    ),
    RowSpec(
      id: "series-telerealite",
      title: "Téléréalité",
      path: "/discover/tv",
      fallbackType: .tv,
      collection: true,
      params: fixed(["with_genres": "10764", "sort_by": "popularity.desc", "vote_count.gte": "10"])
    ),
    RowSpec(
      id: "series-guerre-politique",
      title: "Guerre et politique",
      path: "/discover/tv",
      fallbackType: .tv,
      collection: true,
      params: fixed(["with_genres": "10768", "sort_by": "popularity.desc", "vote_count.gte": "20"])
    ),

    // MARK: Animés
    RowSpec(
      id: "animes-en-cours",
      title: "Diffusion en cours",
      path: "/discover/tv",
      fallbackType: .tv,
      collection: true,
      params: {
        [
          "with_genres": "16",
          "with_original_language": "ja",
          "air_date.gte": daysAgo(30),
          "air_date.lte": today(),
          "sort_by": "popularity.desc",
          "vote_count.gte": "5",
        ]
      }
    ),
    RowSpec(
      id: "animes-vf",
      title: "Disponibles en VF",
      path: "/anime/catalogue",
      fallbackType: .tv,
      collection: true,
      source: .animeCatalogue,
      params: fixed(["lang": "vf", "sort": "recent"])
    ),
    RowSpec(
      id: "animes-top10",
      title: "Top 10 des animés les mieux notés",
      path: "/discover/tv",
      fallbackType: .tv,
      layout: .rank,
      limit: 10,
      dedupe: false,
      params: fixed([
        "with_genres": "16",
        "with_original_language": "ja",
        "sort_by": "vote_average.desc",
        "vote_count.gte": "500",
      ])
    ),
    RowSpec(
      id: "animes-nouveaux",
      title: "Nouveaux animés",
      path: "/discover/tv",
      fallbackType: .tv,
      collection: true,
      params: {
        [
          "with_genres": "16",
          "with_original_language": "ja",
          "first_air_date.gte": daysAgo(365),
          "first_air_date.lte": today(),
          "sort_by": "popularity.desc",
          "vote_count.gte": "5",
        ]
      }
    ),
    RowSpec(
      id: "animes-films",
      title: "Films d’animation japonais",
      path: "/discover/movie",
      fallbackType: .movie,
      collection: true,
      params: fixed([
        "with_genres": "16",
        "with_original_language": "ja",
        "sort_by": "popularity.desc",
        "vote_count.gte": "50",
      ])
    ),
    RowSpec(
      id: "animes-catalogue",
      title: "Tout le catalogue anime",
      path: "/anime/catalogue",
      fallbackType: .tv,
      collection: true,
      source: .animeCatalogue,
      params: fixed(["sort": "recent"])
    ),
    RowSpec(
      id: "animes-action",
      title: "Action et aventure",
      path: "/discover/tv",
      fallbackType: .tv,
      collection: true,
      params: fixed(["with_genres": "16,10759", "with_original_language": "ja", "sort_by": "popularity.desc", "vote_count.gte": "20"])
    ),
    RowSpec(
      id: "animes-comedies",
      title: "Comédies",
      path: "/discover/tv",
      fallbackType: .tv,
      collection: true,
      params: fixed(["with_genres": "16,35", "with_original_language": "ja", "sort_by": "popularity.desc", "vote_count.gte": "20"])
    ),
    RowSpec(
      id: "animes-sf-fantastique",
      title: "Science-fiction et fantastique",
      path: "/discover/tv",
      fallbackType: .tv,
      collection: true,
      params: fixed(["with_genres": "16,10765", "with_original_language": "ja", "sort_by": "popularity.desc", "vote_count.gte": "20"])
    ),
    RowSpec(
      id: "animes-drames",
      title: "Drames",
      path: "/discover/tv",
      fallbackType: .tv,
      collection: true,
      params: fixed(["with_genres": "16,18", "with_original_language": "ja", "sort_by": "popularity.desc", "vote_count.gte": "20"])
    ),
    RowSpec(
      id: "animes-classiques",
      title: "Les classiques",
      path: "/discover/tv",
      fallbackType: .tv,
      collection: true,
      params: fixed([
        "with_genres": "16",
        "with_original_language": "ja",
        "first_air_date.lte": "2009-12-31",
        "sort_by": "popularity.desc",
        "vote_count.gte": "100",
      ])
    ),
    RowSpec(
      id: "animes-mystere",
      title: "Mystère",
      path: "/discover/tv",
      fallbackType: .tv,
      collection: true,
      params: fixed(["with_genres": "16,9648", "with_original_language": "ja", "sort_by": "popularity.desc", "vote_count.gte": "20"])
    ),
    RowSpec(
      id: "animes-populaires",
      title: "Les plus populaires",
      path: "/discover/tv",
      fallbackType: .tv,
      collection: true,
      params: fixed(["with_genres": "16", "with_original_language": "ja", "sort_by": "popularity.desc", "vote_count.gte": "50"])
    ),
    RowSpec(
      id: "animes-mieux-notes",
      title: "Les mieux notés",
      path: "/discover/tv",
      fallbackType: .tv,
      collection: true,
      params: fixed(["with_genres": "16", "with_original_language": "ja", "sort_by": "vote_average.desc", "vote_count.gte": "200"])
    ),
    RowSpec(
      id: "animes-jeunesse",
      title: "Jeunesse",
      path: "/discover/tv",
      fallbackType: .tv,
      collection: true,
      params: fixed(["with_genres": "16,10762", "with_original_language": "ja", "sort_by": "popularity.desc", "vote_count.gte": "20"])
    ),
    RowSpec(
      id: "animes-policier",
      title: "Policier",
      path: "/discover/tv",
      fallbackType: .tv,
      collection: true,
      params: fixed(["with_genres": "16,80", "with_original_language": "ja", "sort_by": "popularity.desc", "vote_count.gte": "20"])
    ),
    RowSpec(
      id: "animes-annees-2010",
      title: "Les années 2010",
      path: "/discover/tv",
      fallbackType: .tv,
      collection: true,
      params: fixed([
        "with_genres": "16",
        "with_original_language": "ja",
        "first_air_date.gte": "2010-01-01",
        "first_air_date.lte": "2019-12-31",
        "sort_by": "popularity.desc",
        "vote_count.gte": "50",
      ])
    ),
    RowSpec(
      id: "animes-termines",
      title: "Séries terminées",
      path: "/discover/tv",
      fallbackType: .tv,
      collection: true,
      params: fixed(["with_genres": "16", "with_original_language": "ja", "with_status": "3", "sort_by": "popularity.desc", "vote_count.gte": "50"])
    ),
    RowSpec(
      id: "animes-films-recents",
      title: "Films d’animation récents",
      path: "/discover/movie",
      fallbackType: .movie,
      collection: true,
      params: {
        [
          "with_genres": "16",
          "with_original_language": "ja",
          "primary_release_date.gte": daysAgo(730),
          "sort_by": "popularity.desc",
          "vote_count.gte": "10",
        ]
      }
    ),
    RowSpec(
      id: "animes-films-cultes",
      title: "Films d’animation cultes",
      path: "/discover/movie",
      fallbackType: .movie,
      collection: true,
      params: fixed(["with_genres": "16", "with_original_language": "ja", "sort_by": "vote_average.desc", "vote_count.gte": "300"])
    ),
    RowSpec(
      id: "ghibli",
      title: "Studio Ghibli",
      path: "/discover/movie",
      fallbackType: .movie,
      collection: true,
      params: fixed(["with_companies": "10342", "sort_by": "popularity.desc"])
    ),
  ]

  static let all: [String: RowSpec] = Dictionary(uniqueKeysWithValues: rows.map { ($0.id, $0) })

  private static func resolve(_ ids: [String]) -> [RowSpec] {
    ids.compactMap { all[$0] }
  }

  static let home: [RowSpec] = resolve([
    "tendances",
    "films-recents",
    "series-recentes",
    "films",
    "series",
    "top-films",
    "top-series",
    "action",
    "comedies",
    "animes",
  ])

  static let movies: [RowSpec] = resolve([
    "films-selection",
    "films-top10",
    "films-recents",
    "action",
    "comedies",
    "thrillers",
    "horreur",
    "science-fiction",
    "romance",
    "top-films",
    "films",
    "aventure",
    "animation",
    "drames",
    "films-policier",
    "films-fantastique",
    "films-famille",
    "films-guerre",
    "documentaires",
    "films-francais",
  ])

  static let series: [RowSpec] = resolve([
    "series-selection",
    "series-top10",
    "series-recentes",
    "series-action",
    "series-policier",
    "series-comedies",
    "series-drames",
    "series-sf-fantastique",
    "top-series",
    "series-documentaires",
    "series",
    "series-en-cours",
    "series-animees",
    "series-mystere",
    "series-familiales",
    "series-jeunesse",
    "series-mini",
    "series-telerealite",
    "series-guerre-politique",
    "series-francaises",
  ])

  static let anime: [RowSpec] = resolve([
    "animes-en-cours",
    "animes-vf",
    "animes-top10",
    "animes-nouveaux",
    "animes-films",
    "animes-catalogue",
    "animes-action",
    "animes-comedies",
    "animes-sf-fantastique",
    "animes-drames",
    "animes-classiques",
    "animes-mystere",
    "animes-populaires",
    "animes-mieux-notes",
    "animes-jeunesse",
    "animes-policier",
    "animes-annees-2010",
    "animes-termines",
    "animes-films-recents",
    "animes-films-cultes",
  ])
}
