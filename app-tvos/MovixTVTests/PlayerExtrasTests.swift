import Foundation
import Testing
@testable import MovixTV

/// Menus du lecteur (Source, Épisodes, vitesse) et sonde de « Vérifier la qualité ».
struct PlayerMenuRulesTests {
    private func device(_ host: String, extracted: Bool = false) -> PlaybackSource {
        PlaybackSource(provider: .fstream, label: "\(host) VF", language: .vf, host: host,
                       embedUrl: "https://\(host).embed/x", streamUrl: extracted ? "https://cdn/\(host).m3u8" : nil,
                       extracted: extracted)
    }

    private func server(_ provider: Provider, quality: String? = nil) -> PlaybackSource {
        PlaybackSource(provider: provider, label: provider.label, language: .vf, quality: quality, streamUrl: "https://relay/\(provider.rawValue)")
    }

    @Test func extractedPlayerKeepsItsRow() {
        let rows = [device("voe"), device("uqload"), device("vidmoly")]
        let done = device("uqload", extracted: true)
        let result = PlayerMenuRules.deviceRows(device: rows, sources: [server(.vodix), done])
        #expect(result.map(\.host) == ["voe", "uqload", "vidmoly"])
        #expect(result[1].playable)
        #expect(result[1].id == rows[1].id)
    }

    @Test func pendingRowsAreCapped() {
        let rows = (0..<40).map { device("h\($0)") }
        let done = device("h39", extracted: true)
        let result = PlayerMenuRules.deviceRows(device: rows, sources: [done], max: 30)
        #expect(result.filter { !$0.playable }.count == 30)
        // Un lecteur déjà extrait reste, même au-delà de la limite.
        #expect(result.last?.host == "h39")
    }

    @Test func qualityTargetsListEachSourceOnce() {
        let done = device("uqload", extracted: true)
        let targets = PlayerMenuRules.qualityTargets(sources: [server(.vodix), done],
                                                     deviceRows: PlayerMenuRules.deviceRows(device: [device("uqload"), device("voe")], sources: [done]))
        #expect(targets.map(\.id) == [server(.vodix).id, done.id, device("voe").id])
    }

    @Test func extractionStateComesBeforeMeasure() {
        let measured = QualityResult.measured(SourceSelector.Rating(height: 1080))
        #expect(PlayerMenuRules.note(result: measured, extraction: .running, playable: false)
            == String(localized: "extraction…", bundle: L10n.bundle))
        #expect(PlayerMenuRules.note(result: nil, extraction: .failed, playable: false)
            == String(localized: "ne répond pas", bundle: L10n.bundle))
        #expect(PlayerMenuRules.note(result: .unavailable, extraction: nil, playable: true)
            == String(localized: "ne répond pas", bundle: L10n.bundle))
        #expect(PlayerMenuRules.note(result: measured, extraction: .ok, playable: true) == nil)
        #expect(PlayerMenuRules.note(result: nil, extraction: nil, playable: false) == nil)
    }

    @Test func unreadableNoteNamesTheCodecs() throws {
        let rating = SourceSelector.Rating(height: 2160, unsupported: ["video/dolby-vision", "audio/vnd.dts"])
        let note = try #require(PlayerMenuRules.note(result: .measured(rating), extraction: nil, playable: true))
        #expect(note.contains("Dolby Vision + DTS"))
    }

    @Test func titleShowsMeasuredQualityThenNote() {
        let vodix = server(.vodix, quality: "HD")
        #expect(PlayerMenuRules.title(vodix, device: false, result: nil, note: nil) == "VF · HD · Vodix")
        let measured = QualityResult.measured(SourceSelector.Rating(height: 1000))
        #expect(PlayerMenuRules.title(vodix, device: false, result: measured, note: nil) == "VF · 1080p · Vodix")
        #expect(PlayerMenuRules.title(device("voe"), device: true, result: nil, note: "ne répond pas") == "VF · voe · ne répond pas")
    }

    @Test func checkRowFollowsProgress() {
        let idle = PlayerMenuRules.checkRow(progress: nil, results: [:])
        #expect(idle.title == String(localized: "Vérifier la qualité", bundle: L10n.bundle))
        let results: [String: QualityResult] = ["a": .measured(SourceSelector.Rating(height: 720)), "b": .checking]
        let running = PlayerMenuRules.checkRow(progress: QualityProgress(done: 1, total: 2), results: results)
        #expect(running.title.contains("1/2"))
        #expect(running.subtitle.contains("720p"))
        let done = PlayerMenuRules.checkRow(progress: QualityProgress(done: 2, total: 2), results: ["a": .unavailable])
        #expect(done.subtitle == String(localized: "Aucune source n'a donné sa qualité", bundle: L10n.bundle))
    }

    @Test func speedLabelsFollowTheLanguage() {
        #expect(PlayerMenuRules.speedLabel(0.75, locale: Locale(identifier: "fr_FR")) == "×0,75")
        #expect(PlayerMenuRules.speedLabel(0.5, locale: Locale(identifier: "en_US")) == "×0.5")
        #expect(PlayerMenuRules.speedLabel(1, locale: Locale(identifier: "fr_FR")) == String(localized: "Normale", bundle: L10n.bundle))
        #expect(PlayerMenuRules.speeds == [0.25, 0.5, 0.75, 1, 1.25, 1.5, 1.75, 2])
    }

    @Test func episodeTitleFallsBackToItsNumber() {
        #expect(PlayerMenuRules.episodeTitle(Episode(number: 3, title: "Le Retour", overview: "")) == "3. Le Retour")
        #expect(PlayerMenuRules.episodeTitle(Episode(number: 4, title: "", overview: ""))
            == String(localized: "Épisode \(4)", bundle: L10n.bundle))
    }
}

