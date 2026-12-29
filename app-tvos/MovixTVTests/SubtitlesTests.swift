import Foundation
import Testing
@testable import MovixTV

struct SubtitlesTests {
    @Test func parsesSrtAndVtt() {
        let srt = "\u{FEFF}1\r\n00:00:01,500 --> 00:00:03,000\r\n<i>Bonjour</i>\r\n\r\n2\r\n00:00:02,000 --> 00:00:04,000\r\nÀ toi\r\n"
        let cues = Subtitles.parse(srt)
        #expect(cues == [SubtitleCue(start: 1.5, end: 3, text: "Bonjour"), SubtitleCue(start: 2, end: 4, text: "À toi")])
        #expect(Subtitles.text(cues, at: 2.5) == "Bonjour\nÀ toi")
        #expect(Subtitles.text(cues, at: 3.5) == "À toi")
        #expect(Subtitles.text(cues, at: 0.5) == nil)
        let vtt = "WEBVTT\n\n01:02:03.4 --> 01:02:05.000 align:start\n{\\an8}Haut\n"
        #expect(Subtitles.parse(vtt) == [SubtitleCue(start: 3723.4, end: 3725, text: "Haut")])
    }

    @Test func decodesGzipAndLegacyEncodings() throws {
        // « Été » compressé par gzip (en-tête sans nom de fichier).
        let gz = Data([0x1f, 0x8b, 0x08, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0xff, 0x3b, 0xdc, 0x59, 0x72, 0x78, 0x25, 0x00,
                       0xea, 0xc3, 0xe3, 0xe4, 0x05, 0x00, 0x00, 0x00])
        #expect(Subtitles.decode(gz) == "Été")
        #expect(Subtitles.decode(Data([0xC9, 0x74, 0xE9])) == "Été") // Windows-1252
        #expect(Subtitles.decode(Data([0xFF, 0xFE, 0x41, 0x00])) == "A")
    }

    /// Taille annoncée de 4 Go : refusée avant de réserver la mémoire.
    @Test func gzipAnnouncingAHugeSizeIsRefused() {
        let bomb = Data([0x1f, 0x8b, 0x08, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0xff, 0x3b, 0xdc, 0x59, 0x72, 0x78, 0x25, 0x00,
                         0xea, 0xc3, 0xe3, 0xe4, 0xff, 0xff, 0xff, 0xff])
        #expect(Subtitles.gunzip(bomb) == nil)
    }

    @Test func onlineResultsPutTheAppLanguageFirst() {
        let shegu = ExternalSubtitles.shegu(["subtitles": [
            ["url": "https://s/en", "language": "EN", "type": "srt", "display": "English"],
            ["url": "https://s/fr", "language": "fr", "type": "vtt"],
            ["url": "https://s/x", "language": "fr", "type": "ass"],
        ]])
        let os = ExternalSubtitles.openSubtitles([
            ["SubDownloadLink": "https://o/fr", "ISO639": "fre", "SubFormat": "srt", "SubDownloadsCnt": "900", "SubFileName": "a.srt"],
        ])
        let ranked = ExternalSubtitles.ranked(shegu + os + shegu, preferredLang: "fr")
        #expect(ranked.map(\.url) == ["https://o/fr", "https://s/fr", "https://s/en"])
    }

    @Test func vostfrOpensFrenchByItself() {
        let fr = SubtitleTrack(url: "https://s/fr", label: "Français", lang: "fr", format: "vtt")
        let forced = SubtitleTrack(url: "https://s/ff", label: "Forcés", lang: "fr", format: "vtt", forced: true)
        var vostfr = PlaybackSource(provider: .vodix, label: "V", language: .vostfr, streamUrl: "https://v", kind: .hls)
        vostfr.subtitles = [forced, fr]
        #expect(SubtitleAuto.pick(pref: nil, source: vostfr, searched: [], audioLang: nil) == .track(fr))
        vostfr.subtitles = []
        let online = SubtitleTrack(url: "https://o", label: "x", lang: "fr", format: "srt", source: "Shegu")
        #expect(SubtitleAuto.pick(pref: nil, source: vostfr, searched: [online], audioLang: nil) == .track(online))
        let vf = PlaybackSource(provider: .vodix, label: "V", language: .vf, streamUrl: "https://v", kind: .hls)
        #expect(SubtitleAuto.pick(pref: nil, source: vf, searched: [online], audioLang: nil) == .off)
    }
}
