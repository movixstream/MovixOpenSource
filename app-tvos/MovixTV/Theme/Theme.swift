import SwiftUI

/// Identité visuelle de la maquette (`app-tv/maquette/`), commune aux deux télés.
nonisolated enum Theme {
    static let background = Color(hex: 0x0A0A0A)
    static let text = Color(hex: 0xF4F4F0)
    static let textMuted = Color(hex: 0xF4F4F0, opacity: 0.6)
    static let accent = Color(hex: 0xDC2626)

    /// Noms PostScript des polices embarquées (voir `scripts/build-fonts.py`).
    enum FontName {
        static let displayBold = "BricolageGrotesque-Bold"
        static let displayExtraBold = "BricolageGrotesque-ExtraBold"
        static let bodyRegular = "InstrumentSans-Regular"
        static let bodyMedium = "InstrumentSans-Medium"
        static let bodySemiBold = "InstrumentSans-SemiBold"
        static let bodyBold = "InstrumentSans-Bold"

        static let all = [displayBold, displayExtraBold, bodyRegular, bodyMedium, bodySemiBold, bodyBold]
    }

    /// Titres : Bricolage Grotesque.
    static func display(_ size: CGFloat, extraBold: Bool = false) -> Font {
        .custom(extraBold ? FontName.displayExtraBold : FontName.displayBold, size: size)
    }

    /// Texte courant : Instrument Sans.
    static func body(_ size: CGFloat, weight: Font.Weight = .regular) -> Font {
        let name = switch weight {
        case .medium: FontName.bodyMedium
        case .semibold: FontName.bodySemiBold
        case .bold, .heavy, .black: FontName.bodyBold
        default: FontName.bodyRegular
        }
        return .custom(name, size: size)
    }
}

nonisolated extension Color {
    /// Couleur à partir d'une valeur 0xRRGGBB.
    init(hex: UInt32, opacity: Double = 1) {
        self.init(
            .sRGB,
            red: Double((hex >> 16) & 0xFF) / 255,
            green: Double((hex >> 8) & 0xFF) / 255,
            blue: Double(hex & 0xFF) / 255,
            opacity: opacity
        )
    }
}
