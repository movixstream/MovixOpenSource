import SwiftUI

/// « Qui regarde ? » : les profils du compte relié, gardés sur la télé (affichés
/// tout de suite) puis relus sur le serveur. Choisir un profil y bascule la
/// télé : la bibliothèque est remplacée par celle du profil. Présenté en plein
/// écran ; Menu le ferme sans rien changer.
///
/// La tuile « + » crée un profil (avatar, nom, limite d'âge : c'est ainsi
/// qu'on fait un profil enfant). « Gérer les profils » (ou `startManaging`,
/// depuis les réglages) : OK sur un profil ouvre son éditeur (avatar, nom,
/// limite d'âge, suppression) au lieu d'y basculer. Menu remonte d'un cran, et
/// le focus revient à l'élément qui avait ouvert le cran quitté. Comme
/// `ProfilePickerScreen.kt` d'Android TV.
struct ProfilePickerScreen: View {
    let startManaging: Bool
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

    @State private var managing: Bool
    /// Éditeur ouvert (nouveau profil ou profil existant), gardé pendant le choix de l'avatar.
    @State private var draft: ProfileDraft?
    @State private var pickingAvatar = false
    @State private var confirmingDelete = false
    @State private var editorEntry = EditorEntry.open
    @State private var busy: ProfileBusy?
    @State private var failure: ProfileFailure?
    @State private var parentalRequest: ParentalRequest?

    init(startManaging: Bool = false, onDone: @escaping () -> Void) {
        self.startManaging = startManaging
        self.onDone = onDone
        _managing = State(initialValue: startManaging)
    }

    private enum PickerFocus: Hashable {
        case profile(String)
        case add
        case manage
        case retry
        case close
    }

    private enum Step { case signedOut, avatars, confirmDelete, editor, list }

    private var signedOut: Bool { model.accounts.account == nil }
    private var currentId: String? { model.accounts.account?.profileId }

    private var step: Step {
        if signedOut { return .signedOut }
        guard draft != nil else { return .list }
        if pickingAvatar { return .avatars }
        if confirmingDelete { return .confirmDelete }
        return .editor
    }

    var body: some View {
        ZStack {
            Theme.background.ignoresSafeArea()

            if step == .avatars, let editing = draft {
                AvatarPicker(current: editing.avatar, siteHost: model.accounts.siteHost) { path in
                    draft?.avatar = path
                    editorEntry = .avatar
                    pickingAvatar = false
                }
            } else {
                VStack(spacing: 24) {
                    title
                        .font(Theme.display(80, extraBold: true))
                        .foregroundStyle(Theme.text)
                        .multilineTextAlignment(.center)
                        .frame(maxWidth: 1400)
                    subtitle
                        .font(Theme.body(28))
                        .foregroundStyle(Theme.textMuted)
                        .multilineTextAlignment(.center)
                        .frame(maxWidth: 1100)

                    content
                        .padding(.top, 40)
                }
                .frame(maxWidth: .infinity, maxHeight: .infinity)
            }
        }
        .ignoresSafeArea()
        .onExitCommand(perform: back)
        .parentalGate($parentalRequest)
        .task(id: attempt) { await load() }
        .onChange(of: signedOut) { _, now in
            if now { setFocus(.close) }
        }
    }

    // MARK: Textes

    @ViewBuilder
    private var title: some View {
        switch step {
        case .signedOut: Text("Plus de compte relié")
        case .list: managing ? Text("Gérer les profils") : Text("Qui regarde ?")
        case .editor, .avatars: draft?.original == nil ? Text("Nouveau profil") : Text("Modifier le profil")
        case .confirmDelete: Text("Supprimer « \(draft?.original?.name ?? "") » ?")
        }
    }

