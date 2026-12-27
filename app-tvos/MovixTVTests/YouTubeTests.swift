import Foundation
import Testing
@testable import MovixTV

struct YouTubeTests {
    private func json(_ object: Any) -> Data {
        try! JSONSerialization.data(withJSONObject: object)
    }

    @Test func playableAnswerGivesTheHlsManifest() {
        let data = json([
            "playabilityStatus": ["status": "OK"],
            "streamingData": [
                "hlsManifestUrl": "https://manifest.googlevideo.com/api/manifest/hls_variant/id/abc/file/index.m3u8",
                "adaptiveFormats": [["itag": 137, "url": "https://rr1---sn.googlevideo.com/videoplayback?itag=137"]],
            ],
        ])
        #expect(YouTubeClient.hlsURL(playerResponse: data)?.host == "manifest.googlevideo.com")
    }

    @Test func refusedOrManifestlessAnswersGiveNothing() {
        let robot = json(["playabilityStatus": ["status": "LOGIN_REQUIRED", "reason": "Confirmez que vous n'êtes pas un robot"]])
        #expect(YouTubeClient.hlsURL(playerResponse: robot) == nil)
        #expect(YouTubeClient.refusal(playerResponse: robot) == "LOGIN_REQUIRED — Confirmez que vous n'êtes pas un robot")
        // Fichiers séparés sans manifeste : illisibles par AVPlayer (403 sur les plages ouvertes).
        let filesOnly = json([
            "playabilityStatus": ["status": "OK"],
            "streamingData": ["adaptiveFormats": [["itag": 137, "url": "https://rr1---sn.googlevideo.com/videoplayback"]]],
        ])
        #expect(YouTubeClient.hlsURL(playerResponse: filesOnly) == nil)
        #expect(YouTubeClient.refusal(playerResponse: filesOnly) == "OK sans HLS")
        #expect(YouTubeClient.hlsURL(playerResponse: Data("<html>".utf8)) == nil)
        let insecure = json(["playabilityStatus": ["status": "OK"], "streamingData": ["hlsManifestUrl": "http://example.com/a.m3u8"]])
        #expect(YouTubeClient.hlsURL(playerResponse: insecure) == nil)
    }

    @Test func visitorDataIsReadFromTheResponseContext() {
        #expect(YouTubeClient.visitorData(response: json(["responseContext": ["visitorData": "Cgt4eXo"]])) == "Cgt4eXo")
        #expect(YouTubeClient.visitorData(response: json(["responseContext": ["visitorData": ""]])) == nil)
        #expect(YouTubeClient.visitorData(response: json([:])) == nil)
    }

    @Test func playerBodyCarriesTheVisionOSIdentity() throws {
        let body = YouTubeClient.playerBody(client: YouTubeClient.visionOS, videoId: "RXe5c9WNay0", visitor: "V1", cpn: "abcdefghijklmnop")
        let root = try #require(try JSONSerialization.jsonObject(with: body) as? [String: Any])
        #expect(root["videoId"] as? String == "RXe5c9WNay0")
        #expect(root["contentCheckOk"] as? Bool == true)
        let client = try #require((root["context"] as? [String: Any])?["client"] as? [String: Any])
        #expect(client["clientName"] as? String == "VISIONOS")
        #expect(client["clientVersion"] as? String == "1.04")
        #expect(client["visitorData"] as? String == "V1")
        #expect(client["deviceModel"] as? String == "RealityDevice17,1")
        let anonymous = YouTubeClient.context(YouTubeClient.visionOS, visitor: nil)["client"] as? [String: Any]
        #expect(anonymous?["visitorData"] == nil)
    }

    @Test func cpnIsSixteenUrlSafeCharacters() {
        let cpn = YouTubeClient.randomCpn()
        #expect(cpn.count == 16)
        #expect(cpn.allSatisfy { $0.isLetter || $0.isNumber || $0 == "-" || $0 == "_" })
    }

    // MARK: Vidéos TMDB

    private func entry(_ key: String, _ type: String, lang: String? = "en", official: Bool = true, site: String = "YouTube") -> TmdbVideoEntry {
        TmdbVideoEntry(key: key, site: site, type: type, name: key, language: lang, official: official)
    }

    @Test func clipsPutTrailersFirstThenTheAppLanguageThenOfficial() {
        let clips = VideoClips.sorted([
            entry("clip", "Clip", lang: "fr"),
            entry("en-unofficial", "Trailer", official: false),
            entry("vimeo", "Trailer", lang: "fr", site: "Vimeo"),
            entry("teaser", "Teaser", lang: "fr"),
            entry("en-official", "Trailer"),
            entry("fr", "Trailer", lang: "fr"),
            entry("odd", "Opening Credits", lang: "fr"),
            entry("", "Trailer", lang: "fr"),
        ], language: "fr-FR")
        #expect(clips.map(\.key) == ["fr", "en-official", "en-unofficial", "teaser", "clip", "odd"])
        #expect(VideoClips.trailer(in: clips)?.key == "fr")
    }

    @Test func englishAppPrefersEnglishTrailers() {
        let clips = VideoClips.sorted([entry("fr", "Trailer", lang: "fr"), entry("en", "Trailer")], language: "en-US")
        #expect(clips.first?.key == "en")
    }

    @Test func clipsAreDistinctAndCapped() {
        let many = (0..<20).map { entry("k\($0)", "Featurette") } + [entry("k0", "Trailer")]
        let clips = VideoClips.sorted(many, language: "fr")
        #expect(clips.count == VideoClips.maxCount)
        #expect(clips.first?.key == "k0")
        #expect(clips.first?.type == "Trailer")
        #expect(Set(clips.map(\.key)).count == clips.count)
    }

    @Test func noTrailerButtonForBonusOnly() {
        let clips = VideoClips.sorted([entry("a", "Featurette"), entry("b", "Behind the Scenes")], language: "fr")
        #expect(VideoClips.trailer(in: clips) == nil)
    }

    @Test func videosResponseDecodes() throws {
        let data = Data(#"{"id":1,"results":[{"iso_639_1":"fr","key":"abc","name":"Bande-annonce","site":"YouTube","type":"Trailer","official":true}]}"#.utf8)
        let found = try JSONDecoder().decode(TmdbResults<TmdbVideoEntry>.self, from: data)
        let clips = VideoClips.sorted(found.results ?? [], language: "fr")
        #expect(clips == [VideoClip(key: "abc", name: "Bande-annonce", type: "Trailer")])
        #expect(clips.first?.thumbnail?.absoluteString == "https://i.ytimg.com/vi/abc/hqdefault.jpg")
    }

    @Test func bannerSettingDefaultsToOn() {
        let d = UserDefaults(suiteName: "banner-\(UUID().uuidString)")!
        #expect(BannerTrailerSetting.enabled(d))
        BannerTrailerSetting.set(false, d)
        #expect(!BannerTrailerSetting.enabled(d))
    }
}
