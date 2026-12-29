import SwiftUI

/// Demande du code parental : `verify` avant une action protégée, `create`
/// pour en choisir un. `action` part une fois la feuille refermée.
struct ParentalRequest: Identifiable {
    enum Kind { case verify, create }

    let id = UUID()
    let kind: Kind
    let action: () -> Void
}

extension View {
    func parentalGate(_ request: Binding<ParentalRequest?>) -> some View {
        modifier(ParentalGate(request: request))
    }
}

private struct ParentalGate: ViewModifier {
    @Binding var request: ParentalRequest?
    @State private var approved: (() -> Void)?

    func body(content: Content) -> some View {
        content.sheet(item: $request, onDismiss: {
            let action = approved
            approved = nil
            action?()
        }) { request in
            ParentalCodeSheet(kind: request.kind) { approved = request.action }
        }
    }
}

/// Pavé de chiffres : le code part tout seul au quatrième.
private struct ParentalCodeSheet: View {
    let kind: ParentalRequest.Kind
    let onApproved: () -> Void

    @Environment(AppModel.self) private var model
    @Environment(\.dismiss) private var dismiss
    @State private var typed = ""
    /// Premier code saisi, à confirmer (`create`).
    @State private var first: String?
    @State private var problem: LocalizedStringKey?

    private var lock: ParentalLock { model.accounts.parental }

    var body: some View {
        VStack(spacing: 36) {
            title
                .font(Theme.display(56))
                .foregroundStyle(Theme.text)
            HStack(spacing: 28) {
                ForEach(0..<ParentalRules.length, id: \.self) { index in
                    Circle()
                        .fill(index < typed.count ? Theme.text : Theme.chip)
                        .frame(width: 32, height: 32)
                }
            }
            .accessibilityElement(children: .ignore)
            .accessibilityLabel(Text("\(typed.count) chiffres sur \(ParentalRules.length)"))
            // Place gardée : le pavé ne bouge pas quand un message arrive.
            (problem.map { Text($0) } ?? Text(verbatim: " "))
                .font(Theme.body(26))
                .foregroundStyle(Theme.accent)
            Grid(horizontalSpacing: 20, verticalSpacing: 20) {
                ForEach([1, 4, 7], id: \.self) { start in
                    GridRow {
                        ForEach(start..<start + 3, id: \.self, content: digit)
                    }
                }
                GridRow {
                    Color.clear.frame(width: 1, height: 1)
                    digit(0)
                    Button { typed = String(typed.dropLast()) } label: {
                        Image(systemName: "delete.left").frame(width: 60)
                    }
                    .buttonStyle(PillButtonStyle())
                    .accessibilityLabel(Text("Effacer"))
                }
            }
            .focusSection()
        }
        .padding(80)
    }

    @ViewBuilder
    private var title: some View {
        switch kind {
        case .verify: Text("Code parental")
        case .create: first == nil ? Text("Choisis un code à 4 chiffres") : Text("Confirme le code")
        }
    }

    private func digit(_ value: Int) -> some View {
        Button { type(value) } label: { Text(verbatim: "\(value)").frame(width: 60) }
            .buttonStyle(PillButtonStyle())
    }

    private func type(_ value: Int) {
        guard typed.count < ParentalRules.length else { return }
        problem = nil
        typed += "\(value)"
        guard typed.count == ParentalRules.length else { return }
        let code = typed
        Task { @MainActor in
            // Le dernier point se voit avant la réponse.
            try? await Task.sleep(for: .milliseconds(150))
            typed = ""
            submit(code)
        }
    }

    private func submit(_ code: String) {
        switch kind {
        case .verify:
            switch lock.check(code) {
            case .ok: approve()
            case .wrong: problem = "Ce n'est pas le bon code."
            case .wait: problem = "Trop d'essais : attends une minute."
            }
        case .create:
            guard let first else {
                first = code
                return
            }
            guard first == code else {
                self.first = nil
                problem = "Les deux codes sont différents. Recommence."
                return
            }
            lock.set(code)
            approve()
        }
    }

    private func approve() {
        onApproved()
        dismiss()
    }
}
