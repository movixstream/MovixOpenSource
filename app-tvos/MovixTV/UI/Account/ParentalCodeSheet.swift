import SwiftUI

/// Demande du code parental : `verify` avant une action protégée, `create`
/// pour en choisir un (`current` : celui qu'il remplace). `action` part une fois
/// la feuille refermée, avec le code donné : le serveur le redemande.
struct ParentalRequest: Identifiable {
    enum Kind { case verify, create }

    let id = UUID()
    let kind: Kind
    var current: String?
    /// Serveur muet : le dernier code donné sur la télé suffit.
    var trustingCopy = false
    /// Pour passer sur un profil moins limité : la feuille le dit.
    var lessLimited = false
    let action: (String) -> Void
}

/// Accord donné par le pavé : l'action part à sa fermeture.
struct ParentalApproval {
    private var action: (() -> Void)?

    /// `open` : la demande encore à l'écran. Une réponse pour une autre, ou pour aucune, ne compte pas.
    mutating func grant(_ request: ParentalRequest, code: String, open: ParentalRequest?) {
        guard open?.id == request.id else { return }
        action = { request.action(code) }
    }

    mutating func take() -> (() -> Void)? {
        defer { action = nil }
        return action
    }
}

extension View {
    func parentalGate(_ request: Binding<ParentalRequest?>) -> some View {
        modifier(ParentalGate(request: request))
    }
}

private struct ParentalGate: ViewModifier {
    @Binding var request: ParentalRequest?
    @State private var approval = ParentalApproval()

    func body(content: Content) -> some View {
        content.fullScreenCover(item: $request, onDismiss: {
            let action = approval.take()
            action?()
        }) { request in
            ParentalCodeSheet(request: request) { code in approval.grant(request, code: code, open: self.request) }
                .dialogBox()
                .followsReducedMotion()
                // La demande s'efface dès l'appui sur Retour, sans attendre la fin de l'animation.
                .onExitCommand { self.request = nil }
        }
    }
}

/// Pavé de chiffres : le code part tout seul au quatrième.
private struct ParentalCodeSheet: View {
    let request: ParentalRequest
    let onApproved: (String) -> Void

    @Environment(AppModel.self) private var model
    @Environment(\.dismiss) private var dismiss
    @State private var typed = ""
    @FocusState private var key: Int?
    /// Premier code saisi, à confirmer (`create`).
    @State private var first: String?
    @State private var problem: LocalizedStringKey?

    private var lock: ParentalLock { model.accounts.parental }

    var body: some View {
        VStack(spacing: 36) {
            title
                .font(Theme.display(44))
                .foregroundStyle(Theme.text)
                .padding(.bottom, 6)
            if request.kind == .verify {
                Text(request.lessLimited ? "Ce profil est moins limité. Demande le code à un parent." : "Entre le code parental pour continuer.")
                    .font(Theme.body(27))
                    .foregroundStyle(Theme.textSoft)
            }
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
                .font(Theme.body(27))
                .foregroundStyle(Theme.error)
            Grid(horizontalSpacing: 16, verticalSpacing: 16) {
                ForEach([1, 4, 7], id: \.self) { start in
                    GridRow {
                        ForEach(start..<start + 3, id: \.self, content: digit)
                    }
                }
                GridRow {
                    Color.clear.frame(width: 1, height: 1)
                    digit(0)
                    Button { if typed.count < ParentalRules.length { typed = String(typed.dropLast()) } } label: {
                        Image(systemName: "delete.left")
                    }
                    .buttonStyle(CodeKeyStyle())
                    .accessibilityLabel(Text("Effacer"))
                }
            }
            .focusSection()
            .defaultFocus($key, 1)
            if request.kind == .verify, lock.ofAccount {
                Text("Code oublié ? Choisis-en un nouveau sur le site Movix, dans « Gérer les profils ».")
                    .font(Theme.body(27))
                    .foregroundStyle(Theme.textSoft)
            }
        }
        .frame(maxWidth: .infinity)
    }

    @ViewBuilder
    private var title: some View {
        switch request.kind {
        case .verify: Text("Code parental")
        case .create: first == nil ? Text("Choisis un code à 4 chiffres") : Text("Confirme le code")
        }
    }

    private func digit(_ value: Int) -> some View {
        Button { type(value) } label: { Text(verbatim: "\(value)") }
            .buttonStyle(CodeKeyStyle())
            .focused($key, equals: value)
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
            // Points pleins jusqu'à la réponse : un second code ne part pas pendant la vérification.
            await submit(code)
            typed = ""
        }
    }

    private func submit(_ code: String) async {
        let outcome: ParentalLock.Outcome
        switch request.kind {
        case .verify:
            outcome = await lock.check(code, trustingCopy: request.trustingCopy)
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
            outcome = await lock.set(code, replacing: request.current)
        }
        switch outcome {
        case .ok:
            onApproved(code)
            dismiss()
            return
        default: problem = outcome.problem
        }
        first = nil
    }
}

extension ParentalLock.Outcome {
    /// Pourquoi le code n'a pas été pris ou retiré.
    var problem: LocalizedStringKey? {
        switch self {
        case .ok: nil
        case .wrong: "Ce n'est pas le bon code."
        case .wait: "Trop d'essais : attends une minute."
        case .offline: "Le serveur Movix ne répond pas. Rien n'a changé : réessaie dans un instant."
        }
    }
}

/// Touche du pavé, aux mesures d'Android TV et LG : rectangle sombre, blanc au focus.
private struct CodeKeyStyle: ButtonStyle {
    func makeBody(configuration: Configuration) -> some View {
        KeyBody(configuration: configuration)
    }

    private struct KeyBody: View {
        let configuration: ButtonStyleConfiguration
        @Environment(\.isFocused) private var focused

        var body: some View {
            configuration.label
                .font(Theme.body(34, weight: .semibold))
                .foregroundStyle(focused ? Theme.background : Theme.text)
                .frame(width: 148, height: 88)
                .background(RoundedRectangle(cornerRadius: 16).fill(focused ? Theme.text : Theme.chip))
                .scaleEffect(configuration.isPressed ? 0.93 : 1)
                .animation(.spring(response: 0.25, dampingFraction: 0.7), value: focused)
        }
    }
}
