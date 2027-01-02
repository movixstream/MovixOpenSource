import Foundation
import Testing
@testable import MovixTV

/// Repris de `SourceSelectorTest.kt` et `QualityCheckTest.kt`.
struct SourceSelectorTests {
    private func src(
        _ provider: Provider,
        _ lang: Lang = .vf,
        stream: String?? = .none,
        embed: String?? = .none,
        host: String? = nil,
        kind: StreamKind = .hls
    ) -> PlaybackSource {
        let name = provider.rawValue.uppercased()
        let langName = lang == .unknown ? "UNKNOWN" : lang.rawValue
        return PlaybackSource(
            provider: provider, label: provider.label, language: lang, host: host,
            embedUrl: embed ?? "https://\(provider.rawValue).embed/\(langName)",
            streamUrl: stream ?? "https://relay/\(name)/\(langName)",
            kind: kind
        )
    }

    @Test func uhdGoesLastWithoutHdrScreen() {
        func vodix(_ q: String) -> PlaybackSource {
            PlaybackSource(provider: .vodix, label: "Vodix \(q)", language: .vf, quality: q, streamUrl: "https://v/\(q)", kind: .hls)
        }
        let list = [vodix("2160p"), vodix("1080p"), src(.voltaflux)]
        #expect(SourceSelector.deferringUHD(list, hdr: false).map(\.quality) == ["1080p", nil, "2160p"])
        // La VF 4K reste devant la VOSTFR.
        let mixed = SourceSelector.deferringUHD([vodix("2160p"), src(.fstream, .vostfr)], hdr: false)
        #expect(mixed.map(\.language) == [.vf, .vostfr])
        #expect(SourceSelector.deferringUHD(list, hdr: true).map(\.quality) == ["2160p", "1080p", nil])
    }

    @Test func launchWaitsForAGoodSourceInTheWantedLanguage() {
        #expect(SourceSelector.ready([src(.purstream)], prefer: .vf, isTv: false))
        #expect(!SourceSelector.ready([src(.purstream, .vostfr), src(.coflix), src(.kisskh)], prefer: .vf, isTv: false))
        #expect(!SourceSelector.ready([src(.fstream, stream: .some(nil))], prefer: .vf, isTv: false))
        #expect(SourceSelector.ready([src(.kisskh)], prefer: .vf, isTv: true))
    }

    /// L'ordre est celui des routes, pas celui des réponses.
    @Test func partsAreJoinedInRouteOrder() {
        let parts = [SourceRepository.Part(order: 2, sources: [src(.vodix)]), .init(order: 0, sources: [src(.links)])]
        #expect(SourceRepository.joined(parts).map(\.provider) == [.links, .vodix])
    }

    @Test func vfBeforeVostfrWhateverTheRoute() {
        let list = SourceSelector.playable([src(.fstream, .vostfr), src(.purstream, embed: .some(nil))])
        #expect(list.first?.provider == .purstream)
    }

    @Test func serverHlsBeforePurstreamBeforeCommunityFiles() {
        let list = SourceSelector.playable([
            src(.links, embed: .some(nil), kind: .file),
            src(.purstream, embed: .some(nil)),
            src(.wiflix),
            src(.fstream),
        ])
        #expect(list.map(\.provider) == [.fstream, .wiflix, .purstream, .links])
    }

    private func volta(_ lang: Lang = .vf) -> PlaybackSource {
        PlaybackSource(provider: .voltaflux, label: "MiamMiam VF - 1080p", language: lang, quality: "1080p", kind: .hls, onDemand: true)
    }

