import Foundation
import Testing
@testable import MovixTV

/// Règles communes à toutes les télés : `tests/fixtures/recherche.json`, à la racine du dépôt.
struct FoundTests {
    private let cases: [String: [[String: Any]]]

    init() throws {
        let root = URL(filePath: #filePath).deletingLastPathComponent().deletingLastPathComponent().deletingLastPathComponent()
        let data = try Data(contentsOf: root.appending(path: "tests/fixtures/recherche.json"))
        cases = try #require(try JSONSerialization.jsonObject(with: data) as? [String: [[String: Any]]])
    }

    private func found<T: Decodable>(_ c: [String: Any]) throws -> [T] {
        try JSONDecoder().decode([T].self, from: JSONSerialization.data(withJSONObject: try #require(c["found"])))
    }

    @Test func people() throws {
        for c in try #require(cases["people"]) {
            let kept = Found.people(try #require(c["query"] as? String), try found(c))
            #expect(kept.map(\.id) == c["ids"] as? [Int], "\(c["name"] ?? "")")
        }
    }

    @Test func job() throws {
        for c in try #require(cases["job"]) {
            let person = try #require(c["person"] as? [String: Any])
            let job = Found.job(department: person["known_for_department"] as? String, gender: person["gender"] as? Int)
            #expect(job?.rawValue == c["job"] as? String, "\(c["name"] ?? "")")
        }
    }

    @Test func sagaIds() throws {
        for c in try #require(cases["sagaIds"]) {
            #expect(Found.sagaIds(try found(c)) == c["ids"] as? [Int], "\(c["name"] ?? "")")
        }
    }

    @Test func sagaAdult() throws {
        for c in try #require(cases["sagaAdult"]) {
            let films = try #require(c["films"] as? [[String: Any]]).map { $0["adult"] as? Bool }
            #expect(Found.sagaAdult(films) == c["adult"] as? Bool, "\(c["name"] ?? "")")
        }
    }

    @Test func sagaShown() throws {
        for c in try #require(cases["sagaShown"]) {
            let posters = try #require(c["posters"] as? [Any]).map { $0 as? String }
            #expect(Found.sagaShown(posters) == c["shown"] as? Bool, "\(c["name"] ?? "")")
        }
    }
}
