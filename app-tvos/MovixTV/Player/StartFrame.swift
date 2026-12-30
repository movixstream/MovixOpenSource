import Foundation

/// Image de départ des flux H.264 qui n'en envoient jamais (certaines chaînes
/// en direct) : AVPlayer attend une image IDR pour montrer quelque chose et
/// n'en sort que le son. Une image grise, dans le format annoncé par le flux,
/// est glissée avant la première image complète : le décodeur part de là.
nonisolated enum StartFrame {
    /// Segment MPEG-TS avec son image de départ ; `nil` s'il en a déjà une ou s'il n'est pas du H.264 connu.
    static func insert(into segment: Data) -> Data? {
        let ts = [UInt8](segment)
        guard ts.count >= 188 * 2, ts[0] == 0x47, ts[188] == 0x47, let picture = firstPicture(ts) else { return nil }
        let nals = nalUnits(picture.payload)
        guard !nals.contains(where: { $0.first.map { $0 & 31 } == 5 }), let sps = nals.first(where: { $0.first.map { $0 & 31 } == 7 }),
              let frame = idr(sps: Array(sps)) else { return nil }
        let pps = nals.filter { $0.first.map { $0 & 31 } == 8 }.map(Array.init)
        var unit: [UInt8] = [0, 0, 0, 1, 0x09, 0xF0]
        for nal in [Array(sps)] + pps + [frame.pps, frame.slice] { unit += [0, 0, 0, 1] + nal }
        // Juste avant l'image qui suit (20 ms).
        let time = (picture.time &- 1800) & 0x1_FFFF_FFFF
        let pes: [UInt8] = [0, 0, 1, picture.stream, 0, 0, 0x84, 0x80, 5] + stamp(time) + unit
        let at = picture.packet * 188
        return Data(ts[..<at] + packets(pes, pid: picture.pid, counter: ts[at + 3] & 15) + ts[at...])
    }

    // MARK: MPEG-TS

    private struct Picture {
        /// Rang du premier paquet, piste, type de flux, horodatage de décodage et données H.264.
        var packet: Int, pid: Int, stream: UInt8, time: Int
        var payload: [UInt8]
    }

    /// Première image vidéo qui annonce son format (SPS).
    private static func firstPicture(_ ts: [UInt8]) -> Picture? {
        var current: Picture?
        func complete(_ picture: Picture?) -> Bool {
            picture.map { nalUnits($0.payload).contains { $0.first.map { $0 & 31 } == 7 } } ?? false
        }
        for packet in 0..<(ts.count / 188) {
            let base = packet * 188
            guard ts[base] == 0x47 else { return nil }
            guard ts[base + 3] & 0x10 != 0 else { continue }
            let pid = Int(ts[base + 1] & 31) << 8 | Int(ts[base + 2])
            if let current, current.pid != pid { continue }
            let start = base + 4 + (ts[base + 3] & 0x20 != 0 ? 1 + Int(ts[base + 4]) : 0), end = base + 188
            guard start < end else { continue }
            guard ts[base + 1] & 0x40 != 0 else {
                current?.payload += ts[start..<end]
                continue
            }
            if complete(current) { return current }
            guard end - start > 19, ts[start] == 0, ts[start + 1] == 0, ts[start + 2] == 1, ts[start + 3] & 0xF0 == 0xE0,
                  ts[start + 7] & 0x80 != 0 else { continue }
            let data = start + 9 + Int(ts[start + 8])
            guard data <= end else { continue }
            let t = start + (ts[start + 7] & 0x40 != 0 ? 14 : 9)
            let time = Int(ts[t] >> 1 & 7) << 30 | Int(ts[t + 1]) << 22 | Int(ts[t + 2] >> 1) << 15 | Int(ts[t + 3]) << 7 | Int(ts[t + 4] >> 1)
            current = Picture(packet: packet, pid: pid, stream: ts[start + 3], time: time, payload: Array(ts[data..<end]))
        }
        return complete(current) ? current : nil
    }

    private static func stamp(_ time: Int) -> [UInt8] {
        [UInt8(0x21 | (time >> 30 & 7) << 1), UInt8(time >> 22 & 255), UInt8((time >> 15 & 127) << 1 | 1),
         UInt8(time >> 7 & 255), UInt8((time & 127) << 1 | 1)]
    }

    /// Paquets de la piste, par multiple de 16 : le compteur des suivants reste juste.
    private static func packets(_ pes: [UInt8], pid: Int, counter: UInt8) -> [UInt8] {
        let count = ((pes.count + 183) / 184 + 15) / 16 * 16
        var out: [UInt8] = [], rest = pes[...]
        out.reserveCapacity(count * 188)
        for index in 0..<count {
            // Au moins un octet pour chacun des paquets à venir.
            let chunk = rest.prefix(min(184, rest.count - (count - index - 1)))
            rest = rest.dropFirst(chunk.count)
            let filler = 184 - chunk.count
            out += [0x47, (index == 0 ? 0x40 : 0) | UInt8(pid >> 8), UInt8(pid & 255),
                    (filler > 0 ? 0x30 : 0x10) | (counter &+ UInt8(index & 15)) & 15]
            if filler > 0 { out.append(UInt8(filler - 1)) }
            if filler > 1 { out += [0] + [UInt8](repeating: 0xFF, count: filler - 2) }
            out += chunk
        }
        return out
    }

    /// Unités H.264 séparées par leurs codes de départ.
    static func nalUnits(_ data: [UInt8]) -> [ArraySlice<UInt8>] {
        var starts: [Int] = [], i = 0
        while i + 2 < data.count {
            if data[i + 2] > 1 { i += 3 } else if data[i] == 0, data[i + 1] == 0, data[i + 2] == 1 { starts.append(i + 3); i += 3 } else { i += 1 }
        }
        return starts.indices.map { n in
            var end = n + 1 < starts.count ? starts[n + 1] - 3 : data.count
            while end > starts[n], n + 1 < starts.count, data[end - 1] == 0 { end -= 1 }
            return data[starts[n]..<end]
        }
    }

    // MARK: H.264

    /// Image grise au format `sps`, avec ses propres réglages (PPS 200, sans CABAC) : chaque bloc tient en un octet.
    static func idr(sps: [UInt8]) -> (pps: [UInt8], slice: [UInt8])? {
        guard let format = Format(sps) else { return nil }
        let id = 200
        var pps = BitWriter()
        pps.ue(id); pps.ue(format.id)
        pps.bits(0, 2)
        pps.ue(0); pps.ue(0); pps.ue(0)
        pps.bits(0, 3)
        pps.ue(0); pps.ue(0); pps.ue(0)
        // Filtre anti-blocs réglé par image, et coupé dans celle-ci.
        pps.bits(0b100, 3)

        var slice = BitWriter()
        slice.ue(0); slice.ue(7); slice.ue(id)
        slice.bits(0, format.frameNumberBits + (format.framesOnly ? 0 : 1))
        slice.ue(0)
        slice.bits(0, format.orderBits)
        slice.bits(0, 2)
        slice.ue(0); slice.ue(1)
        for block in 0..<(format.width * format.height) {
            if format.adaptive, block % 2 == 0 { slice.bits(0, 1) }
            // Bloc 16×16 prédit à la moyenne, sans détail.
            slice.bits(0b0010_0111, 8)
        }
        return ([0x68] + escaped(pps.finished()), [0x65] + escaped(slice.finished()))
    }

    /// Ce que l'image doit reprendre du format du flux.
    private struct Format {
        var id = 0, frameNumberBits = 0, orderBits = 0
        /// En blocs de 16 pixels.
        var width = 0, height = 0
        var framesOnly = true, adaptive = false

        init?(_ sps: [UInt8]) {
            var r = BitReader(unescaped(sps.dropFirst()))
            let profile = r.bits(8)
            _ = r.bits(16)
            id = r.ue()
            if [100, 110, 122, 244].contains(profile) {
                // 4:2:0 sur 8 bits seulement.
                guard r.ue() == 1, r.ue() == 0, r.ue() == 0 else { return nil }
                _ = r.bits(1)
                if r.bits(1) == 1 { for list in 0..<8 where r.bits(1) == 1 { r.skipScalingList(list < 6 ? 16 : 64) } }
            }
            frameNumberBits = r.ue() + 4
            switch r.ue() {
            case 0: orderBits = r.ue() + 4
            case 2: break
            default: return nil
            }
            _ = r.ue(); _ = r.bits(1)
            width = r.ue() + 1
            height = r.ue() + 1
            framesOnly = r.bits(1) == 1
            if !framesOnly {
                height *= 2
                adaptive = r.bits(1) == 1
            }
            guard !r.overrun, frameNumberBits <= 16, orderBits <= 16, width <= 256, height <= 256 else { return nil }
        }
    }

    private struct BitReader {
        private let data: [UInt8]
        private var position = 0
        var overrun: Bool { position > data.count * 8 }

        init(_ data: [UInt8]) { self.data = data }

        mutating func bits(_ count: Int) -> Int {
            var value = 0
            for _ in 0..<count {
                let byte = position / 8
                value = value << 1 | (byte < data.count ? Int(data[byte] >> (7 - UInt8(position % 8)) & 1) : 0)
                position += 1
            }
            return value
        }

        mutating func ue() -> Int {
            var zeros = 0
            while bits(1) == 0 {
                zeros += 1
                if zeros > 24 || overrun { return 0 }
            }
            return (1 << zeros) - 1 + bits(zeros)
        }

        mutating func skipScalingList(_ size: Int) {
            var last = 8, next = 8
            for _ in 0..<size {
                if next != 0 {
                    let code = ue()
                    next = (last + (code % 2 == 1 ? (code + 1) / 2 : -code / 2) + 256) % 256
                }
                if next != 0 { last = next }
            }
        }
    }

    private struct BitWriter {
        private var data: [UInt8] = [], free = 0

        mutating func bits(_ value: Int, _ count: Int) {
            for shift in (0..<count).reversed() {
                if free == 0 { data.append(0); free = 8 }
                free -= 1
                data[data.count - 1] |= UInt8(value >> shift & 1) << UInt8(free)
            }
        }

        mutating func ue(_ value: Int) {
            let length = Int.bitWidth - (value + 1).leadingZeroBitCount
            bits(value + 1, 2 * length - 1)
        }

        mutating func finished() -> [UInt8] {
            bits(1, 1)
            return data
        }
    }

    /// Octets d'échappement : un code de départ n'apparaît jamais dans une unité.
    private static func escaped(_ data: [UInt8]) -> [UInt8] {
        var out: [UInt8] = [], zeros = 0
        out.reserveCapacity(data.count)
        for byte in data {
            if zeros >= 2, byte <= 3 { out.append(3); zeros = 0 }
            out.append(byte)
            zeros = byte == 0 ? zeros + 1 : 0
        }
        return out
    }

    private static func unescaped(_ data: ArraySlice<UInt8>) -> [UInt8] {
        var out: [UInt8] = [], zeros = 0
        for byte in data {
            if zeros >= 2, byte == 3 { zeros = 0; continue }
            out.append(byte)
            zeros = byte == 0 ? zeros + 1 : 0
        }
        return out
    }
}
