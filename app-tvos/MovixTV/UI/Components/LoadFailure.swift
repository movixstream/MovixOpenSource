import SwiftUI

/// Page injoignable, sous son titre et ses boutons : le même petit message partout et sur toutes les télés.
/// Sans rien au-dessus, c'est `MessageView`.
struct LoadFailure: View {
    let title: LocalizedStringKey
    /// La page vient du serveur Movix, pas de TMDB.
    let movix: Bool
    let retry: () -> Void
    @Environment(\.rootFocus) private var rootFocus
    @Environment(\.openingTab) private var openingTab

    init(_ title: LocalizedStringKey, movix: Bool = false, retry: @escaping () -> Void) {
        self.title = title
        self.movix = movix
        self.retry = retry
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 24) {
            Text(title)
                .font(Theme.display(34))
                .foregroundStyle(Theme.text)
            Text(reason)
                .font(Theme.body(27))
                .foregroundStyle(Theme.textSoft)
            Button {
                // Le bouton va disparaître : la sélection retourne d'abord à l'onglet choisi.
                openingTab?.back()
                retry()
            } label: { Text("Réessayer") }
                .buttonStyle(PillButtonStyle())
                .retryFocus(openingTab?.retry, root: rootFocus)
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        // Bas, depuis n'importe quel bouton au-dessus, atteint « Réessayer ».
        .focusSection()
    }
}

extension LoadFailure {
    /// La vraie cause : la télé sans réseau, ou le serveur.
    private var reason: LocalizedStringKey {
        if !EncryptedDns.shared.online { return "Pas de connexion internet. Vérifie la connexion de la télé, puis réessaie." }
        return movix ? "Le serveur Movix ne répond pas. Réessaie dans un instant." : "Vérifie la connexion de la télé, puis réessaie."
    }
}

/// Attente : le rond, au centre de l'écran où que soit la page dans laquelle il est posé.
struct Waiting: View {
    /// Ce qui se charge, sous la roue.
    var text: LocalizedStringKey?

    var body: some View {
        GeometryReader { place in
            let frame = place.frame(in: .global)
            VStack(spacing: 24) {
                ProgressView()
                if let text { Text(text).font(Theme.body(27)).foregroundStyle(Theme.textSoft) }
            }
            .position(x: 960 - frame.minX, y: 540 - frame.minY)
        }
        .frame(maxWidth: .infinity, minHeight: 400)
    }
}

/// Sélection d'une page à onglets, pour le « Réessayer » de sa panne.
struct OpeningTab {
    let retry: FocusState<Bool>.Binding
    /// Rend la sélection à l'onglet choisi.
    let back: () -> Void
}

extension EnvironmentValues {
    @Entry var openingTab: OpeningTab?
}

private extension View {
    @ViewBuilder
    func retryFocus(_ retry: FocusState<Bool>.Binding?, root: FocusState<RootFocusTarget?>.Binding?) -> some View {
        if let retry { focused(retry) } else { prefersRootFocus(true, in: root) }
    }
}

extension View {
    /// Page à onglets : elle s'ouvre sur son onglet choisi (celui de la première ligne), même si les cartes arrivent
    /// ensuite. Si la première réponse est une panne et que personne n'a bougé, « Réessayer » prend la sélection.
    func opensOnTab<ID: Hashable>(_ tab: ID, _ focus: FocusState<ID?>.Binding, failed: Bool, loaded: Bool) -> some View {
        modifier(OpensOnTab(tab: tab, claims: true, failed: failed, loaded: loaded,
                            onTab: { focus.wrappedValue == tab }, focusTab: { focus.wrappedValue = tab }))
    }

    /// Même règle sur une page du menu, dont `claimRootFocus` fait déjà l'ouverture (onglets : `tabRootFocus`).
    func retriesOnTab(_ root: FocusState<RootFocusTarget?>.Binding?, failed: Bool, loaded: Bool) -> some View {
        modifier(OpensOnTab(tab: 0, claims: false, failed: failed, loaded: loaded,
                            onTab: { [nil, .content].contains(root?.wrappedValue) }, focusTab: { root?.wrappedValue = .content }))
    }

    /// À l'ouverture, le focus va sur la première carte, une seule fois : ensuite, il reste où la personne l'a mis.
    func opensOnCard<ID: Hashable>(_ first: ID?, _ focus: FocusState<ID?>.Binding) -> some View {
        modifier(OpensOnCard(first: first, focus: focus))
    }
}

private struct OpensOnCard<ID: Hashable>: ViewModifier {
    let first: ID?
    let focus: FocusState<ID?>.Binding
    @State private var claimed = false

    func body(content: Content) -> some View {
        content.task(id: first) {
            guard let first, !claimed else { return }
            // Le temps que la carte soit posée à l'écran.
            try? await Task.sleep(for: .milliseconds(80))
            guard !Task.isCancelled else { return }
            claimed = true
            // Demandée trop tôt, la sélection reste sur le champ du haut : redemandée, une seconde au plus.
            for _ in 0..<8 {
                focus.wrappedValue = first
                try? await Task.sleep(for: .milliseconds(120))
                if focus.wrappedValue != nil || Task.isCancelled { return }
            }
        }
    }
}

private struct OpensOnTab<ID: Hashable>: ViewModifier {
    let tab: ID
    /// Prend la sélection à l'ouverture.
    let claims: Bool
    let failed: Bool
    let loaded: Bool
    let onTab: () -> Bool
    let focusTab: () -> Void
    @FocusState private var retry: Bool
    /// Onglet de l'ouverture ; déjà là au retour d'une fiche, où tvOS rend la carte quittée.
    @State private var opening: ID?
    @State private var answered = false

    func body(content: Content) -> some View {
        content
            .environment(\.openingTab, OpeningTab(retry: $retry, back: focusTab))
            .task {
                guard opening == nil else { return }
                opening = tab
                guard claims else { return }
                // Un tour de boucle : l'onglet doit déjà être dans la hiérarchie.
                await Task.yield()
                focusTab()
            }
            .task(id: failed || loaded) {
                guard failed || loaded, !answered else { return }
                answered = true
                guard failed else { return }
                // Le temps que le bouton soit posé à l'écran.
                try? await Task.sleep(for: .milliseconds(80))
                if tab == opening, onTab() { retry = true }
            }
    }
}

/// Page dont l'âge du profil cache tous les titres.
struct NothingForProfile: View {
    var body: some View {
        Text("Rien pour ce profil ici.").font(Theme.body(30)).foregroundStyle(Theme.textMuted)
    }
}
