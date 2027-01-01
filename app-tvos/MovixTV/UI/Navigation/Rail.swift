import SwiftUI

/// Rail d'icônes à gauche. Il s'élargit et montre les libellés quand il a le
/// focus ; la section courante est marquée d'un trait de la couleur d'accent.
struct Rail: View {
    @Binding var section: Section
    var focus: FocusState<RootFocusTarget?>.Binding
    var onSelect: (Section) -> Void

    @Environment(AppModel.self) private var model

    private var expanded: Bool {
        if case .rail = focus.wrappedValue { true } else { false }
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            Image("MovixMark")
                .resizable()
                .scaledToFit()
                .frame(width: 68, height: 68)
                .padding(.leading, 26)
                .padding(.top, 52)
                .padding(.bottom, 64)
                .accessibilityHidden(true)

            VStack(alignment: .leading, spacing: 16) {
                // Entrées cachées dans les réglages : Réglages reste toujours.
                ForEach(Section.hideable.filter(isShown), id: \.self) { entry in
                    item(entry)
                }
            }

            Spacer(minLength: 16)

            item(.settings)
                .padding(.bottom, 48)
        }
        .frame(width: expanded ? 440 : Theme.Layout.railWidth, alignment: .leading)
        // Tout l'écran : selon la page, la hauteur proposée s'arrête aux marges du système et « Paramètres » remontait.
        .frame(height: 1080)
        .background(alignment: .leading) {
            ZStack(alignment: .leading) {
                // Fermé, un voile léger : les icônes restent lisibles sur une image claire.
                LinearGradient(colors: [Theme.background.opacity(0.92), Theme.background.opacity(0)], startPoint: .leading, endPoint: .trailing)
                    .frame(width: Theme.Layout.railWidth)
                    .opacity(expanded ? 0 : 1)
                LinearGradient(
                    colors: [Theme.background, Theme.background.opacity(0.92), Theme.background.opacity(0)],
                    startPoint: .leading, endPoint: .trailing
                )
                .frame(width: 620)
                .opacity(expanded ? 1 : 0)
            }
            .allowsHitTesting(false)
        }
        .animation(.easeOut(duration: 0.2), value: expanded)
        .focusSection()
    }

    /// La TV en direct et les salons n'ont pas de restriction d'âge : absents pour un profil limité.
    private func isShown(_ entry: Section) -> Bool {
        !model.railHidden.contains(entry) && (![.live, .party].contains(entry) || model.accounts.ageLimit == 0)
    }

    private func item(_ entry: Section) -> some View {
        Button {
            onSelect(entry)
        } label: {
            RailLabel(entry: entry, current: entry == section, expanded: expanded)
        }
        .buttonStyle(RailButtonStyle())
        .focused(focus, equals: .rail(entry))
    }
}

private struct RailLabel: View {
    let entry: Section
    let current: Bool
    let expanded: Bool
    @Environment(\.cardState) private var state

    var body: some View {
        HStack(spacing: 28) {
            Image(systemName: entry.icon)
                .font(.system(size: 30, weight: .regular))
                .frame(width: 44)
            if expanded {
                Text(entry.label)
                    .font(Theme.body(27, weight: .semibold))
                    .lineLimit(1)
                    .fixedSize()
            }
        }
        .foregroundStyle(state.focused ? Theme.background : (expanded || current ? Theme.text : Theme.railIdle))
        .padding(.leading, 12)
        .frame(width: expanded ? 360 : 68, height: 68, alignment: .leading)
        .background(RoundedRectangle(cornerRadius: 20).fill(state.focused ? Theme.text : .clear))
        .padding(.leading, 26)
        .overlay(alignment: .leading) {
            RoundedRectangle(cornerRadius: 3)
                .fill(Theme.accent)
                .frame(width: 6, height: 32)
                .opacity(current ? 1 : 0)
        }
        .scaleEffect(state.pressed ? 0.93 : 1)
        .animation(.easeOut(duration: 0.15), value: state)
        .accessibilityElement(children: .combine)
        .accessibilityLabel(Text(entry.label))
        .accessibilityAddTraits(current ? .isSelected : [])
    }
}

private struct RailButtonStyle: ButtonStyle {
    func makeBody(configuration: Configuration) -> some View {
        RailStyleBody(configuration: configuration)
    }

    private struct RailStyleBody: View {
        let configuration: ButtonStyleConfiguration
        @Environment(\.isFocused) private var focused

        var body: some View {
            configuration.label
                .environment(\.cardState, CardState(focused: focused, pressed: configuration.isPressed))
        }
    }
}
