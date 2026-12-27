import SwiftUI

/// Un crochet du logo [M], perforations comprises, dessiné à l'extérieur du
/// cadre qu'il entoure. Mesures de `Focus.kt` (Android, base 960) × 2.
nonisolated struct BracketShape: Shape {
    enum Side { case left, right }
    var side: Side

    static let gap: CGFloat = 12
    static let thickness: CGFloat = 10

    func path(in rect: CGRect) -> Path {
        let t = Self.thickness
        let gap = Self.gap
        let top = rect.minY - gap
        let h = rect.height + gap * 2
        let arm = t + gap - 2
        let inward: CGFloat = side == .left ? 1 : -1
        let x0 = side == .left ? rect.minX - gap - t : rect.maxX + gap + t
        let xi = x0 + inward * t
        let xa = x0 + inward * arm

        var path = Path()
        path.move(to: CGPoint(x: x0, y: top))
        path.addLine(to: CGPoint(x: xa, y: top))
        path.addLine(to: CGPoint(x: xa, y: top + t))
        path.addLine(to: CGPoint(x: xi, y: top + t))
        path.addLine(to: CGPoint(x: xi, y: top + h - t))
        path.addLine(to: CGPoint(x: xa, y: top + h - t))
        path.addLine(to: CGPoint(x: xa, y: top + h))
        path.addLine(to: CGPoint(x: x0, y: top + h))
        path.closeSubpath()

        // Perforations de pellicule, découpées par la règle pair-impair.
        let holeW = t * 0.5
        let holeH = t * 0.56
        let step: CGFloat = 14
        let margin = t + 10
        let usable = h - margin * 2
        let count = max(1, Int(usable / step))
        let startY = top + margin + (usable - CGFloat(count - 1) * step) / 2
        let holeX = min(x0, xi) + (t - holeW) / 2
        for i in 0..<count {
            let cy = startY + CGFloat(i) * step
            path.addRoundedRect(in: CGRect(x: holeX, y: cy - holeH / 2, width: holeW, height: holeH),
                                cornerSize: CGSize(width: holeW * 0.22, height: holeW * 0.22))
        }
        return path
    }
}

extension View {
    /// Les crochets rouges autour de la vue quand `visible` : ils arrivent de
    /// l'extérieur, un peu étirés, puis se posent (ressort court).
    func focusBrackets(_ visible: Bool) -> some View {
        overlay {
            ZStack {
                BracketShape(side: .left)
                    .fill(Theme.accent, style: FillStyle(eoFill: true))
                    .offset(x: visible ? 0 : -12)
                BracketShape(side: .right)
                    .fill(Theme.accent, style: FillStyle(eoFill: true))
                    .offset(x: visible ? 0 : 12)
            }
            .scaleEffect(x: 1, y: visible ? 1 : 1.1)
            .opacity(visible ? 1 : 0)
            .animation(visible ? .spring(response: 0.25, dampingFraction: 0.5) : .easeOut(duration: 0.1), value: visible)
            .allowsHitTesting(false)
        }
    }
}

/// Focus et appui d'une carte, transmis au contenu : seule l'image porte les
/// crochets et le zoom, pas le titre dessous.
struct CardState: Equatable {
    var focused = false
    var pressed = false
}

private struct CardStateKey: EnvironmentKey {
    static let defaultValue = CardState()
}

extension EnvironmentValues {
    var cardState: CardState {
        get { self[CardStateKey.self] }
        set { self[CardStateKey.self] = newValue }
    }
}

/// Style des cartes : aucun effet système, le contenu lit `cardState`.
struct CardButtonStyle: ButtonStyle {
    func makeBody(configuration: Configuration) -> some View {
        CardStyleBody(configuration: configuration)
    }

    private struct CardStyleBody: View {
        let configuration: ButtonStyleConfiguration
        @Environment(\.isFocused) private var focused

        var body: some View {
            configuration.label
                .environment(\.cardState, CardState(focused: focused, pressed: configuration.isPressed))
        }
    }
}

extension View {
    /// Zoom et crochets de la carte qui a le focus ; enfoncement à l'appui.
    func cardFocusEffect(_ state: CardState, scale: CGFloat = 1.06) -> some View {
        self
            .focusBrackets(state.focused)
            .scaleEffect(state.pressed ? 0.95 : (state.focused ? scale : 1))
            .animation(.spring(response: 0.25, dampingFraction: 0.7), value: state)
    }
}

/// Bouton « pastille » de la maquette : blanc et texte noir au focus, gris au
/// repos. Dans une liste de choix (`selected` donné), seul le choix en cours
/// garde le fond gris.
struct PillButtonStyle: ButtonStyle {
    var selected: Bool?

    func makeBody(configuration: Configuration) -> some View {
        PillBody(configuration: configuration, selected: selected)
    }

    private struct PillBody: View {
        let configuration: ButtonStyleConfiguration
        let selected: Bool?
        @Environment(\.isFocused) private var focused

        var body: some View {
            configuration.label
                .font(Theme.body(28, weight: .semibold))
                .foregroundStyle(focused ? Color.black : (selected == false ? Theme.textMuted : Theme.text))
                .padding(.horizontal, 36)
                .frame(minHeight: 72)
                .background(
                    Capsule().fill(focused ? Theme.text : (selected == false ? .clear : Theme.chip))
                )
                .accessibilityAddTraits(selected == true ? .isSelected : [])
                .scaleEffect(configuration.isPressed ? 0.95 : (focused ? 1.04 : 1))
                .animation(.spring(response: 0.25, dampingFraction: 0.7), value: focused)
                .animation(.spring(response: 0.2, dampingFraction: 0.6), value: configuration.isPressed)
        }
    }
}
