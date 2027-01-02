import Foundation

/// Lecture d'un segment MPEG-TS, pour les réparations du relais.
nonisolated struct TransportStream {
    struct Track {
        /// Codec annoncé : 0x0F AAC, 0x1B H.264, 0x24 HEVC…
        var type: UInt8, pid: Int
    }

    /// Unité (PES) : une image, ou quelques trames de son. Horodatages en 1/90 000 s.
    struct Unit {
        var data: [UInt8] = []
        var decode: Int, shown: Int
        /// Place de `shown` dans le segment.
        var stamp: Int
    }

    private(set) var bytes: [UInt8]
    let tracks: [Track]

    init?(_ segment: Data) {
        bytes = [UInt8](segment)
        guard bytes.count >= 188 * 3, bytes[0] == 0x47, bytes[188] == 0x47 else { return nil }
        tracks = Self.tracks(bytes)
        guard !tracks.isEmpty else { return nil }
    }

    func track(_ types: UInt8...) -> Track? { tracks.first { types.contains($0.type) } }

    /// Pistes du premier programme.
    private static func tracks(_ ts: [UInt8]) -> [Track] {
        var program: Int?
        for base in stride(from: 0, through: ts.count - 188, by: 188) {
            guard ts[base] == 0x47, ts[base + 1] & 0x40 != 0, ts[base + 3] & 0x10 != 0 else { continue }
            let pid = pid(ts, base), end = base + 188
            guard pid == 0 || pid == program else { continue }
            var at = payload(ts, base)
            guard at < end else { continue }
            at += 1 + Int(ts[at])
            guard at + 12 <= end else { continue }
            if pid == 0 {
                // Le numéro 0 désigne le réseau, pas un programme.
                var entry = at + 8
                while entry + 4 <= end, ts[entry] == 0, ts[entry + 1] == 0 { entry += 4 }
                if entry + 4 <= end { program = Int(ts[entry + 2] & 31) << 8 | Int(ts[entry + 3]) }
                continue
            }
            let last = min(end, at + (Int(ts[at + 1] & 15) << 8 | Int(ts[at + 2])) - 1)
            var found: [Track] = []
            at += 12 + (Int(ts[at + 10] & 15) << 8 | Int(ts[at + 11]))
            while at + 5 <= last {
                found.append(Track(type: ts[at], pid: Int(ts[at + 1] & 31) << 8 | Int(ts[at + 2])))
                at += 5 + (Int(ts[at + 3] & 15) << 8 | Int(ts[at + 4]))
            }
            return found
        }
        return []
    }

    /// Unités d'une piste, dans l'ordre ; `limit` : les premières seulement.
    func units(_ track: Track, limit: Int = .max) -> [Unit] {
        var list: [Unit] = []
        for base in stride(from: 0, through: bytes.count - 188, by: 188) {
            guard bytes[base] == 0x47, Self.pid(bytes, base) == track.pid, bytes[base + 3] & 0x10 != 0 else { continue }
            var at = Self.payload(bytes, base)
            let end = base + 188
            guard at < end else { continue }
            if bytes[base + 1] & 0x40 != 0 {
                guard at + 19 <= end, bytes[at] == 0, bytes[at + 1] == 0, bytes[at + 2] == 1 else { continue }
                let flags = bytes[at + 7]
                if flags & 0x80 != 0 {
                    if list.count == limit { return list }
                    let shown = time(at + 9)
                    list.append(Unit(decode: flags & 0x40 != 0 ? time(at + 14) : shown, shown: shown, stamp: at + 9))
                }
                at += 9 + Int(bytes[at + 8])
            }
            // Sans horodatage, la suite de l'unité d'avant.
            guard at < end, !list.isEmpty else { continue }
            list[list.count - 1].data += bytes[at..<end]
        }
        return list
    }

    mutating func setTime(_ time: Int, at stamp: Int) {
        bytes.replaceSubrange(stamp..<(stamp + 5), with: Self.stamp(time, prefix: bytes[stamp] >> 4))
    }

    /// Décale le son de `delay` (1/90 000 s), quel que soit son codec.
    mutating func delaySound(by delay: Int) {
        guard let sound = track(0x03, 0x04, 0x0F, 0x11, 0x81, 0x87) else { return }
        for unit in units(sound) { setTime(unit.shown + delay, at: unit.stamp) }
    }

    private func time(_ t: Int) -> Int {
        Int(bytes[t] >> 1 & 7) << 30 | Int(bytes[t + 1]) << 22 | Int(bytes[t + 2] >> 1) << 15 | Int(bytes[t + 3]) << 7 | Int(bytes[t + 4] >> 1)
    }

    static func stamp(_ time: Int, prefix: UInt8) -> [UInt8] {
        [prefix << 4 | UInt8(time >> 30 & 7) << 1 | 1, UInt8(time >> 22 & 255), UInt8((time >> 15 & 127) << 1 | 1),
         UInt8(time >> 7 & 255), UInt8((time & 127) << 1 | 1)]
    }

    private static func pid(_ ts: [UInt8], _ base: Int) -> Int { Int(ts[base + 1] & 31) << 8 | Int(ts[base + 2]) }
    private static func payload(_ ts: [UInt8], _ base: Int) -> Int { base + 4 + (ts[base + 3] & 0x20 != 0 ? 1 + Int(ts[base + 4]) : 0) }
}

