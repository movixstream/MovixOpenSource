import Foundation

/// Plage d'octets d'une ressource amont (`EXT-X-BYTERANGE`, `BYTERANGE=`).
nonisolated struct ByteRange: Hashable, Sendable {
    var offset: Int
    var length: Int

    var lastByte: Int { offset + length - 1 }
}

/// Ce que le relais sert pour une adresse locale.
nonisolated enum ProxyKind: String, Sendable {
    /// Adresse donnée au lecteur : manifeste réécrit, ou fichier passé tel quel.
    case auto = "a"
    /// Manifeste HLS (maître ou média) à réécrire.
    case playlist = "p"
    /// Segment (ou `EXT-X-MAP`) chargé en entier, débarrassé de ses enveloppes.
    case segment = "s"
    /// En-tête MP4 fabriqué pour une chaîne en HEVC (`HevcFragments`).
    case initialization = "i"
    /// Petite ressource passée telle quelle (clé, données de session).
    case resource = "k"
}

/// Une URI d'un manifeste à faire repasser par le relais.
nonisolated struct ProxyLink: Sendable {
    var url: URL
    var kind: ProxyKind
    var range: ByteRange?
    /// Extension à donner à l'adresse locale d'un segment dont l'URL amont
    /// n'en dit rien (image JPEG de Vodix, PNG+TS…).
    var fallbackExtension: String
}

