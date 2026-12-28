import SwiftUI

/// Movix a changé d'adresse pour un domaine que l'appli ne connaît pas : le
/// compte et la clé VIP n'y partent que si l'utilisateur l'accepte.
private struct NewAddressPrompt: ViewModifier {
    let active: Bool

    @Environment(AppModel.self) private var model

    func body(content: Content) -> some View {
        content.alert("Nouvelle adresse de Movix ?", isPresented: shown, presenting: model.proposedDomain) { domain in
            Button("Plus tard", role: .cancel) { model.refuseDomain() }
            Button("Utiliser \(domain)") { Task { await model.acceptDomain(domain) } }
        } message: { domain in
            Text("Une liste publique annonce \(domain), que l'appli ne connaît pas. Accepte seulement si c'est bien l'adresse du site que tu utilises : ton compte et ta clé VIP y seront envoyés.")
        }
    }

    private var shown: Binding<Bool> {
        // La fermeture passe par les boutons ou par Menu (« Plus tard »).
        Binding(get: { active && model.proposedDomain != nil }, set: { _ in })
    }
}

extension View {
    /// À poser sur chaque écran plein : une alerte ne passe pas par-dessus un autre écran.
    func newAddressPrompt(active: Bool = true) -> some View {
        modifier(NewAddressPrompt(active: active))
    }
}
