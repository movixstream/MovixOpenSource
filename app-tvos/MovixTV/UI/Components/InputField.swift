import SwiftUI
import UIKit

/// Champ de texte des trois télés : le cadre prend le focus et dit « OK pour
/// modifier », OK ouvre le clavier d'Apple. Le champ d'Apple, lui, ne sert que
/// pour la recherche.
struct InputField: View {
    let label: String
    @Binding var text: String
    var capitals: UITextAutocapitalizationType = .sentences
    /// Choisi à l'ouverture de l'écran.
    var first = false
    /// Clé ou code : écrit en points.
    var hidden = false
    /// Pour choisir le champ depuis l'écran ; `.focused` posé autour du clavier caché se perd.
    var focus: FocusState<Bool>.Binding?
    @FocusState private var ownFocus: Bool
    @State private var editing = false
    @Environment(\.rootFocus) private var rootFocus

    private var shown: String { hidden ? String(repeating: "•", count: text.count) : text }

    var body: some View {
        Button { editing = true } label: {
            Text(verbatim: text.isEmpty ? label : shown)
                .foregroundStyle(text.isEmpty ? Theme.textMuted : Theme.text)
                .lineLimit(1)
        }
        .buttonStyle(FieldStyle())
        .focused(focus ?? $ownFocus)
        // Sur le bouton même : posée autour du clavier caché, la demande de focus se perd dans le menu.
        .prefersRootFocus(first, in: rootFocus)
        .background { Keyboard(label: label, text: $text, capitals: capitals, hidden: hidden, editing: $editing).opacity(0.01).accessibilityHidden(true) }
        .accessibilityLabel(Text(verbatim: label))
        .accessibilityValue(Text(verbatim: shown))
    }

    private struct FieldStyle: ButtonStyle {
        func makeBody(configuration: Configuration) -> some View { Frame(label: configuration.label) }

        private struct Frame: View {
            let label: ButtonStyleConfiguration.Label
            @Environment(\.isFocused) private var focused

            var body: some View {
                HStack(spacing: 16) {
                    label.frame(maxWidth: .infinity, alignment: .leading)
                    if focused {
                        Text("OK pour modifier")
                            .font(Theme.body(25, weight: .medium))
                            .foregroundStyle(Theme.textMuted)
                            .fixedSize()
                    }
                }
                .font(Theme.body(30, weight: .semibold))
                .padding(.horizontal, 32)
                .frame(height: 92)
                .background(Theme.surface, in: RoundedRectangle(cornerRadius: 20))
                .overlay { RoundedRectangle(cornerRadius: 20).strokeBorder(focused ? Theme.text : Theme.line, lineWidth: 4) }
            }
        }
    }
}

/// Clavier d'Apple ouvert à la demande par un champ invisible, jamais choisi à la télécommande.
private struct Keyboard: UIViewRepresentable {
    let label: String
    @Binding var text: String
    let capitals: UITextAutocapitalizationType
    let hidden: Bool
    @Binding var editing: Bool

    func makeCoordinator() -> Coordinator { Coordinator(self) }

    func makeUIView(context: Context) -> UITextField {
        let field = Hidden()
        field.placeholder = label
        field.autocapitalizationType = capitals
        field.autocorrectionType = .no
        field.isSecureTextEntry = hidden
        field.addTarget(context.coordinator, action: #selector(Coordinator.changed), for: .editingChanged)
        field.addTarget(context.coordinator, action: #selector(Coordinator.ended), for: .editingDidEnd)
        return field
    }

    func updateUIView(_ field: UITextField, context: Context) {
        context.coordinator.parent = self
        if field.text != text { field.text = text }
        guard editing, !field.isFirstResponder else { return }
        // Pas pendant la mise à jour de la vue : ouvrir le clavier change le focus.
        Task { @MainActor in
            if !field.becomeFirstResponder() { editing = false }
        }
    }

    @MainActor
    final class Coordinator: NSObject {
        var parent: Keyboard
        init(_ parent: Keyboard) { self.parent = parent }
        @objc func changed(_ field: UITextField) { parent.text = field.text ?? "" }
        /// Retour ferme le clavier, et tvOS remet alors l'ancien texte dans le champ : celui qui a été tapé reste, lu par `changed`.
        @objc func ended(_ field: UITextField) { parent.editing = false }
    }

    private final class Hidden: UITextField {
        override var canBecomeFocused: Bool { false }
    }
}