/// Repris de `StreamProbeTest.kt` : ce que disent les premiers octets d'un flux.
struct StreamProbeTests {
    private func box(_ type: String, _ payload: Data) -> Data {
        var d = Data()
        let size = UInt32(8 + payload.count)
        d.append(contentsOf: withUnsafeBytes(of: size.bigEndian, Array.init))
        d.append(contentsOf: Array(type.utf8))
        d.append(payload)
        return d
    }

    private func u32(_ v: UInt32) -> Data { Data(withUnsafeBytes(of: v.bigEndian, Array.init)) }

    /// MP4 minimal : `ftyp`, éventuellement `mdat` avant `moov`, une piste vidéo.
    private func mp4(width: UInt32, height: UInt32, codec: String, mdatBefore: Int = 0) -> Data {
        let tkhd = box("tkhd", Data(count: 76) + u32(width << 16) + u32(height << 16))
        let stsd = box("stsd", Data(count: 4) + u32(1) + u32(16) + Data(codec.utf8))
        let trak = box("trak", tkhd + box("mdia", box("minf", box("stbl", stsd + box("stts", Data(count: 8))))))
        var file = box("ftyp", Data("isom".utf8) + Data(count: 4))
        if mdatBefore > 0 { file += box("mdat", Data(count: mdatBefore)) }
        return file + box("moov", trak)
    }

    private func classify(_ data: Data, kind: StreamKind = .hls) async -> ProbeOutcome {
        let head = data.prefix(StreamProbe.maxPlaylist)
        return await StreamProbe.classify(Data(head), kind: kind) { offset, length in
            guard offset < data.count else { return nil }
            return data.subdata(in: offset ..< min(offset + length, data.count))
        }
    }

    @Test func hlsMasterGivesItsVariants() async {
        let master = """
        #EXTM3U
        #EXT-X-STREAM-INF:BANDWIDTH=800000,RESOLUTION=1280x720,CODECS="avc1.64001f,mp4a.40.2"
        720.m3u8
        #EXT-X-STREAM-INF:BANDWIDTH=3000000,RESOLUTION=1920x1080,CODECS="hvc1.2.4.L120.90,ec-3"
        1080.m3u8
        """
        let outcome = await classify(Data(master.utf8))
        #expect(outcome == .found([Variant(height: 720, codecs: ["avc1.64001f", "mp4a.40.2"]),
                                   Variant(height: 1080, codecs: ["hvc1.2.4.L120.90", "ec-3"])]))
    }

    @Test func mediaPlaylistIsUnknown() async {
        #expect(await classify(Data("#EXTM3U\n#EXTINF:10,\nseg1.ts\n".utf8)) == .unknown)
    }

    @Test func webPageIsUnreachable() async {
        #expect(await classify(Data("  <!DOCTYPE html><html>".utf8)) == .unreachable)
    }

    @Test func otherBytesDependOnTheKind() async {
        let mkv = Data([0x1A, 0x45, 0xDF, 0xA3, 0, 0, 0, 0, 0, 0])
        #expect(await classify(mkv, kind: .file) == .unknown)
        #expect(await classify(mkv, kind: .hls) == .unreachable)
    }

    @Test func mp4HeaderGivesSizeAndCodec() async {
        let outcome = await classify(mp4(width: 1920, height: 800, codec: "avc1"), kind: .file)
        #expect(outcome == .found([Variant(height: 1080, codecs: ["avc1"])]))
    }

    @Test func moovAfterTheDataIsFound() async {
        // `moov` au-delà de la première page : lu par une requête de plus.
        let outcome = await classify(mp4(width: 1280, height: 720, codec: "hvc1", mdatBefore: 200_000), kind: .file)
        #expect(outcome == .found([Variant(height: 720, codecs: ["hvc1"])]))
    }

    @Test func absurdSizesAreRejectedNotCrashing() async {
        // Boîte de 64 bits : tailles au-delà d'un entier signé, puis juste en dessous.
        for high: UInt32 in [0xFFFF_FFFF, 0x7FFF_FFFF] {
            let file = box("ftyp", Data(count: 8)) + u32(1) + Data("moov".utf8) + u32(high) + u32(0xFFFF_FFFF)
            #expect(await classify(file, kind: .file) == .unknown)
        }
        let playlist = "#EXTM3U\n#EXT-X-STREAM-INF:RESOLUTION=9000000000000000000x720\na.m3u8\n"
        #expect(await classify(Data(playlist.utf8)) == .found([Variant(height: nil)]))
    }

    @Test func playerCodecsAreSupported() {
        #expect(CodecSupport.supports("video/avc"))
        #expect(CodecSupport.supports("audio/eac3"))
        #expect(!CodecSupport.supports("audio/vnd.dts"))
        #expect(!CodecSupport.supports("video/x-vnd.on2.vp9"))
    }
}
