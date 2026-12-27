import Foundation
import Testing
import UIKit
@testable import MovixTV

struct SubtitleStyleTests {
    private func defaults() -> UserDefaults {
        let name = "subtitle-style-\(UUID().uuidString)"
        let d = UserDefaults(suiteName: name)!
        d.removePersistentDomain(forName: name)
        return d
    }

    @Test func androidJsonIsRead() {
        let json = #"{"size":150,"color":"yellow","background":0,"position":"raised","outline":true,"font":"opendyslexic"}"#
        let style = SubtitleStyle.decode(json)
        #expect(style.size == 150)
        #expect(style.color == "yellow")
        #expect(style.background == 0)
        #expect(style.raised)
        #expect(style.outline)
        #expect(style.font == "opendyslexic")
    }

    @Test func missingOrWrongFieldsKeepDefaults() {
        let style = SubtitleStyle.decode(#"{"size":"big","color":"cyan","extra":1}"#)
        #expect(style.size == 100)
        #expect(style.color == "cyan")
        #expect(style.background == 45)
        #expect(style.position == "bottom")
        #expect(!style.outline)
        #expect(style.font == "standard")
        #expect(SubtitleStyle.decode("pas du json") == SubtitleStyle())
        #expect(SubtitleStyle.decode(nil) == SubtitleStyle())
    }

    @Test func defaultStyleRemovesTheKey() {
        let d = defaults()
        var style = SubtitleStyle()
        style.size = 125
        SubtitleStyle.save(style, d)
        #expect(d.string(forKey: SubtitleStyle.key) != nil)
        #expect(SubtitleStyle.load(d) == style)
        SubtitleStyle.save(SubtitleStyle(), d)
        #expect(d.string(forKey: SubtitleStyle.key) == nil)
        #expect(SubtitleStyle.encode(SubtitleStyle()) == nil)
    }

    @Test func encodedJsonRoundTrips() throws {
        var style = SubtitleStyle()
        style.color = "green"
        style.outline = true
        let json = try #require(SubtitleStyle.encode(style))
        #expect(json.contains(#""color":"green""#))
        #expect(SubtitleStyle.decode(json) == style)
    }

    @Test func valuesAreClamped() {
        var style = SubtitleStyle()
        style.size = 1000
        style.background = -20
        style.color = "magenta"
        #expect(style.scale == 2.5)
        #expect(style.backgroundOpacity == 0)
        #expect(style.colorHex == 0xFFFFFF)
    }

    /// Les polices de lisibilité sont déclarées dans Info.plist et enregistrées sous ce nom.
    @Test(arguments: SubtitleStyle.embeddedFontNames)
    func embeddedFontIsRegistered(_ name: String) {
        #expect(UIFont(name: name, size: 20) != nil)
    }

    @Test func everyFontHasAName() {
        for id in SubtitleStyle.fonts where id != "standard" && id != "system" && id != "serif" && id != "monospace" {
            #expect(SubtitleStyle.embeddedFontName(id) != nil)
        }
    }
}
