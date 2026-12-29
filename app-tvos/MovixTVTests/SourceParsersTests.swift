import Foundation
import Testing
@testable import MovixTV

/// Réponses écrites d'après le contrat serveur (repris de `SourceParsersTest.kt`).
struct SourceParsersTests {
    private func j(_ s: String) -> Any? {
        try? JSONSerialization.jsonObject(with: Data(s.utf8), options: .fragmentsAllowed)
    }

    private let proxy = "https://proxiesembed.movix.men"

    @Test func linksMovieWithResolvedMaps() {
        let list = SourceParsers.links(j("""
            {"success":true,"type":"movie","data":{"id":1,"links":[
              "https://uqload.is/embed-abc.html",
              {"url":"https://cdn.exemple/film.mp4","label":"Viblix","language":"Français","isVip":false},
              {"url":"https://voe.sx/e/xyz","language":"VOSTFR"}]},
             "m3u8ByPlayer":{"https://uqload.is/embed-abc.html":"\(proxy)/uqload-proxy?url=x&exp=1&sig=s"},
             "subtitlesByPlayer":{"https://uqload.is/embed-abc.html":[{"url":"https://s/fr.vtt","label":"Français","lang":"fr","format":"vtt","default":true},{"url":"http://non-https.srt","lang":"en","format":"srt"}]}}
            """))
        #expect(list.count == 3)
        let uq = list[0]
        #expect(uq.streamUrl == "\(proxy)/uqload-proxy?url=x&exp=1&sig=s")
        #expect(uq.kind == .file) // uqload : fichier MP4 via le relais
        #expect(uq.host == "uqload")
        #expect(uq.subtitles.count == 1) // l'URL non https est écartée
        #expect(uq.subtitles.first?.isDefault == true)
        let mp4 = list[1]
        #expect(mp4.streamUrl == "https://cdn.exemple/film.mp4")
        #expect(mp4.embedUrl == nil)
        #expect(mp4.language == .vf)
        let voe = list[2]
        #expect(voe.streamUrl == nil)
        #expect(voe.language == .vostfr)
    }

