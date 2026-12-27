import SwiftUI

/// Identité visuelle de la maquette (`app-tv/maquette/`), commune aux deux télés.
nonisolated enum Theme {
    static let background = Color(hex: 0x0A0A0A)
    static let text = Color(hex: 0xF4F4F0)
    static let textMuted = Color(hex: 0xA1A1A1)
    /// Couleur d'accent choisie dans les réglages (rouge Movix par défaut).
    @MainActor static var accent: Color { Appearance.shared.accent.color }
    /// Fond des cartes avant leur image, des pastilles et des boutons au repos.
    static let surface = Color(hex: 0x1C1C1C)
    static let chip = Color(hex: 0xF4F4F0, opacity: 0.12)

    /// Mise en page de la maquette, en points tvOS (maquette dessinée en 1920 × 1080).
    enum Layout {
        static let railWidth: CGFloat = 120
        /// Bord gauche du contenu (titres, première carte).
        static let contentLeading: CGFloat = 48
        static let rowSpacing: CGFloat = 28
        static let poster = CGSize(width: 184, height: 276)
        static let landscape = CGSize(width: 376, height: 204)
        static let still = CGSize(width: 392, height: 220)
        static let cornerRadius: CGFloat = 12
    }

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
