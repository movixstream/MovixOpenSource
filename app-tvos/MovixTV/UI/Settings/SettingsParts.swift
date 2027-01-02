import SwiftUI

/// Onglet de la colonne de gauche : repère rouge devant la section ouverte.
/// Mesures de `.tab` (LG), les mêmes que sur Android TV.
struct SettingsTabStyle: ButtonStyle {
    let selected: Bool

    func makeBody(configuration: Configuration) -> some View {
        TabBody(configuration: configuration, selected: selected)
    }

    private struct TabBody: View {
        let configuration: ButtonStyleConfiguration
        let selected: Bool
        @Environment(\.isFocused) private var focused

        var body: some View {
            configuration.label
                .font(Theme.body(27, weight: .semibold))
                .foregroundStyle(focused ? Theme.background : (selected ? Theme.text : Theme.textMuted))
                .padding(.horizontal, 28)
                .frame(minHeight: 70)
                .background(RoundedRectangle(cornerRadius: 20).fill(focused ? Theme.text : (selected ? Theme.chip : .clear)))
                .overlay(alignment: .leading) {
                    if selected {
                        RoundedRectangle(cornerRadius: 3)
                            .fill(Theme.accent)
                            .frame(width: 6, height: 32)
                            .offset(x: -20)
                    }
                }
                .accessibilityAddTraits(selected ? .isSelected : [])
                .animation(.easeOut(duration: 0.15), value: focused)
        }
    }
}

enum SettingsLayout {
    /// Largeur des lignes et des cartes, comme sur Android TV et LG.
    static let width: CGFloat = 1000
    /// Bord gauche du contenu, depuis le bord de l'écran.
    static let contentX: CGFloat = 600
}

/// Titre d'une partie de la page, avec son explication.
struct SettingsHeading: View {
    let title: LocalizedStringKey
    var detail: LocalizedStringKey?

    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            Text(title).font(Theme.display(34)).foregroundStyle(Theme.text)
            if let detail { Text(detail).font(Theme.body(27)).foregroundStyle(Theme.textMuted) }
        }
        .frame(maxWidth: SettingsLayout.width, alignment: .leading)
    }
}

/// Réglage oui / non : toute la ligne est le bouton, l'interrupteur montre l'état.
struct SettingsToggle: View {
    let title: Text
    var detail: LocalizedStringKey?
    var icon: String?
    let isOn: Bool
    var width: CGFloat = SettingsLayout.width
    let action: () -> Void

    var body: some View {
        Button(action: action) {
            HStack(spacing: 24) {
                if let icon {
                    Image(systemName: icon).font(.system(size: 28, weight: .semibold)).frame(width: 40)
                }
                VStack(alignment: .leading, spacing: 0) {
                    title.font(Theme.body(27, weight: .semibold))
                    if let detail {
                        Text(detail).font(Theme.body(25, weight: .medium)).modifier(SecondaryText())
                    }
                }
            }
        }
        .buttonStyle(ToggleStyle(isOn: isOn, width: width))
        .accessibilityValue(isOn ? Text("Oui") : Text("Non"))
    }

    private struct SecondaryText: ViewModifier {
        @Environment(\.isFocused) private var focused

        func body(content: Content) -> some View {
            content.foregroundStyle(focused ? Theme.background.opacity(0.7) : Theme.textMuted)
        }
    }

    private struct ToggleStyle: ButtonStyle {
        let isOn: Bool
        let width: CGFloat

        func makeBody(configuration: Configuration) -> some View {
            ToggleBody(configuration: configuration, isOn: isOn, width: width)
        }
    }

    private struct ToggleBody: View {
        let configuration: ButtonStyleConfiguration
        let isOn: Bool
        let width: CGFloat
        @Environment(\.isFocused) private var focused

        private var track: Color {
            if isOn { return Theme.accent }
            return focused ? Theme.railIdle : Theme.line
        }

        var body: some View {
            HStack(spacing: 24) {
                configuration.label
                    .foregroundStyle(focused ? Theme.background : Theme.text)
                Spacer(minLength: 0)
                Capsule()
                    .fill(track)
                    .frame(width: 80, height: 46)
                    .overlay(alignment: isOn ? .trailing : .leading) {
                        Circle().fill(.white).frame(width: 34, height: 34).padding(6)
                    }
            }
            .padding(.horizontal, 28)
            .padding(.vertical, 20)
            .frame(width: width)
            .frame(minHeight: 86)
            .background(RoundedRectangle(cornerRadius: 24).fill(focused ? Theme.text : Theme.surface))
            .scaleEffect(configuration.isPressed ? 0.97 : 1)
            .animation(.easeOut(duration: 0.15), value: focused)
            .animation(.easeOut(duration: 0.15), value: isOn)
        }
    }
}

/// Carte d'un réglage à choix : titre, explication, puis ses pastilles.
struct SettingsBlock<Content: View>: View {
    let title: LocalizedStringKey
    let detail: LocalizedStringKey
    @ViewBuilder let content: Content

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            Text(title)
                .font(Theme.body(27, weight: .semibold))
                .foregroundStyle(Theme.text)
            Text(detail)
                .font(Theme.body(25, weight: .medium))
                .foregroundStyle(Theme.textMuted)
            content
        }
        .padding(.horizontal, 28)
        .padding(.vertical, 16)
        .frame(width: SettingsLayout.width, alignment: .leading)
        .background(RoundedRectangle(cornerRadius: 24).fill(Theme.surface))
    }
}

