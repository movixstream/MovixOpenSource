import Foundation
import Testing
@testable import MovixTV

struct PlaybackPrefsTests {
    private func defaults() -> UserDefaults {
        let name = "playback-tests-\(UUID().uuidString)"
        return UserDefaults(suiteName: name)!
    }

    @Test func profileFallsBackToTheTvThenToDefaults() {
        let d = defaults()
        #expect(PlaybackSettings.prefs(scope: "u_p", defaults: d) == PlaybackPrefs())
        var tv = PlaybackPrefs()
        tv.version = "VOSTFR"
        PlaybackSettings.save(tv, scope: nil, defaults: d)
        #expect(PlaybackSettings.prefs(scope: "u_p", defaults: d).preferredVersion == .vostfr)
        PlaybackSettings.save(PlaybackPrefs().with(audio: "en"), scope: "u_p", defaults: d)
        #expect(PlaybackSettings.prefs(scope: "u_p", defaults: d).audio == "en")
        #expect(PlaybackSettings.prefs(scope: nil, defaults: d).preferredVersion == .vostfr)
        // Valeurs par défaut sans compte : la clé disparaît.
        PlaybackSettings.save(PlaybackPrefs(), scope: nil, defaults: d)
        #expect(d.object(forKey: PlaybackSettings.baseKey) == nil)
    }

    @Test func readsAndroidJsonWithMissingFields() throws {
        let prefs = try JSONDecoder().decode(PlaybackPrefs.self, from: Data(#"{"version":"VO","subtitles":{"VO":"en"}}"#.utf8))
        #expect(prefs.preferredVersion == .vo && prefs.audio == "fr" && prefs.remember)
        #expect(prefs.subtitles(for: .vo) == "en")
        #expect(PlaybackSettings.prefs(scope: nil, defaults: defaults()).version == "VF")
    }

    @Test func maximumQualityBelongsToTheTvNotToTheProfile() {
        let d = defaults()
        #expect(PlaybackSettings.maxQuality(defaults: d) == 0)
        PlaybackSettings.setMaxQuality(1080, defaults: d)
        PlaybackSettings.save(PlaybackPrefs(), scope: "u_p", defaults: d)
        #expect(PlaybackSettings.maxQuality(defaults: d) == 1080)
        d.set(999, forKey: PlaybackSettings.maxQualityKey) // valeur inconnue
        #expect(PlaybackSettings.maxQuality(defaults: d) == 0)
    }

    @Test func autoplayIsOnByDefault() {
        let d = defaults()
        #expect(PlaybackSettings.autoplayNext(defaults: d))
        PlaybackSettings.setAutoplayNext(false, defaults: d)
        #expect(!PlaybackSettings.autoplayNext(defaults: d))
    }
}

struct SubtitleAutoTests {
    private let fr = SubtitleTrack(url: "https://s/fr", label: "Français", lang: "fr", format: "vtt")
    private let en = SubtitleTrack(url: "https://s/en", label: "English", lang: "eng", format: "vtt")
    private let onlineEn = SubtitleTrack(url: "https://o/en", label: "x", lang: "en", format: "srt", source: "Shegu")

    private func source(_ lang: Lang, _ subs: [SubtitleTrack] = []) -> PlaybackSource {
        var s = PlaybackSource(provider: .vodix, label: "V", language: lang, streamUrl: "https://v", kind: .hls)
        s.subtitles = subs
        return s
    }

    @Test func preferenceByLanguageThenOnlineThenWait() {
        #expect(SubtitleAuto.pick(pref: "en", source: source(.vo, [fr, en]), searched: [], audioLang: nil) == .track(en))
        #expect(SubtitleAuto.pick(pref: "en", source: source(.vo, [fr]), searched: [onlineEn], audioLang: nil) == .track(onlineEn))
        #expect(SubtitleAuto.pick(pref: "en", source: source(.vo, [fr]), searched: [], audioLang: nil) == .wait)
        #expect(SubtitleAuto.pick(pref: PlaybackPrefs.off, source: source(.vostfr, [fr]), searched: [], audioLang: nil) == .off)
    }

    @Test func foreignAudioSkipsForcedTracks() {
        let forced = SubtitleTrack(url: "https://s/ff", label: "Forcés", lang: "fr", format: "vtt", forced: true)
        #expect(SubtitleAuto.pick(pref: nil, source: source(.vf, [forced, fr]), searched: [], audioLang: "ja") == .track(fr))
        #expect(SubtitleAuto.pick(pref: "fr", source: source(.vf, [forced]), searched: [], audioLang: "en") == .wait)
    }

    @Test func versionFollowsTheAudio() {
        #expect(SubtitleAuto.version(source: .vf, audioLang: nil) == .vf)
        #expect(SubtitleAuto.version(source: .vf, audioLang: "en") == .vo)
        #expect(SubtitleAuto.version(source: .vostfr, audioLang: "fr") == .vf)
        #expect(SubtitleAuto.version(source: .vostfr, audioLang: "ja") == .vostfr)
        #expect(SubtitleAuto.version(source: .unknown, audioLang: nil) == .vo)
    }

    @Test func languageNamesAndCodes() {
        #expect(SubtitleAuto.langOf("fr-FR") == "fr")
        #expect(SubtitleAuto.langOf("French") == "fr")
        #expect(SubtitleAuto.langOf("fre") == "fr")
        #expect(SubtitleAuto.langOf("und") == nil)
        #expect(SubtitleAuto.langOf("Japonais") == "ja")
        #expect(SubtitleAuto.langOf("") == nil)
    }
}