/// Réécriture d'un manifeste HLS : toutes les URI (variantes, `EXT-X-MEDIA`,
/// `EXT-X-MAP`, `EXT-X-KEY` http, segments, relatives ou absolues) passent par
/// `link`, qui rend l'adresse locale.
///
/// **Plages d'octets.** Retirer une enveloppe PNG ou les blocs Vodix change la
/// taille d'un segment : une plage `EXT-X-BYTERANGE` ne pourrait plus être
/// servie telle quelle à AVPlayer. Chaque plage est donc déplacée dans
/// l'adresse locale du segment (une adresse par plage) et la ligne
/// `EXT-X-BYTERANGE` (ou l'attribut `BYTERANGE` de `EXT-X-MAP`) est retirée :
/// AVPlayer demande la ressource locale entière, le relais demande la plage à
/// l'amont, la nettoie et sert le résultat avec sa vraie taille. Android fait
/// l'équivalent en annonçant la taille réduite à l'extracteur.
nonisolated enum HlsRewriter {
    /// Vrai si la réponse est un manifeste HLS (type annoncé, ou début du texte).
    static func looksLikePlaylist(contentType: String?, url: URL, prefix: Data?) -> Bool {
        if let type = contentType?.lowercased(), type.contains("mpegurl") { return true }
        if let prefix, startsWithExtM3U(prefix) { return true }
        return url.pathExtension.lowercased() == "m3u8" && prefix == nil
    }

    /// Playlist d'un seul fichier, long de `duration` secondes.
    static func playlist(duration: Double, file: String) -> String {
        let length = max(1, duration)
        return """
            #EXTM3U
            #EXT-X-VERSION:6
            #EXT-X-TARGETDURATION:\(Int(length.rounded(.up)))
            #EXT-X-MEDIA-SEQUENCE:0
            #EXT-X-PLAYLIST-TYPE:VOD
            #EXTINF:\(String(format: "%.3f", locale: Locale(identifier: "en_US_POSIX"), length)),
            \(file)
            #EXT-X-ENDLIST

            """
    }

    /// Lecture depuis le début du manifeste : un son décalé et son image ne sont pas dans le même segment.
    static func startEarly(_ playlist: String) -> String {
        guard let first = playlist.range(of: "#EXTINF") else { return playlist }
        return playlist.replacingCharacters(in: first.lowerBound..<first.lowerBound, with: "#EXT-X-START:TIME-OFFSET=0\n")
    }

    /// Manifeste de segments MPEG-TS remis en MP4 : version et en-tête qui vont avec.
    static func addInitialization(_ file: String, to playlist: String) -> String {
        var lines = playlist.split(separator: "\n", omittingEmptySubsequences: false).map(String.init)
        guard let first = lines.firstIndex(where: { $0.hasPrefix("#EXTINF") }) else { return playlist }
        lines.insert("#EXT-X-MAP:URI=\"\(file)\"", at: first)
        lines.removeAll { $0.hasPrefix("#EXT-X-VERSION") }
        lines.insert("#EXT-X-VERSION:7", at: 1)
        return lines.joined(separator: "\n")
    }

    static func startsWithExtM3U(_ data: Data) -> Bool {
        var bytes = data.prefix(16)
        if bytes.starts(with: [0xef, 0xbb, 0xbf]) { bytes = bytes.dropFirst(3) }
        return bytes.starts(with: Array("#EXTM3U".utf8))
    }

    static func rewrite(_ text: String, base: URL, link: (ProxyLink) -> String) -> String {
        let lines = text.split(omittingEmptySubsequences: false, whereSeparator: \.isNewline)
        let isMaster = text.contains("#EXT-X-STREAM-INF") || text.contains("#EXT-X-I-FRAME-STREAM-INF")
        let fallback = text.contains("#EXT-X-MAP") ? "m4s" : "ts"
        var out: [String] = []
        out.reserveCapacity(lines.count)
        var pendingRange: (length: Int, offset: Int?)?
        /// Fin de la dernière plage lue dans chaque ressource : une plage sans
        /// `@offset` commence juste après.
        var lastEnd: [URL: Int] = [:]

        for raw in lines {
            let line = raw.trimmingCharacters(in: .whitespaces)
            if line.isEmpty {
                out.append("")
                continue
            }
            if line.hasPrefix("#") {
                if line.hasPrefix("#EXT-X-BYTERANGE:") {
                    pendingRange = parseRange(String(line.dropFirst("#EXT-X-BYTERANGE:".count)))
                    continue
                }
                out.append(rewriteTag(completeHdrVariant(line), base: base, fallback: fallback, lastEnd: &lastEnd, link: link))
                continue
            }
            guard let url = resolve(line, base: base) else {
                out.append(line)
                pendingRange = nil
                continue
            }
            var range: ByteRange?
            if let pending = pendingRange {
                let offset = pending.offset ?? lastEnd[url] ?? 0
                range = ByteRange(offset: offset, length: pending.length)
                lastEnd[url] = offset + pending.length
                pendingRange = nil
            }
            out.append(link(ProxyLink(url: url, kind: isMaster ? .playlist : .segment, range: range, fallbackExtension: fallback)))
        }
        return out.joined(separator: "\n")
    }

    /// AVPlayer refuse toute la liste maîtresse si une variante HDR
    /// (`VIDEO-RANGE` PQ ou HLG) n'annonce pas `FRAME-RATE` (Vodix 2160p).
    /// Faute de mieux, la cadence du cinéma : la vraie se lit dans le flux,
    /// l'attribut ne sert qu'au choix de la variante et de l'affichage.
    static func completeHdrVariant(_ line: String) -> String {
        guard line.hasPrefix("#EXT-X-STREAM-INF:"), !line.contains("FRAME-RATE="),
              let range = line.firstMatch(of: #/VIDEO-RANGE=([A-Z]+)/#), range.1 != "SDR" else { return line }
        return line + ",FRAME-RATE=23.976"
    }

    /// `longueur[@offset]`.
    static func parseRange(_ value: String) -> (length: Int, offset: Int?)? {
        let parts = value.trimmingCharacters(in: .whitespaces).split(separator: "@", maxSplits: 1)
        guard let length = parts.first.flatMap({ Int($0) }), length > 0 else { return nil }
        if parts.count == 2 {
            guard let offset = Int(parts[1]), offset >= 0 else { return nil }
            return (length, offset)
        }
        return (length, nil)
    }

    private static func resolve(_ value: String, base: URL) -> URL? {
        guard let url = URL(string: value, relativeTo: base)?.absoluteURL,
              let scheme = url.scheme?.lowercased(), scheme == "http" || scheme == "https" else { return nil }
        return VidzyHls.sign(url, playlist: base)
    }

    // Propriétés calculées : une Regex n'est pas Sendable.
    private static var uriPattern: Regex<(Substring, Substring)> { #/URI="([^"]*)"/# }
    private static var byteRangePattern: Regex<(Substring, Substring)> { #/,?BYTERANGE="([^"]*)"/# }

    private static func rewriteTag(_ line: String, base: URL, fallback: String, lastEnd: inout [URL: Int],
                                   link: (ProxyLink) -> String) -> String {
        guard let match = line.firstMatch(of: uriPattern) else { return line }
        let tag = line.prefix { $0 != ":" }
        let kind: ProxyKind
        switch tag {
        case "#EXT-X-MEDIA", "#EXT-X-I-FRAME-STREAM-INF", "#EXT-X-RENDITION-REPORT": kind = .playlist
        case "#EXT-X-MAP", "#EXT-X-PART", "#EXT-X-PRELOAD-HINT": kind = .segment
        default: kind = .resource // EXT-X-KEY, EXT-X-SESSION-KEY, EXT-X-SESSION-DATA…
        }
        // Clé FairPlay (`skd://`), `data:` : rien à relayer.
        guard let url = resolve(String(match.1), base: base) else { return line }
        var result = line
        var range: ByteRange?
        if kind == .segment, let rangeMatch = line.firstMatch(of: byteRangePattern),
           let parsed = parseRange(String(rangeMatch.1)) {
            // Sans offset (EXT-X-PART), la plage dépend de la précédente : laissée telle quelle.
            if let offset = parsed.offset ?? (tag == "#EXT-X-MAP" ? 0 : nil) {
                range = ByteRange(offset: offset, length: parsed.length)
                lastEnd[url] = offset + parsed.length
                result.removeSubrange(rangeMatch.range)
                // Attribut en tête : la virgule qui le suivait reste.
                if let colon = result.firstIndex(of: ":"), result[colon...].hasPrefix(":,") {
                    result.remove(at: result.index(after: colon))
                }
            }
        }
        let local = link(ProxyLink(url: url, kind: kind, range: range, fallbackExtension: fallback))
        if let uri = result.firstMatch(of: uriPattern) {
            result.replaceSubrange(uri.range, with: "URI=\"\(local)\"")
        }
        return result
    }
}
