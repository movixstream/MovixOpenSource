import CoreGraphics
import Foundation
import Testing
@testable import MovixTV

private actor Hosts {
    private(set) var all: [String] = []
    func add(_ host: String) { all.append(host) }
}

/// Qualité d'image, décalage et traduction des sous-titres.
struct PlayerOptionsTests {
    private let cues = [SubtitleCue(start: 1, end: 2, text: "Hello"), SubtitleCue(start: 5, end: 6, text: "World"),
                        SubtitleCue(start: 8, end: 9, text: "Hello")]

    // MARK: Image

    @Test func levelsAreGroupedByClass() {
        let levels = ImageLevel.levels([CGSize(width: 1280, height: 536), CGSize(width: 1920, height: 804), CGSize(width: 1916, height: 802),
                                        CGSize(width: 640, height: 268), .zero])
        #expect(levels.map(\.id) == [1080, 720, 360])
        #expect(levels.first?.size.width == 1920)
        // Une seule définition : pas de menu.
        #expect(ImageLevel.levels([CGSize(width: 1920, height: 1080), CGSize(width: 1920, height: 800)]).isEmpty)
    }

    // MARK: Décalage

    @Test func delayMovesTheLines() {
        let later = Subtitles.shown(cues, delay: 0.5)
        #expect(later.first == SubtitleCue(start: 1.5, end: 2.5, text: "Hello"))
        // Avancée avant le début : la réplique disparaît.
        #expect(Subtitles.shown(cues, delay: -3).map(\.start) == [2, 5])
        #expect(Subtitles.shown(cues, delay: 0) == cues)
        #expect(Subtitles.clampedDelay(40) == 30 && Subtitles.clampedDelay(-0.1 - 0.2) == -0.3)
        #expect(SubtitleController.delayLabel(0.5, locale: Locale(identifier: "fr_FR")) == "+0,5 s")
        #expect(SubtitleController.delayLabel(0, locale: Locale(identifier: "en_US")) == "0 s")
    }

    // MARK: Traduction

    @Test func translationStartsWithTheLinesToCome() {
        #expect(SubtitleTranslator.chunks(cues, from: 4) == [["World", "Hello"]])
        #expect(SubtitleTranslator.chunks(cues, from: 0, maxBytes: 30) == [["Hello"], ["World"]])
        #expect(SubtitleTranslator.chunks([], from: 0).isEmpty)
        #expect(Subtitles.shown(cues, delay: 0, translation: ["Hello": "Bonjour"]).map(\.text) == ["Bonjour", "World", "Bonjour"])
    }

    @Test func answersAreReadOnlyWhenComplete() {
        let gtx = Data(#"[[["Bonjour\n\n","Hello",null],["||||\n\nMonde","World",null]],null,"en"]"#.utf8)
        #expect(SubtitleTranslator.read(.gtx(host: "h"), gtx, count: 2) == ["Bonjour", "Monde"])
        #expect(SubtitleTranslator.read(.gtx(host: "h"), gtx, count: 3) == nil)
        #expect(SubtitleTranslator.read(.dictionary, Data(#"[["Bonjour","en"],"Monde"]"#.utf8), count: 2) == ["Bonjour", "Monde"])
        #expect(SubtitleTranslator.read(.microsoft, Data(#"[{"translations":[{"text":"Bonjour"}]}]"#.utf8), count: 1) == ["Bonjour"])
        #expect(SubtitleTranslator.read(.microsoft, Data("<html>".utf8), count: 1) == nil)
    }

    @Test func aRefusedServiceLeavesItsPlaceToTheNext() async {
        let hosts = Hosts()
        let translator = SubtitleTranslator { request in
            let host = request.url?.host() ?? ""
            await hosts.add(host)
            guard host == "edge.microsoft.com" else { throw URLError(.badServerResponse) }
            return Data(#"[{"translations":[{"text":"Bonjour & toi"}]}]"#.utf8)
        }
        #expect(await translator.translate(["Hello & you"], to: "fr") == ["Hello & you": "Bonjour & toi"])
        #expect(await translator.translate(["Hello & you"], to: "fr").count == 1)
        // Celui qui a répondu passe en tête.
        #expect(await hosts.all == ["translate.googleapis.com", "edge.microsoft.com", "edge.microsoft.com"])
    }

    @Test func formTextsAreEncoded() {
        let request = SubtitleTranslator.request(.dictionary, ["a & b=c", "é+"], to: "fr")
        #expect(request.httpMethod == "POST")
        #expect(String(decoding: request.httpBody ?? Data(), as: UTF8.self) == "q=a%20%26%20b%3Dc&q=%C3%A9%2B")
    }

    @Test func entitiesAreDecoded() {
        let cues = Subtitles.parse("1\n00:00:01,000 --> 00:00:02,000\n<i>Toi &amp; moi</i> &lt;3 &amp;lt;")
        #expect(cues.first?.text == "Toi & moi <3 &lt;")
    }

    @Test func theTrackLanguageIsNotOffered() {
        #expect(SubtitleController.translationLanguages(track: "en").prefix(2) == ["fr", "es"])
        #expect(SubtitleController.translationLanguages(track: "xx").count == 18)
    }
}
