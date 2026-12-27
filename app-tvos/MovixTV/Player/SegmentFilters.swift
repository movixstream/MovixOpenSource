import Foundation

/// Segments MPEG-TS déguisés en PNG : une vraie image PNG minuscule (IHDR …
/// IEND) suivie du flux TS. Certains hébergeurs s'en servent pour passer les
/// filtres de CDN ; AVPlayer ne reconnaît pas ce format. Port de
/// `PngWrappedMpegTs.kt` d'Android TV.
nonisolated enum PngWrappedMpegTs {
    static let maxEnvelopeBytes = 4_096
    static let tsPacketBytes = 188
    static let requiredTsPackets = 3

    private static let signature: [UInt8] = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]

    static func startsLikePng(_ bytes: Data) -> Bool {
        bytes.count >= signature.count && bytes.prefix(signature.count).elementsEqual(signature)
    }

    /// Position du premier paquet TS après l'enveloppe PNG, ou `nil` si ce n'est
    /// pas une enveloppe valide suivie d'au moins trois paquets TS (octet 0x47).
    static func payloadOffset(_ data: Data) -> Int? {
        let bytes = [UInt8](data.prefix(maxEnvelopeBytes + tsPacketBytes * requiredTsPackets))
        let available = bytes.count
        guard startsLikePng(data) else { return nil }
        var cursor = signature.count
        var sawIhdr = false
        while cursor + 12 <= available && cursor + 12 <= maxEnvelopeBytes {
            let dataLength = bytes[cursor..<cursor + 4].reduce(0) { ($0 << 8) | Int($1) }
            guard dataLength <= maxEnvelopeBytes else { return nil }
            let chunkEnd = cursor + 12 + dataLength
            guard chunkEnd <= available, chunkEnd <= maxEnvelopeBytes else { return nil }
            let type = String(decoding: bytes[cursor + 4..<cursor + 8], as: UTF8.self)
            if !sawIhdr {
                guard type == "IHDR", dataLength == 13 else { return nil }
                sawIhdr = true
            }
            if type == "IEND" {
                guard dataLength == 0, available - chunkEnd >= tsPacketBytes * requiredTsPackets else { return nil }
                for packet in 0..<requiredTsPackets where bytes[chunkEnd + packet * tsPacketBytes] != 0x47 {
                    return nil
                }
                return chunkEnd
            }
            cursor = chunkEnd
        }
        return nil
    }

    /// Le segment sans son enveloppe PNG ; tel quel s'il n'en a pas.
    static func unwrap(_ data: Data) -> Data {
        guard let offset = payloadOffset(data), offset > 0 else { return data }
        return data.subdata(in: data.startIndex + offset..<data.endIndex)
    }
}

/// Blocs de marqueur des segments Vodix (port de `VodixBlocksDataSource.kt`).
///
/// Vodix range chaque segment dans des commentaires JPEG (`FF FE`) d'une image
/// TikTok : le segment est découpé en tranches de `chunk` octets, chacune
/// précédée d'un bloc de `block` octets (marqueur, longueur, puis des zéros).
/// La plage HLS d'un segment commence après son premier bloc et contient les
/// suivants : il faut les retirer. Les segments plus anciens n'ont pas de
/// blocs : rien n'est retiré tant que le premier bloc attendu n'est pas reconnu.
nonisolated enum VodixBlocks {
    static let block = 188
    static let chunk = 188 * 347 // 65 236 octets

    /// Vrai si `data` (le début d'une plage) porte un bloc à l'octet `chunk`.
    /// `rangeLength` est la taille de la plage si elle est connue : la longueur
    /// écrite dans le bloc doit alors tomber juste.
    static func hasBlocks(_ data: Data, rangeLength: Int?) -> Bool {
        guard data.count >= chunk + block else { return false }
        let base = data.startIndex
        guard data[base + chunk] == 0xff, data[base + chunk + 1] == 0xfe else { return false }
        let length = (Int(data[base + chunk + 2]) << 8) | Int(data[base + chunk + 3])
        let chunkLength = length - (block - 2)
        guard chunkLength >= 1, chunkLength <= chunk else { return false }
        if let rangeLength {
            let expected = min(chunk, rangeLength - chunk - block)
            guard chunkLength == expected else { return false }
        }
        for i in (chunk + 4)..<(chunk + block) where data[base + i] != 0 { return false }
        return true
    }

    /// Taille du segment une fois les blocs retirés, pour une plage de `range` octets.
    static func strippedLength(_ range: Int) -> Int {
        range - block * ((range - 1) / (chunk + block))
    }

    /// La plage sans ses blocs : la première tranche, puis pour chaque bloc
    /// la tranche qui le suit.
    static func strip(_ data: Data) -> Data {
        var out = Data(capacity: strippedLength(data.count))
        var cursor = data.startIndex
        let end = data.endIndex
        let firstEnd = min(cursor + chunk, end)
        out.append(data[cursor..<firstEnd])
        cursor = firstEnd
        while cursor < end {
            cursor = min(cursor + block, end)
            let next = min(cursor + chunk, end)
            out.append(data[cursor..<next])
            cursor = next
        }
        return out
    }

    /// Les règles d'Android : seules les plages de taille connue, hors début de
    /// fichier, assez longues pour porter un bloc, sont sondées.
    static func filter(_ data: Data, rangeOffset: Int?, rangeLength: Int?) -> Data {
        guard let rangeOffset, rangeOffset > 0, let rangeLength, rangeLength > chunk + block,
              hasBlocks(data, rangeLength: rangeLength) else { return data }
        return strip(data)
    }
}
