import Foundation

/// Style des sous-titres dessinés par l'appli, le même pour toutes les vidéos.
/// Même JSON que l'appli Android TV (clé `movix_tv_subtitle_style`) :
/// [size] en % de la taille de base (75–200), [color] parmi `white`, `yellow`,
/// `cyan`, `green`, ou « #rrggbb » choisie sur le site, [background] : opacité du fond en % (0 = sans fond),
/// [position] : `bottom` ou `raised`, [outline] : contour noir des lettres,
/// [font] : un id de `fonts`.
nonisolated struct SubtitleStyle: Codable, Equatable, Hashable, Sendable {
    var size = 100
    var color = "white"
    var background = 45
    var position = "bottom"
    var outline = false
    var font = "standard"

    static let key = "movix_tv_subtitle_style"

    static let sizes = [75, 100, 125, 150, 200]
    static let colors = ["white", "yellow", "cyan", "green"]
    static let backgrounds = [0, 25, 45, 75]
    static let positions = ["bottom", "raised"]
    /// Polices proposées, dans l'ordre des listes.
    static let fonts = ["standard", "atkinson", "lexend", "opendyslexic", "system", "serif", "monospace"]

    /// Couleur du texte en 0xRRGGBB (blanc pour une valeur inconnue).
    var colorHex: UInt32 {
        switch color {
        case "yellow": 0xFFE066
        case "cyan": 0x7DE3F4
        case "green": 0x8BE28B
        default: Self.hexValue(color) ?? 0xFFFFFF
        }
    }

    /// Valeur de « #rrggbb » ; `nil` pour toute autre écriture.
    static func hexValue(_ color: String) -> UInt32? {
        color.wholeMatch(of: /#[0-9a-fA-F]{6}/) == nil ? nil : UInt32(color.dropFirst(), radix: 16)
    }

    /// Couleur écrite comme sur le site.
    static func hex(_ color: String) -> String {
        var style = SubtitleStyle()
        style.color = color
        return String(format: "#%06x", style.colorHex)
    }

    /// Taille bornée comme sur Android, en facteur (1 = 100 %).
    var scale: Double { Double(min(max(size, 50), 250)) / 100 }

    /// Opacité du fond, de 0 à 1.
    var backgroundOpacity: Double { Double(min(max(background, 0), 100)) / 100 }

    var raised: Bool { position == "raised" }

    init() {}

    // Décodage tolérant : un champ absent ou d'un autre type garde sa valeur par défaut.
    init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        let d = SubtitleStyle()
        size = (try? c.decodeIfPresent(Int.self, forKey: .size)) ?? d.size
        color = (try? c.decodeIfPresent(String.self, forKey: .color)) ?? d.color
        background = (try? c.decodeIfPresent(Int.self, forKey: .background)) ?? d.background
        position = (try? c.decodeIfPresent(String.self, forKey: .position)) ?? d.position
        outline = (try? c.decodeIfPresent(Bool.self, forKey: .outline)) ?? d.outline
        font = (try? c.decodeIfPresent(String.self, forKey: .font)) ?? d.font
    }

    /// Style lu dans le JSON enregistré ; le style par défaut s'il est absent ou illisible.
    static func decode(_ json: String?) -> SubtitleStyle {
        guard let data = json?.data(using: .utf8),
              let style = try? JSONDecoder().decode(SubtitleStyle.self, from: data) else { return SubtitleStyle() }
        return style
    }

    /// JSON à enregistrer ; `nil` pour le style par défaut (la clé est alors retirée).
    static func encode(_ style: SubtitleStyle) -> String? {
        guard style != SubtitleStyle() else { return nil }
        let encoder = JSONEncoder()
        encoder.outputFormatting = .sortedKeys
        guard let data = try? encoder.encode(style) else { return nil }
        return String(data: data, encoding: .utf8)
    }

    static func load(_ defaults: UserDefaults = .standard) -> SubtitleStyle {
        decode(defaults.string(forKey: key))
    }

    static func save(_ style: SubtitleStyle, _ defaults: UserDefaults = .standard) {
        if let json = encode(style) {
            defaults.set(json, forKey: key)
        } else {
            defaults.removeObject(forKey: key)
        }
    }

    /// Nom PostScript des polices embarquées (voir `scripts/build-fonts.py`),
    /// `nil` pour les polices du système ou la police de l'appli.
    static func embeddedFontName(_ id: String) -> String? {
        switch id {
        case "atkinson": "AtkinsonHyperlegible-Bold"
        case "lexend": "Lexend-SemiBold"
        case "opendyslexic": "OpenDyslexic-Bold"
        default: nil
        }
    }

    static let embeddedFontNames = ["AtkinsonHyperlegible-Bold", "Lexend-SemiBold", "OpenDyslexic-Bold"]
}