    @ViewBuilder
    private var subtitle: some View {
        switch step {
        case .signedOut:
            Text("La télé n'est plus reliée à ton compte. Relie-la depuis les réglages.")
        case .list:
            if managing {
                Text("Choisis le profil à modifier. Les changements valent aussi sur le site.")
            } else if model.accounts.currentProfileGone {
                Text("Ton profil a été supprimé sur le site : choisis-en un autre.")
                    .foregroundStyle(Theme.accent)
            } else {
                Text("Reprise, historique et Ma liste suivent le profil choisi.")
            }
        case .editor, .avatars:
            if draft?.original == nil {
                Text("Choisis son avatar, son nom et sa limite d'âge.")
            } else {
                Text("Les changements valent aussi sur le site et sur tes autres appareils.")
            }
        case .confirmDelete:
            EmptyView()
        }
    }

    // MARK: Contenu

    @ViewBuilder
    private var content: some View {
        switch step {
        case .signedOut:
            Button(action: onDone) { Text("Fermer") }
                .buttonStyle(PillButtonStyle())
                .focused($focus, equals: .close)
        case .avatars:
            EmptyView()
        case .confirmDelete:
            if let target = draft?.original {
                ProfileDeleteConfirm(
                    profile: target,
                    siteHost: model.accounts.siteHost,
                    busy: busy,
                    failure: failure,
                    onKeep: keepProfile,
                    onConfirm: delete
                )
            }
        case .editor:
            if let editing = draft {
                ProfileEditorView(
                    // Lu sans forcer : l'éditeur peut encore lire un instant après sa fermeture.
                    draft: Binding(get: { draft ?? editing }, set: { if draft != nil { draft = $0 } }),
                    siteHost: model.accounts.siteHost,
                    busy: busy,
                    failure: failure,
                    deleteBlock: editing.original.flatMap {
                        ProfileRules.deleteBlock(profileId: $0.id, currentId: currentId, count: profiles.count)
                    },
                    entry: editorEntry,
                    onPickAvatar: {
                        guard busy == nil else { return }
                        failure = nil
                        pickingAvatar = true
                    },
                    onSave: save,
                    onCancel: closeEditor,
                    onDelete: {
                        guard busy == nil else { return }
                        failure = nil
                        confirmingDelete = true
                    }
                )
            }
        case .list:
            list
        }
    }