    @Test func voltafluxIsPlayableWithoutUrlAndRanksJustAfterSwiftflux() {
        let list = SourceSelector.playable([
            src(.links, embed: .some(nil), kind: .file),
            src(.purstream, embed: .some(nil)),
            volta(),
            src(.swiftflux, embed: .some(nil), kind: .file),
            src(.fstream),
            src(.vodix, embed: .some(nil)),
        ])
        #expect(list.map(\.provider) == [.vodix, .fstream, .swiftflux, .voltaflux, .purstream, .links])
        // Seule source : lancée, et jamais proposée à la sonde par son URL (elle n'en a pas).
        let alone = SourceSelector.playable([volta(), volta()])
        #expect(alone.count == 1)
        #expect(SourceSelector.pick(alone, isTv: false) == alone.first)
        #expect(alone.first?.streamUrl == nil)
        #expect(alone.first.flatMap(SourceSelector.declaredHeight) == 1080)
    }

    @Test func voltafluxKeepsLanguageFirst() {
        let list = SourceSelector.playable([volta(.vostfr), src(.coflix)])
        #expect(list.first?.provider == .coflix)
    }

    @Test func hostOrderBreaksTies() {
        let list = SourceSelector.playable([
            src(.wiflix, stream: "a", embed: "https://fsvid.lol/e/1", host: "fsvid"),
            src(.wiflix, stream: "b", embed: "https://voe.sx/e/1", host: "voe"),
        ])
        #expect(list.first?.host == "voe")
    }

    @Test func duplicatesAndUnplayableAreRemoved() {
        let embed = "https://voe.sx/e/same"
        let list = SourceSelector.playable([
            src(.fstream, stream: "s1", embed: .some(embed)),
            src(.viper, stream: "s2", embed: .some(embed)), // même lecteur via une autre route
            src(.wiflix, stream: "s1", embed: "https://other/e"), // même flux
            src(.j1f, stream: .some(nil)),
        ])
        #expect(list.map(\.provider) == [.fstream])
    }

    @Test func deviceOnlyListsUnresolvedEmbeds() {
        let all = [
            src(.fstream, stream: "s1", embed: "https://voe.sx/e/1"),
            src(.viper, stream: .some(nil), embed: "https://voe.sx/e/1"), // déjà résolu ailleurs
            src(.j1f, stream: .some(nil), embed: "https://vidmoly.to/e/2"),
        ]
        #expect(SourceSelector.deviceOnly(all).map(\.embedUrl) == ["https://vidmoly.to/e/2"])
    }

    @Test func movieNeverStartsOnKisskhOrCoflixUnlessAlone() {
        let kiss = src(.kisskh, embed: .some(nil))
        let coflix = src(.coflix)
        let bravo = src(.purstream, .vostfr, embed: .some(nil))
        #expect(SourceSelector.pick(SourceSelector.playable([kiss, coflix, bravo]), isTv: false)?.provider == .purstream)
        #expect(SourceSelector.pick(SourceSelector.playable([kiss, coflix]), isTv: true)?.provider == .kisskh)
        #expect(SourceSelector.pick(SourceSelector.playable([coflix]), isTv: false)?.provider == .coflix)
        #expect(SourceSelector.pick([], isTv: false) == nil)
    }

    // MARK: Qualité lue dans les playlists

    private func hls(_ provider: Provider, _ host: String, _ lang: Lang = .vf) -> PlaybackSource {
        let name = provider.rawValue.uppercased()
        let langName = lang == .unknown ? "UNKNOWN" : lang.rawValue
        return src(provider, lang, stream: "https://relay/\(host)-proxy/\(name)/\(langName)",
                   embed: "https://\(host).embed/\(name)/\(langName)", host: host)
    }

    /// Hauteurs lues, en notes lisibles ici.
    private func r(_ pairs: (PlaybackSource, Int)...) -> [String: SourceSelector.Rating] {
        Dictionary(uniqueKeysWithValues: pairs.map { ($0.0.id, SourceSelector.Rating(height: $0.1)) })
    }

