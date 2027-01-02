import SwiftUI

/// Formulaire d'un profil, gardé par « Qui regarde ? » pendant le choix de
/// l'avatar. `original` : le profil modifié, `nil` pour un nouveau profil.
struct ProfileDraft: Equatable {
    let original: LinkedProfile?
    var name: String
    var avatar: String
    var limit: Int

    /// Limites proposées : aucune, 7+, 12+, 16+, et celle du profil si elle a été posée ailleurs (18+).
    var choices: [Int] {
        AgeRules.choicesFor(original.map { AgeRules.profileLimit($0.ageRestriction) })
    }

    /// Profil montré par l'avatar de l'éditeur (couleur des initiales : celle du profil).
    var preview: LinkedProfile {
        LinkedProfile(id: original?.id ?? "new", name: name, avatar: avatar.isEmpty ? nil : avatar, ageRestriction: limit)
    }

    static func editing(_ profile: LinkedProfile) -> ProfileDraft {
        ProfileDraft(original: profile, name: profile.name, avatar: profile.avatar ?? "",
                     limit: AgeRules.profileLimit(profile.ageRestriction))
    }

    /// Nouveau profil : nom à remplir, un avatar que les autres n'ont pas, sans limite d'âge (on peut tout changer).
    static func new(others: [LinkedProfile]) -> ProfileDraft {
        ProfileDraft(original: nil, name: "", avatar: ProfileRules.newProfileAvatar(taken: others.map(\.avatar)),
                     limit: ProfileRules.newProfileLimit)
    }
}

/// Élément de l'éditeur qui prend le focus quand il s'affiche.
enum EditorEntry {
    /// Ouverture : le nom pour un nouveau profil, puisqu'il est vide ; l'avatar sinon.
    case open
    /// Retour du choix de l'avatar.
    case avatar
    /// Retour de la confirmation de suppression.
    case delete
}

/// Envoi au serveur en cours, dit sous le formulaire.
enum ProfileBusy {
    case creating, saving, deleting

    var text: LocalizedStringKey {
        switch self {
        case .creating: "Création du profil…"
        case .saving: "Enregistrement…"
        case .deleting: "Suppression du profil…"
        }
    }
}

/// Dernier échec d'un réglage de profil.
enum ProfileFailure {
    case createRefused, editRefused, deleteRefused, network

    var text: LocalizedStringKey {
        switch self {
        case .createRefused: "Le serveur a refusé ce profil : nom non accepté, ou cinq profils déjà."
        case .editRefused: "Le serveur a refusé ces changements : nom non accepté, ou profil supprimé entre-temps. Rien n'a changé."
        case .deleteRefused: "Le serveur a refusé la suppression. Rien n'a changé."
        case .network: "Le serveur Movix ne répond pas. Rien n'a changé : réessaie dans un instant."
        }
    }
}

/// Éditeur d'un profil : avatar (OK ouvre le choix), nom (clavier du
/// système), limite d'âge, puis Créer ou Enregistrer, Annuler et, pour un
/// profil existant, Supprimer.
struct ProfileEditorView: View {
    @Binding var draft: ProfileDraft
    let siteHost: String?
    let busy: ProfileBusy?
    let failure: ProfileFailure?
    /// Pourquoi la suppression n'est pas proposée ; `nil` si elle l'est.
    let deleteBlock: ProfileRules.DeleteBlock?
    let entry: EditorEntry
    let onPickAvatar: () -> Void
    let onSave: () -> Void
    let onCancel: () -> Void
    let onDelete: () -> Void

    @FocusState private var focus: Field?

    @FocusState private var nameFocus: Bool

    private enum Field: Hashable { case avatar, limit(Int), primary, cancel, delete }

    private var creating: Bool { draft.original == nil }

    var body: some View {
        HStack(alignment: .top, spacing: 80) {
            Button(action: onPickAvatar) {
                EditorAvatar(profile: draft.preview, siteHost: siteHost)
            }
            .buttonStyle(CardButtonStyle())
            .focused($focus, equals: .avatar)
            .disabled(busy != nil)

            VStack(alignment: .leading, spacing: 20) {
                label("Nom")
                InputField(label: String(localized: "Nom du profil", bundle: L10n.bundle), text: $draft.name, focus: $nameFocus)
                    .frame(width: 720, height: 92)
                    .disabled(busy != nil)
                    .onChange(of: draft.name) { _, now in
                        let clipped = ProfileRules.clip(now)
                        if clipped != now { draft.name = clipped }
                    }

                label("Restriction d'âge")
                    .padding(.top, 12)
                Text("Limite le contenu visible selon la classification d'âge.")
                    .font(Theme.body(26))
                    .foregroundStyle(Theme.textMuted)
                HStack(spacing: Theme.Layout.choiceSpacing) {
                    ForEach(draft.choices, id: \.self) { value in
                        Button { draft.limit = value } label: {
                            if value == 0 { Text("Aucune restriction") } else { Text(verbatim: "\(value)+") }
                        }
                        .buttonStyle(PillButtonStyle(selected: value == draft.limit, compact: true))
                        .focused($focus, equals: .limit(value))
                        .disabled(busy != nil)
                    }
                }
                Group {
                    if draft.limit <= 0 {
                        Text("Tous les titres sont proposés.")
                    } else if draft.limit >= 18 {
                        Text("18+ : tout le catalogue est proposé.")
                    } else {
                        Text("Restriction d'âge : \(draft.limit)+. Seuls les titres classés pour cet âge sont proposés.")
                    }
                }
                .font(Theme.body(26))
                .foregroundStyle(Theme.textMuted)

                HStack(spacing: Theme.Layout.buttonSpacing) {
                    Button(action: onSave) {
                        if creating { Text("Créer le profil") } else { Text("Enregistrer") }
                    }
                    .buttonStyle(PillButtonStyle())
                    .focused($focus, equals: .primary)
                    // Sans nom, le bouton est grisé, comme sur le site.
                    .disabled(ProfileRules.profileName(draft.name) == nil)
                    Button(action: onCancel) { Text("Annuler") }
                        .buttonStyle(PillButtonStyle())
                        .focused($focus, equals: .cancel)
                    if !creating && deleteBlock == nil {
                        Button(action: onDelete) {
                            Text("Supprimer le profil")
                        }
                        .buttonStyle(PillButtonStyle())
                        .focused($focus, equals: .delete)
                    }
                }
                .disabled(busy != nil)
                .focusSection()
                // Le champ est large : sans cela, descendre viserait « Annuler », plus proche de son milieu.
                .defaultFocus($focus, .primary, priority: .userInitiated)
                .padding(.top, 20)

                if !creating, let deleteBlock {
                    Group {
                        switch deleteBlock {
                        case .current:
                            Text("Le profil en cours d'utilisation ne peut pas être supprimé : passe d'abord sur un autre profil.")
                        case .last:
                            Text("Le dernier profil du compte ne peut pas être supprimé.")
                        }
                    }
                    .font(Theme.body(24))
                    .foregroundStyle(Theme.textMuted)
                    .fixedSize(horizontal: false, vertical: true)
                }

                ProfileStatusLine(busy: busy, failure: failure)
            }
            .frame(width: 900, alignment: .leading)
            .focusSection()
        }
        .onAppear {
            let target: Field? = switch entry {
            case .open: creating ? nil : .avatar
            case .avatar: .avatar
            case .delete: deleteBlock == nil && !creating ? .delete : .primary
            }
            // Un tour de boucle : l'élément visé doit déjà être dans la hiérarchie.
            Task { @MainActor in if target == nil { nameFocus = true } else { focus = target } }
        }
    }