    @ViewBuilder
    private var list: some View {
        if profiles.isEmpty && loading {
            ProgressView()
                .frame(height: 300)
        } else if profiles.isEmpty {
            VStack(spacing: 40) {
                Text("Impossible de charger les profils. Vérifie la connexion de la télé.")
                    .font(Theme.body(30))
                    .foregroundStyle(Theme.textMuted)
                    .multilineTextAlignment(.center)
                Button { attempt += 1 } label: { Text("Réessayer") }
                    .buttonStyle(PillButtonStyle())
                    .focused($focus, equals: .retry)
            }
        } else {
            VStack(spacing: 48) {
                HStack(alignment: .top, spacing: 64) {
                    ForEach(profiles) { profile in
                        Button { managing ? edit(profile) : choose(profile) } label: {
                            ProfileTile(
                                profile: profile,
                                siteHost: model.accounts.siteHost,
                                isCurrent: profile.id == currentId,
                                switching: profile.id == switchingTo,
                                managing: managing
                            )
                        }
                        .buttonStyle(CardButtonStyle())
                        .focused($focus, equals: .profile(profile.id))
                    }
                    // Le serveur garde cinq profils au plus.
                    if profiles.count < ProfileRules.maxProfiles {
                        Button { ifUnlocked(openNew) } label: { AddProfileTile() }
                            .buttonStyle(CardButtonStyle())
                            .focused($focus, equals: .add)
                    }
                }
                .focusSection()

                switchStatus
                    .frame(height: 40)

                Button { managing ? setManaging(false) : ifUnlocked { setManaging(true) } } label: {
                    if managing {
                        Label("Terminé", systemImage: "checkmark")
                    } else {
                        Label("Gérer les profils", systemImage: "pencil")
                    }
                }
                .buttonStyle(PillButtonStyle())
                .focused($focus, equals: .manage)
                .disabled(switchingTo != nil)
                // Toute la largeur : ↓ y mène depuis n'importe quel profil.
                .frame(maxWidth: .infinity)
                .focusSection()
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

    // MARK: Chargement et focus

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
        guard step == .list || step == .signedOut else { return }
        if signedOut { setFocus(.close); return }
        if profiles.isEmpty {
            if !loading { setFocus(.retry) }
            return
        }
        switch focus {
        case .profile(let id) where profiles.contains(where: { $0.id == id }): return
        case .add where profiles.count < ProfileRules.maxProfiles: return
        case .manage: return
        default: break
        }
        let target = profiles.first(where: { $0.id == currentId }) ?? profiles[0]
        setFocus(.profile(target.id))
    }

    private func setFocus(_ target: PickerFocus) {
        // Un tour de boucle : l'élément visé doit déjà être dans la hiérarchie.
        Task { @MainActor in focus = target }
    }

    // MARK: Actions

    /// Menu : remonte d'un cran. Rien ne se ferme pendant un envoi.
    private func back() {
        switch step {
        case .signedOut:
            onDone()
        case .avatars:
            // L'avatar ne change pas ; le focus revient sur l'avatar de l'éditeur.
            editorEntry = .avatar
            pickingAvatar = false
        case .confirmDelete:
            keepProfile()
        case .editor:
            closeEditor()
        case .list:
            if switchingTo != nil { return }
            if managing && !startManaging { setManaging(false) } else { onDone() }
        }
    }

    private func choose(_ profile: LinkedProfile) {
        guard switchingTo == nil else { return }
        if profile.id == currentId {
            onDone()
            return
        }
        let limit = AgeRules.profileLimit(profile.ageRestriction)
        if model.accounts.parental.guards(from: model.accounts.ageLimit, to: limit) {
            parentalRequest = ParentalRequest(kind: .verify) { switchTo(profile) }
        } else {
            switchTo(profile)
        }
    }

    /// Profil en cours limité : gérer les profils ou en créer un demande le
    /// code. Déjà en gestion, il a été donné à l'ouverture.
    private func ifUnlocked(_ action: @escaping () -> Void) {
        if !managing, model.accounts.parental.locks(limit: model.accounts.ageLimit) {
            parentalRequest = ParentalRequest(kind: .verify, action: action)
        } else {
            action()
        }
    }

    private func switchTo(_ profile: LinkedProfile) {
        guard switchingTo == nil else { return }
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

    private func setManaging(_ on: Bool) {
        guard switchingTo == nil else { return }
        switchFailed = false
        // Ouvert en mode gestion (depuis les réglages) : « Terminé » referme l'écran.
        if !on && startManaging {
            onDone()
            return
        }
        managing = on
        setFocus(.manage)
    }

    private func edit(_ profile: LinkedProfile) {
        guard switchingTo == nil, busy == nil else { return }
        failure = nil
        editorEntry = .open
        draft = .editing(profile)
    }

    private func openNew() {
        guard switchingTo == nil, busy == nil, profiles.count < ProfileRules.maxProfiles else { return }
        failure = nil
        editorEntry = .open
        draft = .new(name: String(localized: "Enfant", bundle: L10n.bundle), others: profiles)
    }

    /// Ferme l'éditeur sans rien enregistrer ; le focus revient sur la tuile qui l'a ouvert.
    private func closeEditor() {
        guard busy == nil else { return }
        let target: PickerFocus = draft?.original.map { .profile($0.id) } ?? .add
        draft = nil
        pickingAvatar = false
        confirmingDelete = false
        failure = nil
        setFocus(target)
    }

    private func keepProfile() {
        guard busy == nil else { return }
        confirmingDelete = false
        failure = nil
        editorEntry = .delete
    }

    private func save() {
        guard let editing = draft, busy == nil else { return }
        guard ProfileRules.profileName(editing.name) != nil else {
            failure = .nameEmpty
            return
        }
        failure = nil
        busy = editing.original == nil ? .creating : .saving
        let accounts = model.accounts
        // Tâche libre : menée au bout même si l'écran se ferme.
        Task { @MainActor in
            let result: AccountManager.ProfileResult
            if let original = editing.original {
                result = await accounts.updateProfile(original, name: editing.name, avatar: editing.avatar, limit: editing.limit)
            } else {
                result = await accounts.createProfile(name: editing.name, limit: editing.limit, avatar: editing.avatar)
            }
            busy = nil
            switch result.change {
            case .ok:
                let saved = result.profile
                if let saved {
                    if let index = profiles.firstIndex(where: { $0.id == saved.id }) {
                        profiles[index] = saved
                    } else {
                        profiles.append(saved)
                    }
                }
                draft = nil
                // Le focus revient sur le profil enregistré.
                setFocus(saved.map { .profile($0.id) } ?? .manage)
                // La liste du serveur fait foi. Rien d'envoyé : rien à relire.
                if saved != editing.original { attempt += 1 }
            case .refused:
                failure = editing.original == nil ? .createRefused : .editRefused
            case .network:
                failure = .network
            case .signedOut:
                // Session supprimée depuis le site : l'écran le dit.
                draft = nil
            }
        }
    }

    private func delete() {
        guard let target = draft?.original, busy == nil else { return }
        failure = nil
        busy = .deleting
        let accounts = model.accounts
        Task { @MainActor in
            let change = await accounts.deleteProfile(target)
            busy = nil
            switch change {
            case .ok:
                let index = profiles.firstIndex(where: { $0.id == target.id }) ?? 0
                profiles.removeAll { $0.id == target.id }
                draft = nil
                confirmingDelete = false
                // Le focus va au profil d'avant (sinon le premier), ou à « + ».
                let neighbor = profiles.isEmpty ? nil : profiles[max(index - 1, 0)]
                setFocus(neighbor.map { .profile($0.id) } ?? .add)
                attempt += 1
            case .refused:
                failure = .deleteRefused
            case .network:
                failure = .network
            case .signedOut:
                draft = nil
                confirmingDelete = false
            }
        }
    }
}

/// Un profil : avatar (crochets et zoom au focus), nom dessous, âge éventuel.
/// En gestion, un voile et un crayon sur l'avatar.
private struct ProfileTile: View {
    let profile: LinkedProfile
    let siteHost: String?
    let isCurrent: Bool
    let switching: Bool
    let managing: Bool
    @Environment(\.cardState) private var state

    var body: some View {
        VStack(spacing: 24) {
            ProfileAvatar(profile: profile, siteHost: siteHost, size: 220, isCurrent: isCurrent && !managing)
                .overlay {
                    if switching {
                        Circle().fill(Color.black.opacity(0.55))
                        ProgressView()
                    } else if managing {
                        Circle().fill(Color.black.opacity(0.55))
                        Image(systemName: "pencil")
                            .font(.system(size: 64, weight: .semibold))
                            .foregroundStyle(Theme.text)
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

/// Tuile « + » : nouveau profil.
private struct AddProfileTile: View {
    @Environment(\.cardState) private var state

    var body: some View {
        VStack(spacing: 24) {
            ZStack {
                Circle().fill(Theme.chip)
                Image(systemName: "plus")
                    .font(.system(size: 80, weight: .semibold))
                    .foregroundStyle(Theme.text)
            }
            .frame(width: 220, height: 220)
            .cardFocusEffect(state)

            Text("Ajouter un profil")
                .font(Theme.body(30, weight: .semibold))
                .foregroundStyle(state.focused ? Theme.text : Theme.textMuted)
                .lineLimit(1)
                .frame(maxWidth: 260)
        }
        .accessibilityElement(children: .combine)
    }
}
