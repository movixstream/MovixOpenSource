import Foundation

/// Genres proposés en haut des pages Films, Séries et Animés, et leur requête
/// TMDB. Mêmes listes et même ordre que `Genres.kt` et l'appli LG : les plus
/// regardés d'abord, car chaque pastille coûte un appui.
nonisolated enum GenrePages {
    static func genres(_ page: BrowsePage) -> [Int] {
        switch page {
        case .movies: [28, 12, 35, 18, 27, 53, 878, 10749, 16, 80, 14, 10751, 9648, 99, 10752, 36, 10402, 37]
        // Actualités et talk-shows écartés : rien à regarder à la demande.
        case .series: [10759, 35, 18, 80, 10765, 9648, 16, 10751, 10762, 99, 10764, 10766, 10768, 37]
        // Combinés à l'animation (16), que « Tout » couvre déjà.
        case .anime: [10759, 10765, 35, 18, 9648, 80, 10751, 10762]
        case .home: []
        }
    }

    /// Tout le catalogue d'un genre, par popularité. Dix votes au moins écartent les fiches vides.
    static func spec(_ page: BrowsePage, genre: Int) -> RowSpec {
        let type: MediaType = page == .movies ? .movie : .tv
        var params = ["with_genres": page == .anime ? "16,\(genre)" : "\(genre)", "sort_by": "popularity.desc", "vote_count.gte": "10"]
        if page == .anime { params["with_original_language"] = "ja" }
        return RowSpec(id: "genre-\(page.rawValue)-\(genre)", title: "", path: "/discover/\(type.path)", type: type, params: params)
    }
}
