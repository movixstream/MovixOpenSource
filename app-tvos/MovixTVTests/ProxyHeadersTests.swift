import Foundation
import Testing
@testable import MovixTV

/// Repris de `MediaHeadersTest.kt` : mêmes règles que l'appli Android.
struct ProxyHeadersTests {
    @Test func unknownHostKeepsSourceHeadersUntouched() {
        let input = ["Referer": "https://exemple.fr/", "X-Test": "1"]
        #expect(ProxyHeaders.apply("https://cdn.exemple.fr/a.m3u8", input) == input)
    }

    @Test func fsvidApexUsesFs13OriginAndSignedChrome() {
        let h = ProxyHeaders.apply("https://fsvid.lol/hls/master.m3u8", [:])
        #expect(h["Origin"] == "https://fs13.lol")
        #expect(h["Referer"] == "https://fs13.lol/")
        #expect(h["User-Agent"] == ProxyHeaders.signedUserAgent)
        #expect(h["Sec-Ch-Ua"] == ProxyHeaders.secChUa)
        #expect(h["Sec-Ch-Ua-Mobile"] == "?0")
        #expect(h["Sec-Ch-Ua-Platform"] == "\"Windows\"")
        #expect(h["Accept-Language"] == ProxyHeaders.acceptLanguage)
        #expect(h["Sec-Fetch-Site"] == "cross-site")
    }

    @Test func fsvidSubdomainSegmentsUseFsvidOrigin() {
        let h = ProxyHeaders.apply("https://s3.fsvid.lol/seg/001.ts", ["referer": "https://autre/"])
        #expect(h["Origin"] == "https://fsvid.lol")
        #expect(h["Referer"] == "https://fsvid.lol/")
        // L'ancien nom en minuscules est remplacé, pas doublé.
        #expect(h["referer"] == nil)
    }

    @Test func vidzyKeepsExistingRefererOtherwiseAddsOne() {
        #expect(ProxyHeaders.apply("https://cdn.vidzy.cc/a.m3u8", [:])["Referer"] == "https://vidzy.org/")
        let kept = ProxyHeaders.apply("https://vidzy.org/a.m3u8", ["Referer": "https://vidzy.cc/e/1"])
        #expect(kept["Referer"] == "https://vidzy.cc/e/1")
        #expect(kept["Origin"] == nil)
        #expect(kept["User-Agent"] == ProxyHeaders.signedUserAgent)
    }

    @Test func luluCdnReplaysExtractionIdentity() {
        let h = ProxyHeaders.apply(
            "https://x7k2.tnmr.org/hls/index.m3u8",
            ["User-Agent": "WebView", "Sec-Ch-Ua": "\"Chromium\";v=\"143\"", "Sec-Ch-Ua-Mobile": ""]
        )
        #expect(h["Origin"] == "https://lulustream.com")
        #expect(h["Referer"] == "https://lulustream.com/")
        #expect(h["User-Agent"] == ProxyHeaders.extractionUserAgent)
        #expect(h["Sec-Ch-Ua"] == "\"Chromium\";v=\"143\"")
        // Indice vide : retiré, jamais envoyé vide.
        #expect(h["Sec-Ch-Ua-Mobile"] == nil)
        #expect(h["Sec-Ch-Ua-Platform"] == nil)
    }

    @Test func dotSuffixMatchesSubdomainsOnly() {
        // « tnmr.org » seul n'appartient pas à LuluStream, ni « s1q2105.com » à Vidara.
        #expect(ProxyHeaders.apply("https://tnmr.org/a.m3u8", [:])["Origin"] == nil)
        #expect(ProxyHeaders.apply("https://s1q2105.com/a.ts", [:])["Origin"] == nil)
        #expect(ProxyHeaders.apply("https://s25-wyl7.s1q2105.com/a.ts", [:])["Origin"] == "https://vidara.to")
        #expect(ProxyHeaders.apply("https://s-eu-1.veevcdn.co/a.ts", [:])["Origin"] == "https://veev.to")
        // Un nom sans point ne matche pas un domaine qui finit pareil.
        #expect(ProxyHeaders.apply("https://notveev.to/a.ts", [:])["Origin"] == nil)
    }

    @Test func hostnameParsing() {
        #expect(ProxyHeaders.hostname(of: "https://user:pw@LuluStream.com.:443/x") == "lulustream.com")
        #expect(ProxyHeaders.hostname(of: "http://[::1]:8080/") == "[::1]")
        #expect(ProxyHeaders.hostname(of: "/relatif.m3u8") == nil)
        #expect(ProxyHeaders.hostname(of: "https:///rien") == nil)
    }
}
