import Compression
import Foundation

nonisolated struct SubtitleCue: Sendable, Equatable {
    var start: Double
    var end: Double
    var text: String
}

/// Sous-titres externes (SRT, WebVTT) lus par l'appli et dessinés au-dessus
/// de la vidéo : AVPlayer ne sait pas ajouter un fichier à un flux. Port de
/// `Subtitles.kt` d'Android TV.
nonisolated enum Subtitles {
    private static var timePattern: Regex<(Substring, Substring?, Substring, Substring, Substring)> {
        #/(?:(\d+):)?(\d{1,2}):(\d{2})[.,](\d{1,3})/#
    }

    static func parseTime(_ raw: some StringProtocol) -> Double? {
        guard let m = String(raw).firstMatch(of: timePattern),
              let mi = Double(m.2), let se = Double(m.3) else { return nil }
        let h = m.1.flatMap { Double($0) } ?? 0
        let ms = Double(String(m.4).padding(toLength: 3, withPad: "0", startingAt: 0)) ?? 0
        return (h * 60 + mi) * 60 + se + ms / 1000
    }

    /// Lit un fichier SRT ou VTT ; cues triées par début, blocs illisibles ignorés.
    static func parse(_ raw: String) -> [SubtitleCue] {
        let text = raw.replacingOccurrences(of: "\u{FEFF}", with: "")
            .replacingOccurrences(of: "\r\n", with: "\n").replacingOccurrences(of: "\r", with: "\n")
        var cues: [SubtitleCue] = []
        for block in text.split(separator: #/\n[ \t]*\n/#) {
            let lines = block.split(separator: "\n").filter { !$0.allSatisfy(\.isWhitespace) }
            guard let index = lines.firstIndex(where: { $0.contains("-->") }) else { continue }
            let parts = lines[index].components(separatedBy: "-->")
            guard parts.count == 2, let start = parseTime(parts[0]),
                  let end = parseTime(parts[1].trimmingCharacters(in: .whitespaces).split(separator: " ").first ?? "") else { continue }
            let body = lines[(index + 1)...]
                .map { unescaped(String($0.replacing(#/<[^>]+>|\{\\[^}]*\}/#, with: ""))).trimmingCharacters(in: .whitespaces) }
                .joined(separator: "\n").trimmingCharacters(in: .whitespacesAndNewlines)
            if !body.isEmpty, end > start { cues.append(SubtitleCue(start: start, end: end, text: body)) }
        }
        return cues.sorted { $0.start < $1.start }
    }

    /// « &amp; » en dernier : « &amp;lt; » donne « &lt; ».
    private static func unescaped(_ line: String) -> String {
        guard line.contains("&") else { return line }
        return [("&lt;", "<"), ("&gt;", ">"), ("&quot;", "\""), ("&#39;", "'"), ("&nbsp;", " "), ("&amp;", "&")]
            .reduce(line) { $0.replacingOccurrences(of: $1.0, with: $1.1) }
    }

    /// Texte affiché à `position` (cues simultanées réunies), ou `nil`.
    static func text(_ cues: [SubtitleCue], at position: Double) -> String? {
        var lo = 0, hi = cues.count - 1, last = -1
        while lo <= hi {
            let mid = (lo + hi) / 2
            if cues[mid].start <= position { last = mid; lo = mid + 1 } else { hi = mid - 1 }
        }
        guard last >= 0 else { return nil }
        var active: [String] = []
        var i = last
        while i >= 0, last - i < 8 {
            if position < cues[i].end { active.insert(cues[i].text, at: 0) }
            i -= 1
        }
        return active.isEmpty ? nil : active.joined(separator: "\n")
    }

    /// Texte d'un fichier : décompressé s'il est en gzip (OpenSubtitles), UTF-16
    /// d'après sa marque, UTF-8 s'il est valide, sinon Windows-1252 (vieux SRT).
    static func decode(_ bytes: Data) -> String {
        let data = gunzip(bytes) ?? bytes
        if data.starts(with: [0xFF, 0xFE]) { return String(data: data.dropFirst(2), encoding: .utf16LittleEndian) ?? "" }
        if data.starts(with: [0xFE, 0xFF]) {
            return String(data: data.dropFirst(2), encoding: .utf16BigEndian) ?? ""
        }
        if let text = String(data: data, encoding: .utf8) { return text }
        return String(data: data, encoding: .windowsCP1252) ?? ""
    }

    /// Contenu d'un fichier gzip, ou `nil` s'il n'en est pas un.
    static func gunzip(_ data: Data) -> Data? {
        let bytes = [UInt8](data)
        guard bytes.count > 18, bytes[0] == 0x1f, bytes[1] == 0x8b, bytes[2] == 8 else { return nil }
        let flags = bytes[3]
        var offset = 10
        if flags & 0x04 != 0 { // FEXTRA
            guard offset + 2 <= bytes.count else { return nil }
            offset += 2 + Int(bytes[offset]) + Int(bytes[offset + 1]) << 8
        }
        for flag in [UInt8(0x08), 0x10] where flags & flag != 0 { // FNAME, FCOMMENT
            while offset < bytes.count, bytes[offset] != 0 { offset += 1 }
            offset += 1
        }
        if flags & 0x02 != 0 { offset += 2 } // FHCRC
        guard offset < bytes.count - 8 else { return nil }
        // Taille d'origine (modulo 2^32) dans les 4 derniers octets.
        let tail = bytes.count - 4
        let size = Int(bytes[tail]) | Int(bytes[tail + 1]) << 8 | Int(bytes[tail + 2]) << 16 | Int(bytes[tail + 3]) << 24
        let capacity = max(size, 1) + 64
        let deflated = Array(bytes[offset..<(bytes.count - 8)])
        var out = [UInt8](repeating: 0, count: capacity)
        let written = compression_decode_buffer(&out, capacity, deflated, deflated.count, nil, COMPRESSION_ZLIB)
        return written > 0 ? Data(out.prefix(written)) : nil
    }
}