    @Test func hdSourceGoesFirstWithinTheLanguage() {
        // Cas réel : FStream VFQ - Vidzy en 864×360 lancé alors que Voe (Lynx) avait du 1728×720.
        let vidzy = hls(.fstream, "vidzy")
        let uqload = hls(.fstream, "uqload")
        let voe = hls(.wiflix, "voe")
        let ranked = SourceSelector.playable([voe, uqload, vidzy])
        #expect(ranked == [vidzy, uqload, voe]) // ordre des routes seul : FStream d'abord
        let sorted = SourceSelector.byQuality(ranked, ratings: r((vidzy, 486), (uqload, 486), (voe, 972)))
        #expect(SourceSelector.pick(sorted, isTv: false) == voe)
        #expect(sorted == [voe, vidzy, uqload])
    }

    @Test func vfStaysBeforeVostfrEvenInLowQuality() {
        let vf = hls(.fstream, "vidzy")
        let vostfr = hls(.fstream, "voe", .vostfr)
        let sorted = SourceSelector.byQuality(SourceSelector.playable([vostfr, vf]), ratings: r((vf, 360), (vostfr, 1080)))
        #expect(sorted.first == vf)
        #expect(SourceSelector.pick(sorted, isTv: false) == vf)
    }

    @Test func unknownBeforeKnownLowAndBestLowFirst() {
        let a = hls(.fstream, "voe")
        let b = hls(.wiflix, "voe")
        let c = hls(.viper, "voe")
        let d = hls(.j1f, "voe")
        let ranked = SourceSelector.playable([a, b, c, d])
        // a 360p, b inconnu (pas de réponse), c 480p, d 720p.
        let sorted = SourceSelector.byQuality(ranked, ratings: r((a, 360), (c, 480), (d, 720)))
        #expect(sorted == [d, b, c, a])
    }

    @Test func routeOrderKeptAmongHdAndWithoutProbe() {
        let a = hls(.fstream, "vidzy")
        let b = hls(.wiflix, "voe")
        let ranked = SourceSelector.playable([b, a])
        #expect(SourceSelector.byQuality(ranked, ratings: [:]) == ranked)
        #expect(SourceSelector.byQuality(ranked, ratings: r((a, 720), (b, 1080))) == ranked)
    }

    @Test func probeCandidatesAreOfThePickedLanguage() {
        let vf = hls(.fstream, "vidzy")
        let vostfr = hls(.wiflix, "voe", .vostfr)
        let file = src(.links, embed: .some(nil), kind: .file)
        let coflix = hls(.coflix, "voe")
        let kiss = src(.kisskh, embed: .some(nil))
        let playable = SourceSelector.playable([vf, vostfr, file, coflix, kiss])
        #expect(SourceSelector.probeCandidates(playable, isTv: false) == [vf, file])
        #expect(SourceSelector.probeCandidates(playable, isTv: true) == [vf, file, kiss])
        #expect(SourceSelector.probeCandidates(playable, isTv: true, limit: 1).count == 1)
        #expect(SourceSelector.probeCandidates([], isTv: false).isEmpty)
    }

    @Test func masterPlaylistBestHeight() {
        let master = """
            #EXTM3U
            #EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="audio0",NAME="Français",LANGUAGE="fr",URI="/a.m3u8"
            #EXT-X-STREAM-INF:PROGRAM-ID=1,BANDWIDTH=604440,RESOLUTION=864x360,CODECS="avc1.64001e,mp4a.40.2"
            /v1.m3u8
            #EXT-X-STREAM-INF:BANDWIDTH=1395370,RESOLUTION=1280x536,FRAME-RATE=25.000
            /v2.m3u8
            #EXT-X-I-FRAME-STREAM-INF:BANDWIDTH=28634,RESOLUTION=3840x2160,URI="/iframes.m3u8"
            """
        // 1280×536 (cinéma) vaut du 720p ; la variante I-frame 4K ne compte pas.
        #expect(HlsMaster.bestHeight(master) == 720)
        #expect(HlsMaster.bestHeight("#EXTM3U\n#EXT-X-STREAM-INF:RESOLUTION=864x360\n/v.m3u8") == 486)
        #expect(HlsMaster.bestHeight("#EXTM3U\n#EXTINF:6.0,\nseg0.ts\n") == nil) // playlist de segments
        #expect(HlsMaster.bestHeight("<html>pas une playlist</html>") == nil)
        #expect(HlsMaster.bestHeight("#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=1\n/v.m3u8") == nil) // sans résolution
    }

