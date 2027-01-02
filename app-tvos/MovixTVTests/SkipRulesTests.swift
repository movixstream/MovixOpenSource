import Foundation
import Testing
@testable import MovixTV

/// Règles communes à toutes les plateformes : `tests/fixtures/passer.json`, à la racine du dépôt.
struct SkipRulesTests {
    private let cases: [String: [[String: Any]]]

    init() throws {
        let root = URL(filePath: #filePath).deletingLastPathComponent().deletingLastPathComponent().deletingLastPathComponent()
        let data = try Data(contentsOf: root.appending(path: "tests/fixtures/passer.json"))
        cases = try #require(try JSONSerialization.jsonObject(with: data) as? [String: [[String: Any]]])
    }

    private func settings(_ c: [String: Any]) throws -> SkipSettings {
        guard let value = c["settings"], !(value is NSNull) else { return SkipSettings(nil) }
        return SkipSettings(String(decoding: try JSONSerialization.data(withJSONObject: value, options: .fragmentsAllowed), as: UTF8.self))
    }

    private func number(_ c: [String: Any], _ key: String) throws -> Double { try #require(c[key] as? NSNumber).doubleValue }

    @Test func mode() throws {
        for c in try #require(cases["mode"]) {
            let kind = try #require(SegmentKind(rawValue: c["kind"] as? String ?? ""))
            #expect(try settings(c).mode(of: kind).rawValue == c["mode"] as? String, "\(c["name"] ?? "")")
        }
    }

    @Test func segments() throws {
        for c in try #require(cases["segments"]) {
            let found = SkipRules.segments(from: try JSONSerialization.data(withJSONObject: c), duration: try number(c, "duration"), settings: try settings(c))
            let expected = try #require(c["expected"] as? [[Any]]).map { e in
                MediaSegment(kind: try #require(SegmentKind(rawValue: e[0] as? String ?? "")),
                             start: try #require(e[1] as? NSNumber).doubleValue, end: try #require(e[2] as? NSNumber).doubleValue)
            }
            #expect(found == expected, "\(c["name"] ?? "")")
        }
    }

    @Test func button() throws {
        for c in try #require(cases["button"]) {
            let intro = MediaSegment(kind: .intro, start: try number(c, "start"), end: try number(c, "end"))
            #expect(try settings(c).offers(intro, at: try number(c, "at")) == c["shown"] as? Bool, "\(c["name"] ?? "")")
        }
    }
}
