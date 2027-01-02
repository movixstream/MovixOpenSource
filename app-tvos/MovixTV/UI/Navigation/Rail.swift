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
                .frame(width: 56, height: 56)
                .padding(.leading, 32)
                .padding(.top, 56)
                .accessibilityHidden(true)

            Spacer(minLength: 40)

            VStack(alignment: .leading, spacing: 12) {
                // Entrées cachées dans les réglages : Réglages reste toujours.
                ForEach(Section.hideable.filter(isShown), id: \.self) { entry in
                    item(entry)
                }
            }

            Spacer(minLength: 40)

            item(.settings)
                .padding(.bottom, 56)
        }
        .frame(width: expanded ? 380 : Theme.Layout.railWidth, alignment: .leading)
        .frame(maxHeight: .infinity)
        .background(alignment: .leading) {
            LinearGradient(
                colors: [Theme.background, Theme.background.opacity(0.92), Theme.background.opacity(0)],
                startPoint: .leading, endPoint: .trailing
            )
            .frame(width: 620)
            .opacity(expanded ? 1 : 0)
            .allowsHitTesting(false)
        }
        .animation(.easeOut(duration: 0.2), value: expanded)
        .focusSection()
    }

    /// La TV en direct n'a pas de restriction d'âge : absente pour un profil limité.
    private func isShown(_ entry: Section) -> Bool {
        !model.railHidden.contains(entry) && (entry != .live || model.accounts.ageLimit == 0)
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
                    .font(Theme.body(28, weight: .semibold))
                    .lineLimit(1)
                    .fixedSize()
            }
        }
        .foregroundStyle(state.focused ? Color.black : (current ? Theme.text : Theme.textMuted))
        .padding(.leading, 22)
        .padding(.trailing, expanded ? 32 : 22)
        .frame(height: 72)
        .background(Capsule().fill(state.focused ? Theme.text : .clear))
        .padding(.leading, 16)
        .overlay(alignment: .leading) {
            Rectangle()
                .fill(Theme.accent)
                .frame(width: 5, height: 40)
                .opacity(current ? 1 : 0)
        }
        .scaleEffect(state.pressed ? 0.95 : 1)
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