    // MARK: Codecs que l'appareil ne sait pas décoder

    /// Télé sans décodeur H.265 ni Dolby Digital Plus.
    private let noHevc: (String) -> Bool = { $0 != "video/hevc" && $0 != "audio/eac3" }

    @Test func masterPlaylistCodecs() {
        let v = HlsMaster.variants("#EXTM3U\n#EXT-X-STREAM-INF:RESOLUTION=1920x1080,CODECS=\"hvc1.1.6.L120.90, ec-3\"\n/v.m3u8")
        #expect(v == [Variant(height: 1080, codecs: ["hvc1.1.6.L120.90", "ec-3"])])
    }

    @Test func rateKeepsBestReadableVariant() {
        // H.265 en 1080p, H.264 en 720p : on lira le 720p.
        let both = [Variant(height: 1080, codecs: ["hvc1.1.6.L120.90", "mp4a.40.2"]), Variant(height: 720, codecs: ["avc1.64001f", "mp4a.40.2"])]
        #expect(SourceSelector.rate(both, supports: noHevc) == SourceSelector.Rating(height: 720))
        #expect(SourceSelector.rate(both, supports: { _ in true }) == SourceSelector.Rating(height: 1080))
        // Rien de lisible : on dit quoi.
        let hevc = [Variant(height: 1080, codecs: ["hev1.1.6.L120.90", "ec-3"])]
        #expect(SourceSelector.rate(hevc, supports: noHevc) == SourceSelector.Rating(height: 1080, unsupported: ["video/hevc", "audio/eac3"]))
        // Codec inconnu ou absent : supposé lisible.
        #expect(SourceSelector.rate([Variant(height: 480, codecs: ["xyz1"])], supports: noHevc) == SourceSelector.Rating(height: 480))
        #expect(SourceSelector.rate([], supports: noHevc) == nil)
    }

    @Test func unreadableSourcesGoLastWithinTheLanguage() {
        let hevc = hls(.fstream, "vidzy")
        let low = hls(.wiflix, "voe")
        let vostfr = hls(.viper, "voe", .vostfr)
        let ratings = [
            hevc.id: SourceSelector.Rating(height: 2160, unsupported: ["video/hevc"]),
            low.id: SourceSelector.Rating(height: 360),
        ]
        let sorted = SourceSelector.byQuality(SourceSelector.playable([hevc, low, vostfr]), ratings: ratings)
        #expect(sorted == [low, hevc, vostfr])
    }

    // MARK: Version préférée (réglages de lecture)

    @Test func preferredVersionRanksFirst() {
        let vf = hls(.fstream, "voe")
        let vostfr = hls(.wiflix, "voe", .vostfr)
        let vo = hls(.viper, "voe", .vo)
        let unknown = hls(.j1f, "voe", .unknown)
        let all = [vo, unknown, vostfr, vf]
        // Sans préférence : l'ordre d'avant (VF, VOSTFR, inconnu, VO).
        #expect(SourceSelector.playable(all) == [vf, vostfr, unknown, vo])
        #expect(SourceSelector.playable(all, prefer: .vf) == [vf, vostfr, unknown, vo])
        // VOSTFR : la VO (son d'origine) avant l'inconnu, la VF en dernier.
        #expect(SourceSelector.playable(all, prefer: .vostfr) == [vostfr, vo, unknown, vf])
        #expect(SourceSelector.playable(all, prefer: .vo) == [vo, vostfr, unknown, vf])
    }

