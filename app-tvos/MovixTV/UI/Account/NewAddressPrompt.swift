import SwiftUI

/// Movix a changé d'adresse pour un domaine que l'appli ne connaît pas : le
/// compte et la clé VIP n'y partent que si l'utilisateur l'accepte.
private struct NewAddressPrompt: ViewModifier {
    let active: Bool

    @Environment(AppModel.self) private var model
    @State private var parentalRequest: ParentalRequest?

    func body(content: Content) -> some View {
        content.alert("Nouvelle adresse de Movix ?", isPresented: shown, presenting: model.proposedDomain) { domain in
            // En premier, donc avec le focus : un appui distrait n'envoie rien.
            // (Avec le rôle `cancel`, tvOS le mettrait en dernier.)
            Button("Plus tard") { model.refuseDomain() }
            Button("Utiliser \(domain)") { accept(domain) }
        } message: { domain in
            Text("Une liste publique annonce \(domain), que l'appli ne connaît pas. Accepte seulement si c'est bien l'adresse du site que tu utilises : ton compte et ta clé VIP y seront envoyés.")
        }
        .parentalGate($parentalRequest)
    }

    private func accept(_ domain: String) {
        // Réponse donnée : l'alerte se ferme, même si le code n'est pas donné ensuite.
        model.refuseDomain()
        let trust = { _ = Task { await model.acceptDomain(domain) } }
        if model.accounts.parental.locks(limit: model.accounts.ageLimit) {
            parentalRequest = ParentalRequest(kind: .verify, action: trust)
        } else {
            trust()
        }
    }

    private var shown: Binding<Bool> {
        // Seuls les boutons ferment l'alerte : sans rôle `cancel`, Menu ne fait rien.
        Binding(get: { active && model.proposedDomain != nil }, set: { _ in })
    }
}

extension View {
    /// À poser sur chaque écran plein : une alerte ne passe pas par-dessus un autre écran.
    func newAddressPrompt(active: Bool = true) -> some View {
        modifier(NewAddressPrompt(active: active))
    }
}
