import Foundation

/// Segments MPEG-TS en HEVC remis en MP4 fragmenté : AVPlayer ne lit le HEVC
/// que là, et ne sort que le son d'un MPEG-TS. L'image et le son (AAC) sont
/// repris tels quels, seul l'emballage change.
nonisolated struct HevcFragments {
    private struct Image {
        var data: [UInt8]
        /// Horodatages en 1/90 000 s ; `decode` ne revient jamais en arrière.
        var decode: Int, shown: Int
        var key = false
    }

    private var images: [Image] = []
    private(set) var sound: AacSound?
    /// Du son est annoncé, sans rien dans ce segment.
    private(set) var missesSound = false
    /// VPS, SPS et PPS.
    private var settings: [[UInt8]] = []

    /// `nil` si le segment n'est pas du MPEG-TS avec une image HEVC, et du son AAC s'il en a.
    /// Le début d'un segment suffit à `initialization()`.
    init?(_ stream: TransportStream) {
        guard let video = stream.track(0x24) else { return nil }
        for unit in stream.units(video) { addImage(unit) }
        if let audio = stream.track(0x0F) { sound = AacSound(stream.units(audio)) }
        // Un son que l'emballage ne sait pas reprendre serait perdu sans le dire.
        guard !images.isEmpty, Set(settings.map(Self.type)) == [32, 33, 34], sound != nil || stream.track(0x03, 0x04, 0x11, 0x81, 0x87) == nil else { return nil }
        missesSound = sound == nil && stream.track(0x0F) != nil
    }

    /// L'en-tête du flux n'a pas de piste pour le son : il est laissé de côté.
    mutating func mute() { sound = nil }

    /// Voir `AacSound.align`. Rend la fin du son s'il a été recalé.
    mutating func alignSound(after previous: Int?) -> Int? {
        sound?.align(on: images[0].shown, after: previous) == true ? sound?.end : nil
    }

    // MARK: Image

    private static func type(_ nal: some Collection<UInt8>) -> UInt8 { (nal.first ?? 0) >> 1 & 63 }

    private mutating func addImage(_ unit: TransportStream.Unit) {
        var sample = Image(data: [], decode: unit.decode, shown: unit.shown)
        sample.data.reserveCapacity(unit.data.count + 16)
        for nal in StartFrame.nalUnits(unit.data) where nal.count > 2 {
            let type = Self.type(nal)
            switch type {
            case 32...34:
                // Rangés dans l'en-tête ; les premiers de chaque numéro suffisent.
                if !settings.contains(where: { $0.elementsEqual(nal) }) { settings.append(Array(nal)) }
                continue
            // Séparateur et remplissage : rien à garder.
            case 35, 38: continue
            case 16...23: sample.key = true
            default: break
            }
            sample.data += Self.be32(nal.count)
            sample.data += nal
        }
        guard !sample.data.isEmpty else { return }
        if let last = images.last, sample.decode <= last.decode { sample.decode = last.decode + 1 }
        images.append(sample)
    }

    // MARK: MP4

    /// En-tête commun à tous les segments du flux.
    func initialization() -> Data? {
        guard let sps = settings.first(where: { Self.type($0) == 33 }), let format = Format(sps) else { return nil }
        var tracks = track(1, timescale: 90_000, size: (format.width, format.height), handler: "vide",
                           header: Self.full("vmhd", flags: 1, [UInt8](repeating: 0, count: 8)), entry: videoEntry(format))
        var extends = Self.full("trex", Self.be32(1) + Self.be32(1) + [UInt8](repeating: 0, count: 12))
        if let sound {
            tracks += track(2, timescale: sound.rate, size: (0, 0), handler: "soun",
                            header: Self.full("smhd", [0, 0, 0, 0]), entry: soundEntry(sound))
            extends += Self.full("trex", Self.be32(2) + Self.be32(1) + [UInt8](repeating: 0, count: 12))
        }
        // En plusieurs étapes : d'un seul tenant, le compilateur abandonne le calcul des types.
        var header: [UInt8] = Self.be32(0) + Self.be32(0) + Self.be32(1000)
        header += Self.be32(0) + Self.be32(0x10000)
        header += [1, 0, 0, 0] + [UInt8](repeating: 0, count: 8)
        header += Self.matrix
        header += [UInt8](repeating: 0, count: 24)
        header += Self.be32(3)
        var brands: [UInt8] = Array("iso5".utf8)
        brands += Self.be32(512)
        brands += Array("iso5iso6mp41".utf8)
        var movie: [UInt8] = Self.full("mvhd", header)
        movie += tracks
        movie += Self.box("mvex", extends)
        return Data(Self.box("ftyp", brands) + Self.box("moov", movie))
    }

    /// Ajouté à tous les horodatages : un son avancé ne passe jamais sous zéro.
    private static let origin = 3600 * 90_000

    /// Le segment, dans l'emballage qu'AVPlayer accepte, le son décalé de `soundDelay` (1/90 000 s).
    func fragment(soundDelay: Int = 0) -> Data {
        let step = images.count > 1 ? (images[images.count - 1].decode - images[0].decode) / (images.count - 1) : 1800
        var picture: [UInt8] = []
        for (i, sample) in images.enumerated() {
            let length = i + 1 < images.count ? images[i + 1].decode - sample.decode : max(1, step)
            picture += Self.be32(length) + Self.be32(sample.data.count) + Self.be32(sample.key ? 0x0200_0000 : 0x0101_0000)
                + Self.be32(sample.shown - sample.decode)
        }
        let frames = sound?.frames ?? []
        let audio = frames.flatMap { Self.be32($0.data.count) }
        func head(_ offset: Int) -> [UInt8] {
            var tracks = Self.run(1, at: images[0].decode + Self.origin, count: images.count, flags: 0xF01, offset: offset, samples: picture)
            if let sound, let first = frames.first {
                tracks += Self.run(2, at: (first.time + Self.origin + soundDelay) * sound.rate / 90_000, count: frames.count, flags: 0x201, length: AacSound.samples,
                                   offset: offset + images.reduce(0) { $0 + $1.data.count }, samples: audio)
            }
            return Self.box("moof", Self.full("mfhd", Self.be32(1)) + tracks)
        }
        // Les données suivent l'en-tête, dont la taille ne dépend pas de l'adresse écrite dedans.
        let moof = head(head(0).count + 8)
        let size = images.reduce(0) { $0 + $1.data.count } + frames.reduce(0) { $0 + $1.data.count }
        var out = Data(capacity: moof.count + size + 32)
        out.append(contentsOf: Self.box("styp", Array("msdh".utf8) + Self.be32(0) + Array("msdhmsix".utf8)))
        out.append(contentsOf: moof)
        out.append(contentsOf: Self.be32(size + 8) + Array("mdat".utf8))
        for sample in images { out.append(contentsOf: sample.data) }
        for sample in frames { out.append(contentsOf: sample.data) }
        return out
    }

    private static func run(_ track: Int, at time: Int, count: Int, flags: Int, length: Int? = nil, offset: Int, samples: [UInt8]) -> [UInt8] {
        // Adresses comptées depuis le début du fragment ; durée commune quand toutes les trames se valent.
        let head = full("tfhd", flags: 0x20000 | (length == nil ? 0 : 8), be32(track) + (length.map(be32) ?? []))
        let start = full("tfdt", version: 1, be32(time >> 32) + be32(time))
        return box("traf", head + start + full("trun", version: 1, flags: flags, be32(count) + be32(offset) + samples))
    }

    private func track(_ id: Int, timescale: Int, size: (Int, Int), handler: String, header: [UInt8], entry: [UInt8]) -> [UInt8] {
        let zeros = { [UInt8](repeating: 0, count: $0) }
        let head = Self.full("tkhd", flags: 3, zeros(8) + Self.be32(id) + zeros(20) + (id == 2 ? [1, 0] : [0, 0]) + zeros(2)
            + Self.matrix + Self.be32(size.0 << 16) + Self.be32(size.1 << 16))
        let media = Self.full("mdhd", zeros(8) + Self.be32(timescale) + zeros(4) + [0x55, 0xC4, 0, 0])
        let name = Self.full("hdlr", zeros(4) + Array(handler.utf8) + zeros(13))
        let data = Self.box("dinf", Self.full("dref", Self.be32(1) + Self.full("url ", flags: 1, [])))
        let table = Self.box("stbl", Self.full("stsd", Self.be32(1) + entry) + Self.full("stts", zeros(4)) + Self.full("stsc", zeros(4))
            + Self.full("stsz", zeros(8)) + Self.full("stco", zeros(4)))
        return Self.box("trak", head + Self.box("mdia", media + name + Self.box("minf", header + data + table)))
    }

    private func videoEntry(_ format: Format) -> [UInt8] {
        var config: [UInt8] = [1]
        config += format.profile
        config += [0xF0, 0, 0xFC, 0xFC | format.chroma, 0xF8 | format.lumaDepth, 0xF8 | format.chromaDepth, 0, 0]
        config += [format.layers << 3 | format.nested << 2 | 3, 3]
        for type in UInt8(32)...34 {
            let list = settings.filter { Self.type($0) == type }
            config += [0x80 | type] + Self.be16(list.count)
            for nal in list { config += Self.be16(nal.count) + nal }
        }
        var entry: [UInt8] = [0, 0, 0, 0, 0, 0, 0, 1]
        entry += [UInt8](repeating: 0, count: 16)
        entry += Self.be16(format.width) + Self.be16(format.height)
        entry += Self.be32(0x480000) + Self.be32(0x480000) + Self.be32(0)
        entry += [0, 1]
        entry += [UInt8](repeating: 0, count: 32)
        entry += [0, 0x18, 0xFF, 0xFF]
        entry += Self.box("hvcC", config)
        return Self.box("hvc1", entry)
    }

    private func soundEntry(_ sound: AacSound) -> [UInt8] {
        var config: [UInt8] = [2 << 3 | sound.rateIndex >> 1, (sound.rateIndex & 1) << 7 | sound.channels << 3]
        // 24 kHz et moins : du HE-AAC, dont la moitié haute se perd si elle n'est pas annoncée.
        if (6...8).contains(sound.rateIndex) {
            let full = sound.rateIndex - 3
            config = [5 << 3 | sound.rateIndex >> 1, (sound.rateIndex & 1) << 7 | sound.channels << 3 | full >> 1, (full & 1) << 7 | 2 << 2]
        }
        let decoder: [UInt8] = [0x04, UInt8(15 + config.count), 0x40, 0x15] + [UInt8](repeating: 0, count: 11) + [0x05, UInt8(config.count)] + config
        let stream: [UInt8] = [0x03, UInt8(3 + decoder.count + 3), 0, 0, 0] + decoder + [0x06, 1, 2]
        return Self.box("mp4a", [0, 0, 0, 0, 0, 0, 0, 1] + [UInt8](repeating: 0, count: 8) + [0, sound.channels == 1 ? 1 : 2, 0, 16, 0, 0, 0, 0]
            + Self.be32(sound.rate << 16) + Self.full("esds", stream))
    }

    /// Ce que l'en-tête MP4 répète du format de l'image (SPS).
    private struct Format {
        var profile: [UInt8] = [], layers: UInt8 = 1, nested: UInt8 = 0
        var chroma: UInt8 = 1, lumaDepth: UInt8 = 0, chromaDepth: UInt8 = 0
        var width = 0, height = 0

        init?(_ sps: [UInt8]) {
            let data = StartFrame.unescaped(sps[2...])
            guard data.count > 16 else { return nil }
            layers = (data[0] >> 1 & 7) + 1
            nested = data[0] & 1
            profile = Array(data[1..<13])
            var r = StartFrame.BitReader(data)
            _ = r.bits(13 * 8)
            let below = Int(layers) - 1
            if below > 0 {
                let present = (0..<8).map { _ in (r.bits(1), r.bits(1)) }.prefix(below)
                for (profile, level) in present { _ = r.bits(profile * 88 + level * 8) }
            }
            _ = r.ue()
            chroma = UInt8(truncatingIfNeeded: r.ue())
            if chroma == 3 { _ = r.bits(1) }
            width = r.ue(); height = r.ue()
            if r.bits(1) == 1 {
                let left = r.ue(), right = r.ue(), top = r.ue(), bottom = r.ue()
                width -= (left + right) * (chroma == 1 || chroma == 2 ? 2 : 1)
                height -= (top + bottom) * (chroma == 1 ? 2 : 1)
            }
            lumaDepth = UInt8(truncatingIfNeeded: r.ue())
            chromaDepth = UInt8(truncatingIfNeeded: r.ue())
            guard !r.overrun, chroma <= 3, lumaDepth <= 7, chromaDepth <= 7, (16...8192).contains(width), (16...8192).contains(height) else { return nil }
        }
    }

    private static let matrix: [UInt8] = be32(0x10000) + be32(0) + be32(0) + be32(0) + be32(0x10000) + be32(0) + be32(0) + be32(0) + be32(0x4000_0000)

    private static func box(_ name: String, _ content: [UInt8]) -> [UInt8] { be32(content.count + 8) + Array(name.utf8) + content }
    private static func full(_ name: String, version: UInt8 = 0, flags: Int = 0, _ content: [UInt8]) -> [UInt8] {
        box(name, [version] + be32(flags).dropFirst() + content)
    }
    private static func be16(_ value: Int) -> [UInt8] { [UInt8(value >> 8 & 255), UInt8(value & 255)] }
    private static func be32(_ value: Int) -> [UInt8] { be16(value >> 16) + be16(value) }
}