    private func label(_ text: LocalizedStringKey) -> some View {
        Text(text)
            .font(Theme.body(24, weight: .semibold))
            .foregroundStyle(Theme.textMuted)
            .textCase(.uppercase)
    }
}

/// Avatar de l'éditeur : crochets et zoom au focus, « Changer l'avatar » dessous.
private struct EditorAvatar: View {
    let profile: LinkedProfile
    let siteHost: String?
    @Environment(\.cardState) private var state

    var body: some View {
        VStack(spacing: 24) {
            ProfileAvatar(profile: profile, siteHost: siteHost, size: 248)
                .overlay(alignment: .bottomTrailing) {
                    if let limit = profile.ageRestriction, limit > 0 { ProfileAgeBadge(limit: limit).offset(x: 2, y: 2) }
                }
                .overlay(alignment: .topTrailing) {
                    Image(systemName: "pencil")
                        .font(.system(size: 30, weight: .bold))
                        .foregroundStyle(Theme.text)
                        .frame(width: 64, height: 64)
                        .background(Circle().fill(Theme.surface))
                        .overlay(Circle().stroke(Theme.background, lineWidth: 6))
                        .offset(x: 6, y: -6)
                }
                .cardFocusEffect(state)
            Text("Changer l'avatar")
                .font(Theme.body(26, weight: .semibold))
                .foregroundStyle(state.focused ? Theme.text : Theme.textMuted)
        }
    }
}

/// Texte d'attente pendant un envoi, sinon le dernier échec. Hauteur fixe : rien ne saute.
struct ProfileStatusLine: View {
    let busy: ProfileBusy?
    let failure: ProfileFailure?

    var body: some View {
        Group {
            if let busy {
                Text(busy.text).foregroundStyle(Theme.textMuted)
            } else if let failure {
                Text(failure.text).foregroundStyle(Theme.error)
            }
        }
        .font(Theme.body(26))
        .lineLimit(2)
        .frame(height: 76, alignment: .topLeading)
    }
}

/// Confirmation de la suppression : « Garder le profil » a le focus.
struct ProfileDeleteConfirm: View {
    let profile: LinkedProfile
    let siteHost: String?
    let busy: ProfileBusy?
    let failure: ProfileFailure?
    let onKeep: () -> Void
    let onConfirm: () -> Void

    @FocusState private var focus: Choice?

    private enum Choice: Hashable { case keep, delete }

    var body: some View {
        // Une question comme les autres : boîte au centre, réponse sans risque d'abord.
        VStack(alignment: .leading, spacing: 32) {
            HStack(spacing: 28) {
                ProfileAvatar(profile: profile, siteHost: siteHost, size: 96)
                Text("Supprimer « \(profile.name) » ?")
                    .font(Theme.display(44))
                    .foregroundStyle(Theme.text)
                    .lineLimit(2)
            }
            Text("Son historique, sa reprise et « À voir » seront effacés pour de bon, sur la télé comme sur le site. Ça ne pourra pas être annulé.")
                .font(Theme.body(27))
                .lineSpacing(8)
                .foregroundStyle(Theme.textSoft)
            HStack(spacing: Theme.Layout.buttonSpacing) {
                Button(action: onKeep) { Text("Garder le profil") }
                    .buttonStyle(PillButtonStyle())
                    .focused($focus, equals: .keep)
                Button(action: onConfirm) { Text("Supprimer définitivement") }
                    .buttonStyle(PillButtonStyle())
                    .focused($focus, equals: .delete)
            }
            .disabled(busy != nil)
            if busy != nil || failure != nil { ProfileStatusLine(busy: busy, failure: failure) }
        }
        .padding(56)
        .frame(width: 1040, alignment: .leading)
        .background(RoundedRectangle(cornerRadius: 28).fill(Theme.surface))
        .onAppear { Task { @MainActor in focus = .keep } }
    }
}