    @Test func preferredVersionStaysFirstEvenInLowQuality() {
        let vf = hls(.fstream, "voe")
        let vostfr = hls(.wiflix, "vidzy", .vostfr)
        let ranked = SourceSelector.playable([vf, vostfr], prefer: .vostfr)
        let sorted = SourceSelector.byQuality(ranked, ratings: r((vf, 1080), (vostfr, 360)), prefer: .vostfr)
        #expect(sorted.first == vostfr)
        #expect(SourceSelector.pick(sorted, isTv: true) == vostfr)
        #expect(SourceSelector.probeCandidates(ranked, isTv: true) == [vostfr])
    }

    @Test func bestAndLowestQualityStayInThePreferredVersion() {
        let (low, mid, high) = (hls(.fstream, "voe"), hls(.wiflix, "vidzy"), hls(.vodix, "uqload"))
        let (unknown, vostfr) = (hls(.omega, "sibnet"), hls(.viper, "vidmoly", .vostfr))
        let ranked = SourceSelector.playable([low, mid, high, unknown, vostfr])
        let ratings = r((low, 480), (mid, 720), (high, 1080), (vostfr, 240))
        #expect(SourceSelector.byQuality(ranked, ratings: ratings, quality: .best) == [high, mid, low, unknown, vostfr])
        #expect(SourceSelector.byQuality(ranked, ratings: ratings, quality: .lowest) == [low, mid, high, unknown, vostfr])
    }

