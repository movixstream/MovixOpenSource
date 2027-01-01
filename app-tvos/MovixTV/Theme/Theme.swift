import SwiftUI

/// Identité visuelle de la maquette (`app-tv/maquette/`), commune aux deux télés.
nonisolated enum Theme {
    static let background = Color(hex: 0x0A0A0A)
    static let text = Color(hex: 0xF4F4F0)
    static let textMuted = Color(hex: 0xA1A1A1)
    /// Texte d'un message ou d'une question.
    static let textSoft = Color(hex: 0xD2D2CE)
    /// Icônes du menu fermé, sauf la page en cours ; commandes sans effet.
    static let railIdle = Color(hex: 0x6B6B6B)
    /// Erreur écrite : la couleur choisie dans les réglages ne la change pas.
    static let error = Color(hex: 0xF87171)
    /// Couleur d'accent choisie dans les réglages (rouge Movix par défaut).
    @MainActor static var accent: Color { Appearance.shared.accent.color }
    /// Fond des cartes avant leur image, des pastilles et des boutons au repos.
    static let surface = Color(hex: 0x151515)
    static let chip = Color.white.opacity(0.12)
    /// Traits, bords des champs, interrupteur éteint.
    static let line = Color(hex: 0x2A2A2A)
    /// Étoile d'une chaîne favorite, comme sur le site ; la couleur choisie ne la change pas.
    static let star = Color(hex: 0xFACC15)

    /// Mise en page de la maquette, en points tvOS (maquette dessinée en 1920 × 1080).
    enum Layout {
        static let railWidth: CGFloat = 120
        /// Bord gauche du contenu (titres, première carte).
        static let contentLeading: CGFloat = 48
        /// Même bord sur une page sans rail.
        static let pageLeading = railWidth + contentLeading
        /// Bord droit du contenu, sur toutes les pages.
        static let pageTrailing: CGFloat = 96
        /// Écart entre deux boutons.
        static let buttonSpacing: CGFloat = 20
        /// Coin d'un message plein écran, le même sur toutes les télés (page de style, « Places »).
        static let message = CGPoint(x: 280, y: 300)
        static let rowSpacing: CGFloat = 36
        /// Sous un titre de page.
        static let titleGap: CGFloat = 28
        /// Entre des onglets et le contenu.
        static let tabsGap: CGFloat = 44
        /// Grilles d'affiches : entre deux colonnes, et entre deux lignes quand un nom est écrit dessous.
        static let gridSpacing: CGFloat = 44
        /// Entre deux lignes d'affiches seules.
        static let gridLineSpacing: CGFloat = 56
        /// Sous un titre de rangée : 36 px avec les 20 laissés au zoom de la carte choisie.
        static let rowTitleSpacing: CGFloat = 16
        /// Entre deux rangées : 44 px du bas des images au titre suivant, avec les 20 laissés au zoom de la carte choisie.
        static let rowGap: CGFloat = 24
        /// Écart entre deux pastilles d'un choix.
        static let choiceSpacing: CGFloat = 12
        static let poster = CGSize(width: 184, height: 276)
        /// Grilles d'affiches : sept par ligne, comme sur les autres télés.
        static var posterColumns: [GridItem] {
            Array(repeating: GridItem(.fixed(poster.width), spacing: gridSpacing, alignment: .top), count: 7)
        }
        static let landscape = CGSize(width: 356, height: 200)
        static let still = CGSize(width: 392, height: 220)
        static let clip = CGSize(width: 440, height: 248)
        static let cornerRadius: CGFloat = 14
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
