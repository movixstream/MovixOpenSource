import CoreMedia
import Foundation
import VideoToolbox

/// Réponse de `StreamProbe.probe` pour une source.
nonisolated enum ProbeOutcome: Sendable, Equatable {
    /// Pas de réponse dans le délai, refus du serveur, page web à la place du flux.
    case unreachable
    /// Le flux répond sans annoncer sa résolution (playlist de segments, conteneur non lu).
    case unknown
    case found([Variant])
}

/// Qualité et codecs réels d'un flux, sans rien lire de la vidéo : la
/// playlist HLS maîtresse (`RESOLUTION=`, `CODECS=`) ou l'en-tête d'un MP4
/// (boîte `moov`). Port de `StreamProbe.kt` d'Android TV, pour « Vérifier la
/// qualité ». Les requêtes partent avec les en-têtes du relais local
/// (`ProxyHeaders`), comme celles du lecteur.
nonisolated struct StreamProbe: Sendable {
    static let maxPlaylist = 64 * 1024

    var session: URLSession = StreamProbe.makeSession()
    /// Délai d'une requête : « Vérifier la qualité » ne retient personne.
    var callTimeout: TimeInterval = 8

    static func makeSession() -> URLSession {
        let config = URLSessionConfiguration.ephemeral
        config.urlCache = nil
        config.requestCachePolicy = .reloadIgnoringLocalAndRemoteCacheData
        config.httpMaximumConnectionsPerHost = 4
        return URLSession(configuration: config)
    }

    /// Sonde d'une source, bornée à `total`. Le type annoncé n'est qu'un
    /// indice : un MP4 peut arriver pour du HLS et l'inverse ; on regarde
    /// les premiers octets.
    @concurrent
    func probe(_ source: PlaybackSource, total: Duration = .seconds(16)) async -> ProbeOutcome {
        // À la demande (VoltaFlux) : son URL à usage unique se verrouillerait sur cette requête.
        if source.onDemand { return .unknown }
        guard let raw = source.streamUrl, let url = URL(string: raw) else { return .unreachable }
        let kind = source.kind
        let headers = source.headers
        return await withTaskGroup(of: ProbeOutcome?.self) { group in
            group.addTask { await probeOnce(url, headers: headers, kind: kind) }
            group.addTask {
                try? await Task.sleep(for: total)
                return nil
            }
            let first = await group.next() ?? nil
            group.cancelAll()
            return first ?? .unreachable
        }
    }

    /// Variantes des sources qui ont répondu avant `total`, par `PlaybackSource.id` ;
    /// lues avant de lancer, sans faire attendre davantage.
    @concurrent
    func variants(_ sources: [PlaybackSource], total: Duration = .seconds(4)) async -> [String: [Variant]] {
        await withTaskGroup(of: (String, ProbeOutcome).self) { group in
            for source in sources { group.addTask { (source.id, await probe(source, total: total)) } }
            var out: [String: [Variant]] = [:]
            for await (id, outcome) in group {
                if case .found(let variants) = outcome { out[id] = variants }
            }
            return out
        }
    }

    private func probeOnce(_ url: URL, headers: [String: String], kind: StreamKind) async -> ProbeOutcome {
        // Premier morceau : la playlist entière (64 Ko) ou la première page d'un MP4, de même taille.
        guard let head = await fetch(url, headers: headers, offset: 0, length: Self.maxPlaylist, ranged: kind == .file) else {
            return .unreachable
        }
        return await Self.classify(head, kind: kind) { offset, length in
            await fetch(url, headers: headers, offset: offset, length: length, ranged: true)
        }
    }

    /// Ce que disent les premiers octets d'un flux (`head`) ; `read` lit la
    /// suite d'un MP4. Séparé du réseau pour les tests.
    static func classify(_ head: Data, kind: StreamKind, read: @escaping @Sendable (Int, Int) async -> Data?) async -> ProbeOutcome {
        let start = String(decoding: head.prefix(512), as: UTF8.self).drop(while: \.isWhitespace)
        if start.hasPrefix("#EXTM3U") {
            let found = HlsMaster.variants(String(decoding: head, as: UTF8.self))
            return found.isEmpty ? .unknown : .found(found)
        }
        // Page web (lien expiré, captcha…) à la place du flux.
        if start.hasPrefix("<") { return .unreachable }
        if head.count >= 8, String(decoding: head[head.startIndex + 4 ..< head.startIndex + 8], as: UTF8.self) == "ftyp" {
            let mp4 = await Mp4Header.read { offset, length in offset == 0 ? head : await read(offset, length) }
            return mp4.map { .found([$0]) } ?? .unknown
        }
        // Le serveur répond, mais ni HLS ni MP4 : MKV, AVI… sans taille lue ici.
        return kind == .file ? .unknown : .unreachable
    }

    /// `length` octets à partir de `offset` (requête `Range` si `ranged`), ou
    /// `nil` si erreur. Jamais un fichier entier : la lecture s'arrête à la
    /// longueur demandée.
    private func fetch(_ url: URL, headers: [String: String], offset: Int, length: Int, ranged: Bool) async -> Data? {
        var request = URLRequest(url: url, timeoutInterval: callTimeout)
        for (name, value) in ProxyHeaders.apply(url.absoluteString, headers) {
            request.setValue(value, forHTTPHeaderField: name)
        }
        if ranged { request.setValue("bytes=\(offset)-\(offset + length - 1)", forHTTPHeaderField: "Range") }
        guard let (bytes, response) = try? await session.bytes(for: request),
              let http = response as? HTTPURLResponse,
              (200..<300).contains(http.statusCode), offset == 0 || http.statusCode == 206 else { return nil }
        var data = Data()
        data.reserveCapacity(min(length, 1 << 16))
        do {
            for try await byte in bytes {
                data.append(byte)
                if data.count >= length { break }
            }
        } catch {
            return data.isEmpty ? nil : data
        }
        return data
    }
}