    /// Mêmes cas que le site, les télés LG et Android TV.
    @Test func qualityFollowsTheSharedCases() throws {
        struct Cases: Decodable {
            struct Source: Decodable { var id, language: String; var height: Int?; var dead: Bool? }
            struct Order: Decodable { var name: String; var quality: SourceQuality; var max: Int; var sources: [Source]; var expected: [String] }
            struct Played: Decodable { var name: String; var heights: [Int]; var max, expected: Int }
            struct Extract: Decodable { var name, prefer, first: String; var over: Bool; var device: [String]; var expected: String? }
            struct Hosts: Decodable { var name: String; var hosts, expected: [String] }
            var order: [Order]
            var played: [Played]
            var extract: [Extract]
            var hosts: [Hosts]
        }
        let root = URL(filePath: #filePath).deletingLastPathComponent().deletingLastPathComponent().deletingLastPathComponent()
        let cases = try JSONDecoder().decode(Cases.self, from: Data(contentsOf: root.appending(path: "tests/fixtures/sources.json")))
        for c in cases.order {
            let sources = c.sources.map { src(.fstream, Lang(rawValue: $0.language) ?? .unknown, stream: $0.id, embed: nil) }
            let ratings = Dictionary(uniqueKeysWithValues: zip(sources, c.sources).map { source, s in
                (source.id, SourceSelector.Rating(height: s.height, dead: s.dead ?? false))
            })
            let sorted = SourceSelector.byQuality(sources, ratings: ratings, quality: c.quality, limit: c.max)
            #expect(sorted.map(\.streamUrl) == c.expected, "\(c.name)")
        }
        func lang(_ name: String) -> Lang { Lang(rawValue: name) ?? .unknown }
        for c in cases.extract {
            let found = SourceSelector.extractFirst(lang(c.first), over: c.over, prefer: lang(c.prefer), device: Set(c.device.map(lang)))
            #expect(found == c.expected.map(lang), "\(c.name)")
        }
        for c in cases.hosts {
            let sources = c.hosts.map { src(.fstream, .vf, stream: $0, embed: .some(nil), host: $0) }
            #expect(SourceSelector.playable(sources).map(\.host) == c.expected, "\(c.name)")
        }
        for c in cases.played {
            #expect(SourceSelector.playedHeight(c.heights, limit: c.max) == c.expected, "\(c.name)")
        }
    }

    @Test func deviceAndWebListsFollowThePreferredVersion() {
        let vf = src(.j1f, .vf, stream: .some(nil), embed: "https://voe.sx/e/1", host: "voe")
        let vostfr = src(.viper, .vostfr, stream: .some(nil), embed: "https://voe.sx/e/2", host: "voe")
        let all = [vf, vostfr]
        #expect(SourceSelector.deviceCandidates(all).first?.language == .vf)
        #expect(SourceSelector.deviceCandidates(all, prefer: .vostfr).first?.language == .vostfr)
        #expect(SourceSelector.deviceOnly(all, prefer: .vostfr).first?.language == .vostfr)
        #expect(SourceSelector.webCandidates(all, prefer: .vostfr).first?.language == .vostfr)
    }

    @Test func storedVersionNamesAreReadSafely() {
        #expect(SourceSelector.versionOf("VOSTFR") == .vostfr)
        #expect(SourceSelector.versionOf("VO") == .vo)
        #expect(SourceSelector.versionOf(nil) == .vf)
        #expect(SourceSelector.versionOf("UNKNOWN") == .vf)
        #expect(SourceSelector.versionOf("n'importe quoi") == .vf)
    }

    @Test func declaredQualityCountsWhenNothingWasRead() {
        func file(_ label: String, quality: String? = nil) -> PlaybackSource {
            PlaybackSource(provider: .purstream, label: label, language: .vf, quality: quality, streamUrl: "https://cdn/\(label).mp4", kind: .file)
        }
        #expect(SourceSelector.declaredHeight(file("Bravo - pulse - 1080p - MULTI")) == 1080)
        #expect(SourceSelector.declaredHeight(file("SwiftFlux", quality: "4K")) == 2160)
        #expect(SourceSelector.declaredHeight(file("x", quality: "FHD")) == 1080)
        #expect(SourceSelector.declaredHeight(file("Viper", quality: "HD")) == nil)
        #expect(SourceSelector.declaredHeight(file("Film 11080p")) == nil) // pas une qualité
        // Un MP4 annoncé en 1080p passe devant un HLS lu en 360p.
        let mp4 = file("Bravo - pulse - 1080p - MULTI")
        let hlsLow = hls(.fstream, "vidzy")
        let sorted = SourceSelector.byQuality(SourceSelector.playable([hlsLow, mp4]), ratings: r((hlsLow, 486)))
        #expect(sorted.first == mp4)
    }
}

/// « Vérifier la qualité » : quelles sources portent le badge « Meilleure qualité ».
struct QualityCheckTests {
    private func measured(_ height: Int?, _ unsupported: String...) -> QualityResult {
        .measured(SourceSelector.Rating(height: height, unsupported: unsupported))
    }

    @Test func bestIsTheHighestReadableClassWithTies() {
        // 1776×1000 s'affiche « 1080p » comme un vrai 1080p : même classe, même badge.
        let results: [String: QualityResult] = ["a": measured(1080), "b": measured(1000), "c": measured(720), "d": .unavailable]
        #expect(QualityCheck.best(results) == ["a", "b"])
        #expect(QualityCheck.bestHeight(results) == 1080)
    }

    @Test func sourcesThisTvCannotDecodeAreNeverBest() {
        // Un 4K en H.265 sans décodeur ne vaut rien ici : le 1080p lisible gagne.
        let results: [String: QualityResult] = ["uhd": measured(2160, "video/hevc"), "hd": measured(1080)]
        #expect(QualityCheck.best(results) == ["hd"])
        #expect(QualityCheck.bestHeight(results) == 1080)
    }

    @Test func nothingMeasuredMeansNoBest() {
        let results: [String: QualityResult] = ["a": .checking, "b": .unknown, "c": .unavailable, "d": measured(nil)] // d : codecs lus, résolution non annoncée
        #expect(QualityCheck.best(results).isEmpty)
        #expect(QualityCheck.bestHeight(results) == nil)
        #expect(QualityCheck.best([:]).isEmpty)
    }
}
