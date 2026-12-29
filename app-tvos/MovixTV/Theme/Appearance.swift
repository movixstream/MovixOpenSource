import Observation
import SwiftUI

/// Couleurs d'accent proposées (crochets du focus, progression, repères du
/// rail). Mêmes identifiants et valeurs qu'`AccentColor` d'Android.
nonisolated enum AccentColor: String, CaseIterable, Sendable {
    case red, blue, green, purple, orange, pink, yellow

    var hex: UInt32 {
        switch self {
        case .red: 0xDC2626
        case .blue: 0x2563EB
        case .green: 0x16A34A
        case .purple: 0x9333EA
        case .orange: 0xEA580C
        case .pink: 0xDB2777
        case .yellow: 0xEAB308
        }
    }

    var color: Color { Color(hex: hex) }

    var label: LocalizedStringKey {
        switch self {
        case .red: "Rouge Movix"
        case .blue: "Bleu"
        case .green: "Vert"
        case .purple: "Violet"
        case .orange: "Orange"
        case .pink: "Rose"
        case .yellow: "Jaune"
        }
    }

    /// Identifiant inconnu ou absent : rouge Movix.
    static func of(_ id: String?) -> AccentColor {
        id.flatMap(AccentColor.init(rawValue:)) ?? .red
    }
}

/// Réglages d'apparence observés par toute l'interface : lire `Theme.accent`
/// dans un `body` suffit pour que la vue se redessine au changement.
@Observable
final class Appearance {
    static let shared = Appearance()
    nonisolated static let accentKey = "movix_tv_accent"

    private(set) var accent: AccentColor
    @ObservationIgnored private let defaults: UserDefaults

    init(defaults: UserDefaults = .standard) {
        self.defaults = defaults
        accent = AccentColor.of(defaults.string(forKey: Self.accentKey))
    }

    /// Le rouge par défaut efface la clé, comme sur Android.
    func setAccent(_ value: AccentColor) {
        if value == .red {
            defaults.removeObject(forKey: Self.accentKey)
        } else {
            defaults.set(value.rawValue, forKey: Self.accentKey)
        }
        accent = value
    }
}