    @Test func linksTvTakesFirstRow() {
        let list = SourceParsers.links(j(#"{"success":true,"type":"tv","data":[{"season_number":1,"episode_number":2,"links":["https://vidmoly.to/embed-1.html"]}]}"#))
        #expect(list.count == 1)
        #expect(list.first?.host == "vidmoly")
    }

    @Test func coflixPrefersCurrentEpisode() {
        let list = SourceParsers.coflix(j("""
            {"player_links":[{"decoded_url":"https://old/1"}],
             "current_episode":{"player_links":[{"decoded_url":"https://voe.sx/e/1","quality":"HD","language":"French","m3u8Url":"\(proxy)/voe-proxy?url=a.m3u8"}]}}
            """))
        #expect(list.count == 1)
        let s = list[0]
        #expect(s.provider == .coflix)
        #expect(s.language == .vf)
        #expect(s.kind == .hls)
        #expect(s.playable)
    }

    @Test func fstreamMovieAndEpisode() {
        let movie = SourceParsers.fstream(j("""
            {"success":true,"players":{"VOSTFR":[{"url":"https://vidzy.org/e/2","player":"Vidzy","quality":"HD"}],
              "VFF":[{"url":"https://fsvid.lol/e/1","player":"Premium","quality":"HD","m3u8Url":"\(proxy)/fsvid-proxy?url=b&exp=1&sig=z"}]}}
            """), episode: nil)
        // Catégories dans l'ordre VFQ, VFF, VOSTFR, Default.
        #expect(movie.map(\.language) == [.vf, .vostfr])
        // « premium » est le Fsvid de FStream ; la qualité suit le nom, comme sur le site.
        #expect(movie[0].label == "VFF - Fsvid HD")
        #expect(movie[0].playable)

        let ep = SourceParsers.fstream(j("""
            {"success":true,"episodes":{"3":{"number":3,"languages":{"VF":[{"url":"https://uqload.is/e/3","player":"Uqload","m3u8Url":"\(proxy)/uqload-proxy?url=c"}]}},
                                        "4":{"number":4,"languages":{"VF":[{"url":"https://uqload.is/e/4"}]}}}}
            """), episode: 3)
        #expect(ep.count == 1)
        #expect(ep.first?.embedUrl == "https://uqload.is/e/3")
    }

    @Test func wiflixJ1fSwiftflowShapes() {
        let movie = SourceParsers.vfVostfr(.wiflix, j("""
            {"success":true,"players":{"vf":[{"name":"voe.sx","url":"https://voe.sx/e/9","type":"VF","m3u8Url":"\(proxy)/voe-proxy?url=d"}],"vostfr":[{"name":"vidmoly","url":"https://vidmoly.to/e/8"}]}}
            """), episode: nil)
        #expect(movie.count == 2)
        #expect(movie[0].label == "Lynx VF - voe.sx")
        #expect(movie[1].language == .vostfr)

        // Série : l'épisode EST la carte des langues.
        let ep = SourceParsers.vfVostfr(.j1f, j(#"{"success":true,"episodes":{"2":{"vf":[{"name":"x","url":"https://voe.sx/e/2"}],"vostfr":[],"label":""}}}"#), episode: 2)
        #expect(ep.count == 1)
    }

    @Test func pendingIsDetected() {
        #expect(SourceParsers.isPending(j(#"{"success":false,"pending":true,"tmdb_id":1}"#)))
        #expect(!SourceParsers.isPending(j(#"{"success":true}"#)))
        #expect(!SourceParsers.isPending(nil))
    }

    @Test func viperLabelsAndResolve() {
        let list = SourceParsers.viper(j(#"{"title":"T","links":{"vf":[{"server":"Voe","url":"https://voe.sx/e/5","m3u8Url":"https://proxiesembed.movix.men/voe-proxy?u"}],"vostfr":[{"server":"Dood","url":"https://dood.to/e/6"}]}}"#))
        #expect(list[0].label == "Viper VF - Voe 1")
        #expect(list[1].host == "doodstream")
    }

    @Test func purstreamIsDirectlyPlayable() {
        let list = SourceParsers.purstream(j("""
            {"purstream_id":1,"sources":[{"url":"\(proxy)/cinep-proxy?url=e&exp=1&sig=q","name":"pur | 1080p | VF","format":"m3u8"}]}
            """))
        #expect(list.count == 1)
        let s = list[0]
        #expect(s.label == "1080p - VF")
        #expect(s.kind == .hls)
        #expect(s.playable)
        // Adresse du relais du serveur (clé VIP) : aucun en-tête à ajouter.
        #expect(s.headers.isEmpty)
    }

    @Test func purstreamDirectAddressCarriesTheSiteHeaders() {
        // Sans clé : l'adresse du CDN, lisible avec les en-têtes que pose l'extension du site.
        let list = SourceParsers.purstream(j(#"{"purstream_id":1,"sources":[{"url":"https://cdn.example/film/master.m3u8","name":"pur | 1080p | VF","format":"m3u8"}]}"#))
        #expect(list.count == 1)
        let s = list[0]
        #expect(s.playable)
        #expect(s.label == "1080p - VF")
        #expect(s.headers["Referer"] == "https://purstream.mx/")
        #expect(s.headers["Origin"] == "https://purstream.mx")
        // Le CDN refuse les clients qui ne sont pas un navigateur : nom d'un navigateur.
        #expect(s.headers["User-Agent"]?.contains("Chrome/") == true)
    }

    @Test func kisskhKeepsOnlyClearSubtitles() {
        let list = SourceParsers.kisskh(j("""
            {"match":{"tmdbId":1,"season":1,"episode":1},"sources":[{"id":"kisskh-primary","label":"KissKH","type":"hls","url":"\(proxy)/kisskh-proxy?url=f"}],
             "subtitles":[{"id":"1","lang":"fr","label":"Français","format":"srt","proxyUrl":"\(proxy)/kisskh-proxy?sub=1","cipher":{"mode":"none"}},
                          {"id":"2","lang":"en","label":"English","format":"txt2","proxyUrl":"\(proxy)/kisskh-proxy?sub=2","cipher":{"mode":"aes-128-cbc"}}]}
            """))
        #expect(list.count == 1)
        #expect(list.first?.subtitles.map(\.lang) == ["fr"])
    }

    @Test func voxAndOmega() {
        #expect(SourceParsers.vox(j(#"{"success":true,"data":[{"name":"VoirDrama","link":"https://x.example/e/1"}]}"#)).map(\.label) == ["VoirDrama"])
        let omega = SourceParsers.omega(j(#"{"iframe_src":null,"player_links":[{"player":"Supervideo","link":"https://supervideo.cc/e/1","is_hd":true}]}"#))
        #expect(omega.count == 1)
        #expect(omega.first?.quality == "HD")
        #expect(omega.first?.host == "supervideo")
    }

    @Test func garbageGivesEmptyLists() {
        let junk = j(#"{"message":"Contenu non disponible"}"#)
        #expect(SourceParsers.links(junk).isEmpty)
        #expect(SourceParsers.coflix(junk).isEmpty)
        #expect(SourceParsers.fstream(junk, episode: 1).isEmpty)
        #expect(SourceParsers.vfVostfr(.wiflix, j("[]"), episode: nil).isEmpty)
        #expect(SourceParsers.viper(nil).isEmpty)
    }

    @Test func languageNormalisation() {
        #expect(SourceParsers.language("VFQ") == .vf)
        #expect(SourceParsers.language("Français") == .vf)
        #expect(SourceParsers.language("vostfr") == .vostfr)
        #expect(SourceParsers.language("English") == .vo)
        #expect(SourceParsers.language("Unknown") == .unknown)
        #expect(SourceParsers.language(nil) == .unknown)
    }
}