/// En-tête d'un fichier MP4 : taille de l'image (`tkhd`) et code du codec
/// (`stsd`) de chaque piste, lus par pages de 64 Ko. La boîte `moov` est au
/// début (« faststart ») ou après les données (`mdat`) : on saute de boîte
/// en boîte sans lire les données. Port de `Mp4Header` d'Android TV.
nonisolated enum Mp4Header {
    private static let containers: Set<String> = ["moov", "trak", "mdia", "minf", "stbl"]
    static let page = 64 * 1024
    static let maxReads = 8
    /// Aucun fichier vidéo n'approche cette taille (1 Po).
    private static let maxSize = 1 << 50

    /// `read` rend jusqu'à `length` octets à partir de `offset` (moins en fin
    /// de fichier), ou `nil`. `nil` si le fichier n'est pas un MP4 lisible.
    static func read(_ read: @escaping @Sendable (Int, Int) async -> Data?) async -> Variant? {
        let pages = Pages(read: read)
        var offset = 0
        var moov: Range<Int>?
        while moov == nil {
            guard let box = await pages.box(offset) else { return nil }
            if offset == 0, box.type != "ftyp" { return nil }
            if box.type == "moov" { moov = box.content }
            offset = box.end
        }
        var height: Int?
        var codecs: [String] = []
        await pages.walk(moov!) { type, content in
            switch type {
            case "tkhd":
                // Largeur et hauteur (16.16) : les 8 derniers octets de la boîte.
                guard let wh = await pages.bytes(content.upperBound - 8, 8) else { return }
                let w = Int(u32(wh, 0) >> 16)
                let h = Int(u32(wh, 4) >> 16)
                if w > 0, h > 0 { height = max(height ?? 0, HlsMaster.equivalentHeight(width: w, height: h)) }
            case "stsd":
                // version/drapeaux (4), nombre d'entrées (4), puis taille (4) et code de la première entrée.
                guard let head = await pages.bytes(content.lowerBound, 16) else { return }
                codecs.append(String(decoding: head[12..<16], as: UTF8.self))
            default:
                break
            }
        }
        return height == nil && codecs.isEmpty ? nil : Variant(height: height, codecs: codecs)
    }

    private nonisolated struct Box {
        var type: String
        var content: Range<Int>
        var end: Int
    }

    /// Pages gardées en mémoire, `maxReads` requêtes au plus.
    private nonisolated final class Pages {
        private let read: @Sendable (Int, Int) async -> Data?
        private var cache: [Int: Data] = [:]
        private var reads = 0

        init(read: @escaping @Sendable (Int, Int) async -> Data?) { self.read = read }

        func bytes(_ offset: Int, _ length: Int) async -> Data? {
            guard offset >= 0 else { return nil }
            var out = Data(capacity: length)
            while out.count < length {
                let pos = offset + out.count
                let start = pos - pos % page
                var chunk = cache[start]
                if chunk == nil {
                    reads += 1
                    guard reads <= maxReads, let fetched = await read(start, page) else { return nil }
                    // Rebasée à zéro : `Data` venue d'une tranche garde ses indices.
                    chunk = Data(fetched)
                    cache[start] = chunk
                }
                let i = pos - start
                guard let chunk, i < chunk.count else { return nil }
                let n = min(length - out.count, chunk.count - i)
                out.append(chunk[i ..< i + n])
            }
            return out
        }

        func box(_ offset: Int) async -> Box? {
            guard let h = await bytes(offset, 8) else { return nil }
            var size = Int(u32(h, 0))
            let type = String(decoding: h[4..<8], as: UTF8.self)
            var header = 8
            if size == 1 {
                guard let large = await bytes(offset + 8, 8) else { return nil }
                size = Int(exactly: u32(large, 0) << 32 | u32(large, 4)) ?? 0
                header = 16
            }
            // Taille 0 (« jusqu'à la fin ») ou corrompue ; au-delà de `maxSize`, les calculs de position déborderaient.
            guard size >= header, size <= maxSize else { return nil }
            return Box(type: type, content: (offset + header) ..< (offset + size), end: offset + size)
        }

        /// Parcourt les boîtes de `range`, en descendant dans les conteneurs
        /// utiles. Après `stsd`, le reste de `stbl` (tables d'index) est sauté.
        func walk(_ range: Range<Int>, _ visit: (String, Range<Int>) async -> Void) async {
            var offset = range.lowerBound
            while offset + 8 <= range.upperBound {
                guard let box = await box(offset) else { return }
                if containers.contains(box.type) {
                    await walk(box.content, visit)
                } else {
                    await visit(box.type, box.content)
                }
                if box.type == "stsd" { return }
                offset = box.end
            }
        }
    }

    private static func u32(_ b: Data, _ i: Int) -> UInt64 {
        let s = b.startIndex + i
        return UInt64(b[s]) << 24 | UInt64(b[s + 1]) << 16 | UInt64(b[s + 2]) << 8 | UInt64(b[s + 3])
    }
}

/// Formats que l'Apple TV sait décoder avec AVPlayer (types MIME de `Codecs.mimeOf`).
nonisolated enum CodecSupport {
    static func supports(_ mime: String) -> Bool {
        switch mime {
        case "video/avc", "video/mp4v-es", "audio/mp4a-latm", "audio/ac3", "audio/eac3", "audio/eac3-joc", "audio/flac", "audio/opus":
            return true
        case "video/hevc":
            return VTIsHardwareDecodeSupported(kCMVideoCodecType_HEVC)
        case "video/dolby-vision":
            return VTIsHardwareDecodeSupported(kCMVideoCodecType_DolbyVisionHEVC)
        case "video/av01":
            return VTIsHardwareDecodeSupported(kCMVideoCodecType_AV1)
        // VP9, DTS, TrueHD, AC-4 : AVPlayer ne les lit pas.
        default:
            return false
        }
    }
}
