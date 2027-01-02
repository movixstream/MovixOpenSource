import Foundation
import Testing
@testable import MovixTV

struct GenrePagesTests {
    @MainActor @Test func twoGenresAtMost() {
        #expect(MetaLine.genres(["Science-Fiction", "Aventure", "Drame"]) == "Science-Fiction, Aventure")
        #expect(MetaLine.genres(["Drame", "SF et fantastique"]) == "Drame, SF et fantastique")
        #expect(MetaLine.genres([]) == "")
    }

    @Test func everyPageOffersItsOwnGenres() {
        #expect(GenrePages.genres(.home).isEmpty)
        #expect(Set(GenrePages.genres(.movies)).isSubset(of: DiscoverFilter.movieGenres))
        #expect(Set(GenrePages.genres(.series)).isSubset(of: DiscoverFilter.tvGenres))
        // « Tout » couvre déjà l'animation sur la page Animés.
        #expect(!GenrePages.genres(.anime).contains(16))
    }

    @Test func namesComeFromTheIdentifier() throws {
        struct Shared: Decodable { struct One: Decodable { var id: Int; var fr: String; var en: String }; var genres: [One] }
        let root = URL(filePath: #filePath).deletingLastPathComponent().deletingLastPathComponent().deletingLastPathComponent()
        let shared = try JSONDecoder().decode(Shared.self, from: Data(contentsOf: root.appending(path: "tests/fixtures/genres.json"))).genres
        #expect(Set(shared.map(\.id)) == Set(GenreNames.all.keys))
        let french = try language("fr"), english = try language("en")
        for one in shared {
            #expect(GenreNames.name(one.id, bundle: french) == one.fr)
            #expect(GenreNames.name(one.id, bundle: english) == one.en)
        }
        #expect(Set(DiscoverFilter.movieGenres + DiscoverFilter.tvGenres).isSubset(of: GenreNames.all.keys))
        let json = #"{"id": 1, "title": "A", "genres": [{"id": 80, "name": "Nom de TMDB"}, {"id": 1, "name": "Inconnu"}]}"#
        let genres = try JSONDecoder().decode(TmdbDetails.self, from: Data(json.utf8)).toDetails(type: .movie).genres
        #expect(genres == [GenreNames.name(80), "Inconnu"])
        #expect(Set(GenreNames.sorted(.tv).map(\.id)) == Set(DiscoverFilter.tvGenres))
    }

    private func language(_ code: String) throws -> Bundle {
        let path = try #require(Bundle.main.path(forResource: code, ofType: "lproj"))
        return try #require(Bundle(path: path))
    }

    @Test func genreQueries() {
        let film = GenrePages.spec(.movies, genre: 28)
        #expect(film.path == "/discover/movie" && film.type == .movie)
        #expect(film.params == ["with_genres": "28", "sort_by": "popularity.desc", "vote_count.gte": "10"])
        let anime = GenrePages.spec(.anime, genre: 35)
        #expect(anime.path == "/discover/tv" && anime.type == .tv)
        #expect(anime.params["with_genres"] == "16,35" && anime.params["with_original_language"] == "ja")
        #expect(anime.id != GenrePages.spec(.series, genre: 35).id)
    }
}
