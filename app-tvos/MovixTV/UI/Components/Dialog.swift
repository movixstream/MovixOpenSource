import SwiftUI

/// Réponse proposée par une question.
struct DialogAction {
    let label: LocalizedStringKey
    var action: () -> Void = {}
}

extension View {
    /// Question dans une boîte au centre de l'écran, la même que sur Android TV et LG. Le premier
    /// bouton a le focus : y mettre la réponse sans risque. Menu ferme sans rien
    /// faire, sauf si une réponse est obligatoire (`dismissible: false`). `stacked` : réponses longues, une par ligne.
    func dialog(_ title: LocalizedStringKey, message: LocalizedStringKey, isPresented: Binding<Bool>,
                dismissible: Bool = true, stacked: Bool = false, actions: [DialogAction]) -> some View {
        dialogCover(isPresented: isPresented, dismissible: dismissible) { choose in
            DialogQuestion(title: title, message: message, actions: actions, stacked: stacked, onChoose: choose)
        }
    }

    /// Boîte au centre, la page assombrie derrière. `box` reçoit de quoi fermer, avec l'action à faire ensuite.
    func dialogCover<Box: View>(isPresented: Binding<Bool>, dismissible: Bool = true,
                                @ViewBuilder box: @escaping (@escaping (@escaping () -> Void) -> Void) -> Box) -> some View {
        modifier(DialogCover(isPresented: isPresented, dismissible: dismissible, box: box))
    }

    /// L'aspect de la boîte, pour le contenu d'un `fullScreenCover`.
    func dialogBox() -> some View {
        padding(56)
            .frame(width: 1040, alignment: .leading)
            .background(RoundedRectangle(cornerRadius: 28).fill(Theme.surface))
            .frame(maxWidth: .infinity, maxHeight: .infinity)
            .ignoresSafeArea()
            .presentationBackground(Theme.background.opacity(0.8))
    }
}

private struct DialogCover<Box: View>: ViewModifier {
    @Binding var isPresented: Bool
    let dismissible: Bool
    let box: (@escaping (@escaping () -> Void) -> Void) -> Box
    @State private var chosen: (() -> Void)?

    func body(content: Content) -> some View {
        // L'action part une fois la boîte refermée : elle peut ouvrir un autre écran.
        content.fullScreenCover(isPresented: $isPresented, onDismiss: {
            let action = chosen
            chosen = nil
            action?()
        }) {
            box { action in
                chosen = action
                isPresented = false
            }
            .dialogBox()
            .followsReducedMotion()
            .onExitCommand { if dismissible { isPresented = false } }
        }
    }
}

private struct DialogQuestion: View {
    let title: LocalizedStringKey
    let message: LocalizedStringKey
    let actions: [DialogAction]
    let stacked: Bool
    let onChoose: (@escaping () -> Void) -> Void
    @FocusState private var focused: Int?

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            Text(title)
                .font(Theme.display(44))
                .foregroundStyle(Theme.text)
            Text(message)
                .font(Theme.body(27))
                .lineSpacing(8)
                .foregroundStyle(Theme.textSoft)
                .padding(.top, 32)
            (stacked ? AnyLayout(VStackLayout(alignment: .leading, spacing: Theme.Layout.buttonSpacing)) : AnyLayout(HStackLayout(spacing: Theme.Layout.buttonSpacing))) {
                ForEach(actions.indices, id: \.self) { index in
                    Button { onChoose(actions[index].action) } label: { Text(actions[index].label) }
                        .buttonStyle(PillButtonStyle())
                        .focused($focused, equals: index)
                }
            }
            .padding(.top, 36)
        }
        .defaultFocus($focused, 0)
    }
}
