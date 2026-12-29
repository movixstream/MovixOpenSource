#if DEBUG
import Foundation

/// Développement seulement : `SIMCTL_CHILD_MOVIX_FAKE_TMDB=1` remplace TMDB par
/// des réponses inventées, pour voir la mise en page sans clé. Les images ne se
/// chargent pas (chemins fictifs) : les cartes restent grises.
nonisolated final class DebugFakeTmdb: URLProtocol, @unchecked Sendable {
    static var enabled: Bool { ProcessInfo.processInfo.environment["MOVIX_FAKE_TMDB"] == "1" }

    override class func canInit(with request: URLRequest) -> Bool {
        request.url?.host() == "api.themoviedb.org"
    }

    override class func canonicalRequest(for request: URLRequest) -> URLRequest { request }

    override func startLoading() {
        let url = request.url!
        let body = Self.body(for: url.path(), query: url.query() ?? "")
        client?.urlProtocol(self, didReceive: HTTPURLResponse(url: url, statusCode: 200, httpVersion: nil, headerFields: nil)!,
                            cacheStoragePolicy: .notAllowed)
        client?.urlProtocol(self, didLoad: Data(body.utf8))
        client?.urlProtocolDidFinishLoading(self)
    }

    override func stopLoading() {}

    private static let titles = ["House of the Dragon", "La diplomate", "Englouti", "Link Click", "Dune", "Arcane",
                                 "Le Bureau des légendes", "Spider-Man", "Severance", "Frieren", "Oppenheimer", "Lupin"]

    private static func body(for path: String, query: String) -> String {
        if path.contains("/genre/") {
            return #"{"genres":[{"id":18,"name":"Drame"},{"id":35,"name":"Comédie"},{"id":16,"name":"Animation"},{"id":28,"name":"Action"}]}"#
        }
        if path.contains("/watch/providers/") {
            return #"{"results":[{"provider_id":8,"provider_name":"Netflix","display_priority":1},{"provider_id":337,"provider_name":"Disney Plus","display_priority":2}]}"#
        }
        if path.contains("/collection/"), let id = path.split(separator: "/").last.flatMap({ Int($0) }) {
            return #"{"id":\#(id),"name":"\#(titles[id % titles.count]) - Saga","overview":"Une saga.","poster_path":"/fakep\#(id).jpg","backdrop_path":"/fakeb\#(id).jpg","parts":[\#((0..<4).map { item(id * 10 + $0) }.joined(separator: ","))]}"#
        }
        if path.contains("/season/") {
            let episodes = (1...8).map {
                #"{"episode_number":\#($0),"name":"Épisode \#($0)","overview":"Un résumé d'épisode assez long pour tenir sur deux lignes dans la carte.","runtime":\#(50 + $0),"air_date":"2022-08-2\#($0)","still_path":"/fake\#($0).jpg"}"#
            }
            return #"{"episodes":[\#(episodes.joined(separator: ","))]}"#
        }
        if let id = path.split(separator: "/").last.flatMap({ Int($0) }) {
            let isTV = path.contains("/tv/")
            let title = titles[id % titles.count]
            return """
            {"id":\(id),"\(isTV ? "name" : "title")":"\(title)","overview":"Près de 200 ans avant les évènements de Game of Thrones, la maison Targaryen se déchire. Une guerre civile se prépare : la Danse des Dragons.",
             "vote_average":8.4,"\(isTV ? "first_air_date" : "release_date")":"2022-08-21","runtime":128,"episode_run_time":[60],
             "backdrop_path":"/fakeb\(id).jpg","poster_path":"/fakep\(id).jpg",
             \(isTV ? "" : #""belongs_to_collection":{"id":10,"name":"Dune - Saga"},"#)"genres":[{"id":10765,"name":"Fantastique"},{"id":18,"name":"Drame"}],"networks":[{"id":49,"name":"HBO"}],
             "seasons":[{"season_number":0},{"season_number":1,"episode_count":8},{"season_number":2,"episode_count":8},{"season_number":3,"episode_count":8}],
             "content_ratings":{"results":[{"iso_3166_1":"FR","rating":"16"}]},
             "recommendations":{"results":[\((1...10).map { item(id * 10 + $0) }.joined(separator: ","))]}}
            """
        }
        let seed = abs(path.hashValue) % 1000
        // Calendrier : des sorties réparties sur la période demandée.
        if query.contains("without_genres=10763") || query.contains("with_release_type") {
            let shift = query.contains("4%7C5") ? 40 : query.contains("without_genres") ? 60 : 0
            let results = (0..<20).map { index in
                item(seed + shift + index, date: RowSpec.isoDay(Date().addingTimeInterval(Double(index / 5) * 86_400)))
            }
            return #"{"page":1,"total_pages":1,"results":[\#(results.joined(separator: ","))]}"#
        }
        return #"{"page":1,"total_pages":3,"results":[\#((0..<20).map { item(seed + $0) }.joined(separator: ","))]}"#
    }

    private static func item(_ id: Int, date: String? = nil) -> String {
        let date = date ?? "20\(10 + id % 15)-01-01"
        return #"{"id":\#(id),"media_type":"movie","title":"\#(titles[id % titles.count])","poster_path":"/fakep\#(id).jpg","backdrop_path":"/fakeb\#(id).jpg","overview":"Un résumé de démonstration.","vote_average":7.\#(id % 10),"release_date":"\#(date)","vote_count":100}"#
    }
}
#endif
