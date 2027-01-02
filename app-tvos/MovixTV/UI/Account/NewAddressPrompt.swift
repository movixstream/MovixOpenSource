import SwiftUI

/// Movix a changé d'adresse pour un domaine que l'appli ne connaît pas : le
/// compte et la clé VIP n'y partent que si l'utilisateur l'accepte.
private struct NewAddressPrompt: ViewModifier {
    let active: Bool

    @Environment(AppModel.self) private var model
    @State private var parentalRequest: ParentalRequest?
    /// Adresse proposée, gardée pendant que la question se referme.
    @State private var domain = ""
    @State private var asking = false

    func body(content: Content) -> some View {
        content
            .onChange(of: active ? model.proposedDomain : nil, initial: true) { _, proposed in
                if let proposed { domain = proposed }
                asking = proposed != nil
            }
            // Menu ferme la question et vaut « Plus tard », comme Retour sur Android TV et LG.
            .onChange(of: asking) { if !asking, active, model.proposedDomain != nil { model.refuseDomain() } }
            // « Plus tard » en premier, donc avec le focus : un appui distrait n'envoie rien.
            .dialog("Nouvelle adresse de Movix ?",
                    message: "Une liste publique annonce \(domain), que l'appli ne connaît pas. Accepte seulement si c'est bien l'adresse du site que tu utilises : ton compte et ta clé VIP y seront envoyés.",
                    isPresented: $asking,
                    actions: [
                        DialogAction(label: "Plus tard") { model.refuseDomain() },
                        DialogAction(label: "Utiliser \(domain)") { accept(domain) },
                    ])
            .parentalGate($parentalRequest)
    }

    private func accept(_ domain: String) {
        // Réponse donnée, même si le code n'est pas donné ensuite.
        model.refuseDomain()
        let trust = { _ = Task { await model.acceptDomain(domain) } }
        if model.accounts.parental.locks(limit: model.accounts.ageLimit) {
            // L'ancienne adresse ne répond peut-être plus : le code ne peut pas toujours être vérifié.
            parentalRequest = ParentalRequest(kind: .verify, trustingCopy: true) { _ in trust() }
        } else {
            trust()
        }
    }
}

extension View {
    /// À poser sur chaque écran plein : une question ne passe pas par-dessus un autre écran.
    func newAddressPrompt(active: Bool = true) -> some View {
        modifier(NewAddressPrompt(active: active))
    }
}
