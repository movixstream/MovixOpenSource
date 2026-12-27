import SwiftUI

/// « Qui regarde ? » : les profils du compte relié, gardés sur la télé (affichés
/// tout de suite) puis relus sur le serveur. Choisir un profil y bascule la
/// télé : la bibliothèque est remplacée par celle du profil. Présenté en plein
/// écran ; Menu le ferme sans rien changer.
///
/// Pas encore de création, de modification ni de suppression de profil : elles
/// se font sur le site.
struct ProfilePickerScreen: View {
    let onDone: () -> Void

    @Environment(AppModel.self) private var model
    @State private var profiles: [LinkedProfile] = []
    @State private var loading = true
    @State private var failed = false
    /// Profil vers lequel la télé bascule (attente du serveur).
    @State private var switchingTo: String?
    @State private var switchFailed = false
    @State private var attempt = 0
    @FocusState private var focus: PickerFocus?

    private enum PickerFocus: Hashable {
        case profile(String)
        case retry
        case close
    }

    private var signedOut: Bool { model.accounts.account == nil }
    private var currentId: String? { model.accounts.account?.profileId }

    var body: some View {
        ZStack {
            Theme.background.ignoresSafeArea()

            VStack(spacing: 72) {
                Text("Qui regarde ?")
                    .font(Theme.display(80, extraBold: true))
                    .foregroundStyle(Theme.text)

                content
            }
            .frame(maxWidth: .infinity, maxHeight: .infinity)
        }
        .ignoresSafeArea()
        .onExitCommand(perform: onDone)
        .task(id: attempt) { await load() }
        .onChange(of: signedOut) { _, now in
            if now { setFocus(.close) }
        }
    }

    @ViewBuilder
    private var content: some View {
        if signedOut {
            message("La télé n'est plus reliée à ton compte. Relie-la depuis les réglages.") {
                Button(action: onDone) { Text("Fermer") }
                    .buttonStyle(PillButtonStyle())
                    .focused($focus, equals: .close)
            }
        } else if profiles.isEmpty && loading {
            ProgressView()
                .frame(height: 300)
        } else if profiles.isEmpty {
            message("Impossible de charger les profils. Vérifie la connexion de la télé.") {
                Button { attempt += 1 } label: { Text("Réessayer") }
                    .buttonStyle(PillButtonStyle())
                    .focused($focus, equals: .retry)
            }
        } else {
            VStack(spacing: 56) {
                HStack(alignment: .top, spacing: 72) {
                    ForEach(profiles) { profile in
                        Button { choose(profile) } label: {
                            ProfileTile(
                                profile: profile,
                                siteHost: model.accounts.siteHost,
                                isCurrent: profile.id == currentId,
                                switching: profile.id == switchingTo
                            )
                        }
                        .buttonStyle(CardButtonStyle())
                        .focused($focus, equals: .profile(profile.id))
                    }
                }
                .focusSection()

                switchStatus
                    .frame(height: 40)
            }
        }
    }

    @ViewBuilder
    private var switchStatus: some View {
        if switchingTo != nil {
            Text("Changement de profil…")
                .font(Theme.body(28))
                .foregroundStyle(Theme.textMuted)
        } else if switchFailed {
            Text("Le serveur Movix ne répond pas. Réessaie dans un instant.")
                .font(Theme.body(28))
                .foregroundStyle(Theme.accent)
        }
    }

    private func message<Action: View>(_ text: LocalizedStringKey, @ViewBuilder action: () -> Action) -> some View {
        VStack(spacing: 40) {
            Text(text)
                .font(Theme.body(30))
                .foregroundStyle(Theme.textMuted)
                .multilineTextAlignment(.center)
                .frame(maxWidth: 1000)
            action()
        }
    }

    /// Profils gardés d'abord, puis la liste du serveur. Session supprimée : la
    /// liste revient vide et le compte disparaît (écran « plus reliée »).
    private func load() async {
        failed = false
        if profiles.isEmpty { profiles = model.accounts.profiles }
        loading = profiles.isEmpty
        focusDefault()
        do {
            let fresh = try await model.accounts.loadProfiles()
            guard !Task.isCancelled else { return }
            if !fresh.isEmpty { profiles = fresh }
        } catch {
            guard !Task.isCancelled else { return }
            failed = profiles.isEmpty
        }
        loading = false
        focusDefault()
    }

    /// Focus sur le profil actuel (sinon le premier), si rien de valable ne l'a.
    private func focusDefault() {
        if signedOut { setFocus(.close); return }
        if profiles.isEmpty {
            if !loading { setFocus(.retry) }
            return
        }
        if case .profile(let id) = focus, profiles.contains(where: { $0.id == id }) { return }
        let target = profiles.first(where: { $0.id == currentId }) ?? profiles[0]
        setFocus(.profile(target.id))
    }

    private func setFocus(_ target: PickerFocus) {
        // Un tour de boucle : l'élément visé doit déjà être dans la hiérarchie.
        Task { @MainActor in focus = target }
    }

    private func choose(_ profile: LinkedProfile) {
        guard switchingTo == nil else { return }
        if profile.id == currentId {
            onDone()
            return
        }
        switchingTo = profile.id
        switchFailed = false
        Task { @MainActor in
            let ok = await model.sync.switchProfile(profile)
            switchingTo = nil
            if ok {
                onDone()
            } else if !signedOut {
                switchFailed = true
            }
        }
    }
}

/// Un profil : avatar (crochets et zoom au focus), nom dessous, âge éventuel.
private struct ProfileTile: View {
    let profile: LinkedProfile
    let siteHost: String?
    let isCurrent: Bool
    let switching: Bool
    @Environment(\.cardState) private var state

    var body: some View {
        VStack(spacing: 24) {
            ProfileAvatar(profile: profile, siteHost: siteHost, size: 220, isCurrent: isCurrent)
                .overlay {
                    if switching {
                        Circle().fill(Color.black.opacity(0.55))
                        ProgressView()
                    }
                }
                .cardFocusEffect(state)

            Text(verbatim: profile.name.isEmpty ? "—" : profile.name)
                .font(Theme.body(30, weight: .semibold))
                .foregroundStyle(state.focused ? Theme.text : Theme.textMuted)
                .lineLimit(1)
                .frame(maxWidth: 260)

            if let limit = profile.ageRestriction, limit > 0 {
                ProfileAgeBadge(limit: limit)
            }
        }
        .accessibilityElement(children: .combine)
    }
}
