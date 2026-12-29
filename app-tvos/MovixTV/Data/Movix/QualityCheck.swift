import Foundation

/// Une variante d'un flux : hauteur équivalente (voir `HlsMaster.equivalentHeight`)
/// et codecs (chaînes RFC 6381 ou codes MP4, voir `Codecs`).
nonisolated struct Variant: Sendable, Equatable {
    var height: Int?
    var codecs: [String] = []
}

/// Lecture d'une playlist maîtresse HLS (`HlsMaster` de `StreamProbe.kt`).
nonisolated enum HlsMaster {
    /// Variantes vidéo (`#EXT-X-STREAM-INF`) ; les variantes I-frame sont
    /// ignorées. Vide si le texte n'est pas une playlist maîtresse.
    static func variants(_ text: String) -> [Variant] {
        guard text.drop(while: \.isWhitespace).hasPrefix("#EXTM3U") else { return [] }
        return text.split(whereSeparator: \.isNewline)
            .filter { $0.hasPrefix("#EXT-X-STREAM-INF:") }
            .map { line in
                let height = line.firstMatch(of: /RESOLUTION=(\d{1,5})x(\d{1,5})/).flatMap { m -> Int? in
                    guard let w = Int(m.1), let h = Int(m.2) else { return nil }
                    return equivalentHeight(width: w, height: h)
                }
                let codecs = line.firstMatch(of: /CODECS="([^"]*)"/).map { m in
                    m.1.split(separator: ",").map { $0.trimmingCharacters(in: .whitespaces) }.filter { !$0.isEmpty }
                } ?? []
                return Variant(height: height, codecs: codecs)
            }
    }

    /// Hauteur équivalente de la meilleure variante : un 1728×720 en format
    /// cinéma vaut un 972p, un 864×360 un 486p. `nil` sans résolution annoncée.
    static func bestHeight(_ text: String) -> Int? { variants(text).compactMap(\.height).max() }

    static func equivalentHeight(width: Int, height: Int) -> Int { max(height, width * 9 / 16) }
}

/// Codecs d'un flux : chaîne RFC 6381 d'une playlist HLS (`hvc1.1.6.L120.90`,
/// `mp4a.40.2`, `ec-3`) ou code à quatre lettres d'un MP4 → type MIME, et nom lisible.
nonisolated enum Codecs {
    /// Type MIME, ou `nil` pour un codec inconnu (alors supposé lisible).
    static func mimeOf(_ codec: String) -> String? {
        let c = codec.trimmingCharacters(in: .whitespaces).lowercased()
        if c.hasPrefix("avc1") || c.hasPrefix("avc3") { return "video/avc" }
        if c.hasPrefix("hvc1") || c.hasPrefix("hev1") { return "video/hevc" }
        if ["dvh1", "dvhe", "dva1", "dvav"].contains(where: c.hasPrefix) { return "video/dolby-vision" }
        if c.hasPrefix("av01") { return "video/av01" }
        if c.hasPrefix("vp09") || c == "vp9" { return "video/x-vnd.on2.vp9" }
        if c.hasPrefix("mp4v") { return "video/mp4v-es" }
        if c.hasPrefix("mp4a") { return "audio/mp4a-latm" }
        switch c {
        case "ac-3": return "audio/ac3"
        case "ec-3": return "audio/eac3"
        case "ec+3": return "audio/eac3-joc"
        case "ac-4": return "audio/ac4"
        case "opus": return "audio/opus"
        case "flac": return "audio/flac"
        case "dtsc": return "audio/vnd.dts"
        case "dtsh", "dtsl", "dtse": return "audio/vnd.dts.hd"
        case "mlpa": return "audio/true-hd"
        default: return nil
        }
    }

    static func isVideo(_ mime: String) -> Bool { mime.hasPrefix("video/") }

    /// Nom affiché quand un format n'est pas pris en charge.
    static func displayName(_ mime: String?, codecs: String? = nil) -> String {
        switch mime?.lowercased() {
        case "video/hevc": return "H.265 (HEVC)"
        case "video/dolby-vision": return "Dolby Vision"
        case "video/av01": return "AV1"
        case "video/x-vnd.on2.vp9": return "VP9"
        case "video/avc": return "H.264"
        case "video/mp4v-es": return "MPEG-4"
        case "audio/ac3": return "Dolby Digital (AC-3)"
        case "audio/eac3": return "Dolby Digital Plus (E-AC-3)"
        case "audio/eac3-joc": return "Dolby Atmos (E-AC-3 JOC)"
        case "audio/ac4": return "Dolby AC-4"
        case "audio/true-hd": return "Dolby TrueHD"
        case "audio/vnd.dts": return "DTS"
        case "audio/vnd.dts.hd": return "DTS-HD"
        case "audio/opus": return "Opus"
        case "audio/flac": return "FLAC"
        case "audio/mp4a-latm": return "AAC"
        default:
            if let codecs, !codecs.trimmingCharacters(in: .whitespaces).isEmpty { return codecs }
            if let mime, let slash = mime.firstIndex(of: "/") { return mime[mime.index(after: slash)...].uppercased() }
            return mime?.uppercased() ?? "?"
        }
    }
}

/// Classes de qualité standard, de la plus haute à la plus basse.
private nonisolated let qualityClasses = [4320, 2160, 1440, 1080, 720, 576, 480, 360, 240, 144]

/// Classe standard (1080, 720…) la plus proche d'une hauteur équivalente :
/// deux sources de même classe portent la même étiquette.
nonisolated func qualityClass(_ equivalentHeight: Int) -> Int {
    qualityClasses.min { abs($0 - equivalentHeight) < abs($1 - equivalentHeight) } ?? equivalentHeight
}

/// Étiquette de qualité (« 1080p ») d'après la largeur autant que la hauteur :
/// un film de 1920×872 est du 1080p, pas du « 872p ».
nonisolated func qualityLabel(width: Int, height: Int) -> String? {
    guard height > 0 || width > 0 else { return nil }
    return "\(qualityClass(max(height, width * 9 / 16)))p"
}

/// Ce que « Vérifier la qualité » a trouvé pour une source.
nonisolated enum QualityResult: Sendable, Equatable {
    /// Lecture de la playlist en cours.
    case checking
    /// Pas de réponse dans le délai, lien mort ou extraction ratée.
    case unavailable
    /// Le flux répond mais n'annonce pas sa résolution.
    case unknown
    /// Meilleure variante lisible ici, ou codecs que la télé ne sait pas décoder.
    case measured(SourceSelector.Rating)
}

/// Règles de « Vérifier la qualité » (fonctions pures).
nonisolated enum QualityCheck {
    /// Classe de qualité la plus haute parmi les sources mesurées que la télé
    /// sait lire, `nil` si aucune.
    static func bestHeight(_ results: [String: QualityResult]) -> Int? {
        results.values.compactMap(readableClass).max()
    }

    /// Sources de la meilleure classe : toutes celles qui partagent
    /// l'étiquette la plus haute. Une source illisible ici n'est jamais la meilleure.
    static func best(_ results: [String: QualityResult]) -> Set<String> {
        guard let top = bestHeight(results) else { return [] }
        return Set(results.filter { readableClass($0.value) == top }.keys)
    }

    private static func readableClass(_ r: QualityResult) -> Int? {
        guard case .measured(let rating) = r, rating.playableHere, let height = rating.height else { return nil }
        return qualityClass(height)
    }
}