/// Pastilles à la suite, sur plusieurs lignes si la largeur manque : aucune n'est coupée.
nonisolated struct WrapLayout: Layout {
    var spacing: CGFloat = 8

    func sizeThatFits(proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) -> CGSize {
        place(subviews, width: proposal.width ?? .infinity).size
    }

    func placeSubviews(in bounds: CGRect, proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) {
        for (view, point) in zip(subviews, place(subviews, width: bounds.width).points) {
            view.place(at: CGPoint(x: bounds.minX + point.x, y: bounds.minY + point.y), proposal: .unspecified)
        }
    }

    private func place(_ subviews: Subviews, width: CGFloat) -> (points: [CGPoint], size: CGSize) {
        var points: [CGPoint] = [], x: CGFloat = 0, y: CGFloat = 0, line: CGFloat = 0, widest: CGFloat = 0
        for size in subviews.map({ $0.sizeThatFits(.unspecified) }) {
            if x > 0, x + size.width > width {
                x = 0
                y += line + spacing
                line = 0
            }
            points.append(CGPoint(x: x, y: y))
            x += size.width + spacing
            widest = max(widest, x - spacing)
            line = max(line, size.height)
        }
        return (points, CGSize(width: widest, height: y + line))
    }
}

/// Ligne de pastilles, son nom à gauche.
struct SettingsChoiceRow<Content: View>: View {
    var label: LocalizedStringKey?
    @ViewBuilder let content: Content

    var body: some View {
        HStack(spacing: 24) {
            if let label {
                Text(label)
                    .font(Theme.body(25, weight: .medium))
                    .foregroundStyle(Theme.textMuted)
                    .frame(width: 180, alignment: .leading)
            }
            WrapLayout { content }
                .padding(.vertical, 8)
                .frame(maxWidth: .infinity, alignment: .leading)
        }
        .frame(maxWidth: SettingsLayout.width)
        .focusSection()
    }
}

/// Pastille d'une ligne de choix.
struct SettingsChoice: View {
    let label: Text
    let selected: Bool
    let action: () -> Void

    var body: some View {
        Button(action: action) { label }
            .buttonStyle(PillButtonStyle(selected: selected, compact: true))
    }
}

/// Bouton carré à flèche, pour changer la place d'une rangée. Au bout de la liste
/// il ne fait rien mais garde le focus : désactivé, il l'enverrait ailleurs.
struct SettingsArrow: View {
    let icon: String
    let label: LocalizedStringKey
    let enabled: Bool
    let action: () -> Void

    var body: some View {
        Button { if enabled { action() } } label: {
            Image(systemName: icon).accessibilityLabel(Text(label))
        }
        .buttonStyle(ArrowStyle(enabled: enabled))
    }

    private struct ArrowStyle: ButtonStyle {
        let enabled: Bool

        func makeBody(configuration: Configuration) -> some View {
            ArrowBody(configuration: configuration, enabled: enabled)
        }
    }

    private struct ArrowBody: View {
        let configuration: ButtonStyleConfiguration
        let enabled: Bool
        @Environment(\.isFocused) private var focused

        var body: some View {
            configuration.label
                .font(.system(size: 26, weight: .semibold))
                .foregroundStyle(focused ? Theme.background : (enabled ? Theme.text : Theme.railIdle))
                .frame(width: 72, height: 72)
                .background(RoundedRectangle(cornerRadius: 20).fill(focused ? Theme.text : Theme.surface))
                .scaleEffect(configuration.isPressed ? 0.93 : 1)
                .animation(.easeOut(duration: 0.15), value: focused)
        }
    }
}

/// Pastille ronde de couleur : anneau blanc au focus, coche si elle est choisie.
struct SwatchButtonStyle: ButtonStyle {
    let color: Color
    /// Couleur de la coche, lisible sur `color`.
    let ink: Color
    let selected: Bool

    func makeBody(configuration: Configuration) -> some View {
        SwatchBody(configuration: configuration, color: color, ink: ink, selected: selected)
    }

    private struct SwatchBody: View {
        let configuration: ButtonStyleConfiguration
        let color: Color
        let ink: Color
        let selected: Bool
        @Environment(\.isFocused) private var focused

        var body: some View {
            Circle()
                .fill(color)
                .overlay {
                    if selected {
                        Image(systemName: "checkmark").font(.system(size: 32, weight: .semibold)).foregroundStyle(ink)
                    }
                }
                .padding(12)
                .overlay { Circle().strokeBorder(focused ? Theme.text : .clear, lineWidth: 6) }
                .frame(width: 104, height: 104)
                .scaleEffect(configuration.isPressed ? 0.93 : (focused ? 1.12 : 1))
                .animation(.easeOut(duration: 0.15), value: focused)
                .accessibilityAddTraits(selected ? .isSelected : [])
        }
    }
}