/// Son AAC d'un segment, trame par trame.
nonisolated struct AacSound {
    struct Frame {
        var data: [UInt8]
        var time: Int
    }

    /// Fréquence et canaux annoncés dans le flux.
    let rateIndex: UInt8, channels: UInt8
    private(set) var frames: [Frame] = []
    /// Unités du segment : place de l'horodatage, et rang de la première trame qui y commence.
    private var stamps: [(place: Int, frame: Int)] = []

    static let samples = 1024
    private static let rates = [96000, 88200, 64000, 48000, 44100, 32000, 24000, 22050, 16000, 12000, 11025, 8000, 7350]
    var rate: Int { Self.rates[Int(rateIndex)] }
    /// Fin du son : le segment suivant part de là si son horloge est à refaire.
    var end: Int { (frames.first?.time ?? 0) + length(frames.count) }

    private func length(_ count: Int) -> Int { count * Self.samples * 90_000 / rate }

    init?(_ units: [TransportStream.Unit]) {
        var format: (UInt8, UInt8)?, rest: [UInt8] = []
        for unit in units {
            let data = rest + unit.data
            // Une trame peut finir dans l'unité suivante, dont l'horodatage est celui de la première trame qui y commence.
            let begun = rest.isEmpty ? 0 : 1
            var at = 0, count = 0
            while at + 7 <= data.count {
                guard data[at] == 0xFF, data[at + 1] & 0xF6 == 0xF0, data[at + 2] >> 2 & 15 < 13 else { at += 1; continue }
                let size = Int(data[at + 3] & 3) << 11 | Int(data[at + 4]) << 3 | Int(data[at + 5] >> 5)
                let header = data[at + 1] & 1 == 1 ? 7 : 9
                guard size > header else { at += 1; continue }
                guard at + size <= data.count else { break }
                let found = (data[at + 2] >> 2 & 15, (data[at + 2] & 1) << 2 | data[at + 3] >> 6)
                format = format ?? found
                if count == begun { stamps.append((unit.stamp, frames.count)) }
                let step = Self.samples * 90_000 / Self.rates[Int(found.0)]
                frames.append(Frame(data: Array(data[(at + header)..<(at + size)]), time: unit.shown + (count - begun) * step))
                count += 1
                at += size
            }
            rest = Array(data[min(at, data.count)...])
        }
        guard let format else { return nil }
        (rateIndex, channels) = format
    }

    /// Certaines chaînes horodatent leur son sans rapport avec l'image.
    func isForeign(to image: Int) -> Bool {
        guard let first = frames.first, let last = frames.last else { return false }
        let drift = last.time - first.time - length(frames.count - 1)
        return abs(first.time - image) > 5 * 90_000 || abs(drift) > 90_000
    }

    /// AVPlayer attendrait pour rien : un son à l'horloge fausse est recalé à la suite du
    /// segment d'avant (`previous`), ou sur l'image si ce segment ne le précède pas. La
    /// lecture part, mais rien dans le flux ne dit l'écart d'origine, qui peut atteindre
    /// des dizaines de secondes. Vrai si le son a été recalé.
    mutating func align(on image: Int, after previous: Int?) -> Bool {
        guard isForeign(to: image) else { return false }
        let start = previous.flatMap { abs($0 - image) < 90_000 ? $0 : nil } ?? image
        for i in frames.indices { frames[i].time = start + length(i) }
        return true
    }

    /// Le segment, avec les horodatages de ce son.
    func write(into stream: inout TransportStream) {
        for (place, frame) in stamps { stream.setTime(frames[frame].time, at: place) }
    }
}
