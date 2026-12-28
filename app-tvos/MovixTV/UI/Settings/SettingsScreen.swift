import SwiftUI

/// Sections des réglages, dans l'ordre de la colonne de gauche.
private enum SettingsPane: CaseIterable {
    case account, kids, playback, subtitles, accent, home, rail, vip, tmdb, language, update, about

    var title: LocalizedStringKey {
        switch self {
        case .account: "Compte"
        case .kids: "Mode enfant"
        case .playback: "Lecture"
        case .subtitles: "Sous-titres"
        case .accent: "Couleur d'accent"
        case .home: "Rangées de l'accueil"
        case .rail: "Menu de gauche"
        case .vip: "VIP"
        case .tmdb: "Clé TMDB"
        case .language: "Langue"
        case .update: "Mise à jour"
        case .about: "À propos"
        }
    }
}

/// Réglages de l'appli : les sections à gauche, le contenu de celle qui a le focus à droite.
struct SettingsScreen: View {
    @Environment(AppModel.self) private var model
    @Environment(Router.self) private var router
    @Environment(\.rootFocus) private var rootFocus
    @State private var pane = SettingsPane.account
    @FocusState private var focusedPane: SettingsPane?
    @State private var editingKey = false
    @State private var confirmingLogout = false
    @State private var editingVip = false
    @State private var kidBusy = false
    @State private var kidResult: AccountManager.ProfileChange?

    var body: some View {
        HStack(alignment: .top, spacing: 16) {
            ScrollView(.vertical) {
                VStack(alignment: .leading, spacing: 8) {
                    ScreenTitle(text: Text("Réglages"))
                        .padding(.bottom, 24)
                    ForEach(SettingsPane.allCases, id: \.self, content: paneButton)
                }
                .padding(.leading, Theme.Layout.contentLeading)
                .padding(.trailing, 24)
                .padding(.top, 72)
                .padding(.bottom, 60)
            }
            .frame(width: 460)
            .focusSection()

            ScrollView(.vertical) {
                VStack(alignment: .leading, spacing: 20) {
                    Text(pane.title)
                        .font(Theme.display(36))
                        .foregroundStyle(Theme.text)
                    content
                }
                .padding(.horizontal, 24)
                .padding(.top, 72)
                .padding(.bottom, 120)
                .frame(maxWidth: .infinity, alignment: .leading)
            }
            // Autre section : la lecture reprend en haut.
            .id(pane)
            .focusSection()
        }
        .onChange(of: focusedPane) { if let focusedPane { pane = focusedPane } }
        .claimRootFocus(on: 0)
        .sheet(isPresented: $editingKey) {
            TmdbKeySheet()
        }
        .sheet(isPresented: $editingVip) {
            VipKeySheet()
        }
        .confirmationDialog("Se déconnecter ?", isPresented: $confirmingLogout, titleVisibility: .visible) {
            Button("Se déconnecter", role: .destructive) {
                Task { await model.sync.signOut() }
            }
            Button("Annuler", role: .cancel) {}
        } message: {
            Text("La reprise et Ma liste restent sur cette Apple TV, mais ne suivent plus le site. La clé VIP est retirée de la télé.")
        }
    }

    private func paneButton(_ entry: SettingsPane) -> some View {
        Button {} label: {
            Text(entry.title)
                .lineLimit(1)
                .minimumScaleFactor(0.8)
                .frame(maxWidth: .infinity, alignment: .leading)
        }
        .buttonStyle(PillButtonStyle(selected: entry == pane))
        .focused($focusedPane, equals: entry)
        // Focus à droite : ← ne peut revenir que sur la section ouverte.
        .disabled(focusedPane == nil && entry != pane)
        .prefersRootFocus(entry == .account, in: rootFocus)
    }

    @ViewBuilder
    private var content: some View {
        switch pane {
        case .account: accountSection
        case .kids: kidsSection
        case .playback: PlaybackSettingsView()
        case .subtitles: SubtitleStyleSettingsView()
        case .accent: AccentSettingsView()
        case .home:
            HomeRowsSettingsView()
            BannerTrailerToggle()
        case .rail: RailSettingsView()
        case .vip: vipSection
        case .tmdb:
            Text(keyStatus)
                .font(Theme.body(28))
                .foregroundStyle(Theme.textMuted)
            Button { editingKey = true } label: {
                Label(keyAction, systemImage: "key")
            }
            .buttonStyle(PillButtonStyle())
        case .language:
            HStack(spacing: 16) {
                ForEach(AppLanguage.allCases, id: \.self) { language in
                    Button { model.setLanguage(language) } label: { Text(language.label) }
                        .buttonStyle(PillButtonStyle(selected: model.language == language))
                }
            }
            Text("La langue de l'appli et celle des titres et résumés.")
                .font(Theme.body(24))
                .foregroundStyle(Theme.textMuted)
        case .update:
            UpdateSettingsRow(checker: model.updates) { manifest in
                model.updateShown = manifest
                router.overlay = .update
            }
        case .about:
            Group {
                Text("Movix pour Apple TV, version \(Self.version).")
                Text("Ce produit utilise l'API de TMDB sans être approuvé ni certifié par TMDB.")
                Text("Code ouvert sous licence CC BY-NC 4.0.")
            }
            .font(Theme.body(26))
            .foregroundStyle(Theme.textMuted)
        }
    }

    @ViewBuilder
    private var vipSection: some View {
        let state = model.vip.state
        if state.vip {
            if let end = state.expiresAt.flatMap(Self.parseDate) {
                Text("Clé VIP active jusqu'au \(end.formatted(date: .long, time: .omitted)).")
                    .font(Theme.body(28))
                    .foregroundStyle(Theme.textMuted)
            } else {
                Text("Clé VIP active.")
                    .font(Theme.body(28))
                    .foregroundStyle(Theme.textMuted)
            }
            HStack(spacing: 16) {
                Button { editingVip = true } label: { Label("Changer de clé", systemImage: "crown") }
                    .buttonStyle(PillButtonStyle())
                Button { model.vip.clear() } label: { Text("Retirer la clé") }
                    .buttonStyle(PillButtonStyle())
            }
        } else {
            Text("Avec une clé VIP, plus de sources passent par le relais Movix.")
                .font(Theme.body(28))
                .foregroundStyle(Theme.textMuted)
                .frame(maxWidth: 1100, alignment: .leading)
            Button { editingVip = true } label: { Label("Saisir une clé VIP", systemImage: "crown") }
                .buttonStyle(PillButtonStyle())
        }
    }

    private static func parseDate(_ raw: String) -> Date? {
        let f = ISO8601DateFormatter()
        f.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
        if let d = f.date(from: raw) { return d }
        f.formatOptions = [.withInternetDateTime]
        return f.date(from: raw)
    }

    @ViewBuilder
    private var accountSection: some View {
        if let account = model.accounts.account {
            HStack(spacing: 28) {
                ProfileAvatar(profile: LinkedProfile(id: account.profileId, name: account.profileName,
                                                     avatar: account.avatar, ageRestriction: account.ageRestriction),
                              siteHost: model.accounts.siteHost, size: 96)
                VStack(alignment: .leading, spacing: 8) {
                    Text("Profil \(account.profileName)")
                        .font(Theme.body(30).weight(.semibold))
                        .foregroundStyle(Theme.text)
                    Text("Reprise, historique et Ma liste synchronisés avec le site.")
                        .font(Theme.body(26))
                        .foregroundStyle(Theme.textMuted)
                    if let limit = model.accounts.ageLimit {
                        if limit > 0 {
                            Text("Profil limité aux \(limit) ans : les autres titres sont masqués.")
                                .font(Theme.body(26))
                                .foregroundStyle(Theme.textMuted)
                        }
                    } else {
                        Text("Restriction d'âge du profil pas encore connue : rien n'est affiché en attendant.")
                            .font(Theme.body(26))
                            .foregroundStyle(Theme.accent)
                    }
                }
            }
            HStack(spacing: 16) {
                Button { router.overlay = .profiles } label: {
                    Label("Changer de profil", systemImage: "person.2")
                }
                .buttonStyle(PillButtonStyle())
                Button { router.overlay = .manageProfiles } label: {
                    Label("Gérer les profils", systemImage: "pencil")
                }
                .buttonStyle(PillButtonStyle())
            }
            Button { model.setProfilePrompt(!model.profilePrompt) } label: {
                if model.profilePrompt {
                    Text("« Qui regarde ? » au lancement : oui")
                } else {
                    Text("« Qui regarde ? » au lancement : non")
                }
            }
            .buttonStyle(PillButtonStyle(selected: model.profilePrompt))
            Button { confirmingLogout = true } label: {
                Label("Se déconnecter", systemImage: "rectangle.portrait.and.arrow.right")
            }
            .buttonStyle(PillButtonStyle())
        } else {
            Text("Relie la télé à ton compte : reprise, historique et Ma liste suivent sur le site.")
                .font(Theme.body(28))
                .foregroundStyle(Theme.textMuted)
                .frame(maxWidth: 1100, alignment: .leading)
            Button { router.overlay = .link } label: {
                Label("Connecter mon compte", systemImage: "link")
            }
            .buttonStyle(PillButtonStyle())
        }
    }

    /// Limite d'âge de ce que la télé propose : celle du profil relié (gardée
    /// par le serveur), sinon un réglage de la télé. Comme `KidsPane.kt`.
    @ViewBuilder
    private var kidsSection: some View {
        let limit = model.accounts.ageLimit
        HStack(spacing: 16) {
            ForEach(AgeRules.choicesFor(limit), id: \.self) { value in
                Button { chooseLimit(value) } label: {
                    if value == 0 { Text("Désactivé") } else { Text(verbatim: "\(value)+") }
                }
                .buttonStyle(PillButtonStyle(selected: value == limit))
                .disabled(kidBusy)
            }
        }
        Group {
            if kidBusy {
                Text("Enregistrement…")
            } else if kidResult == .refused {
                Text("Le serveur a refusé ce réglage.")
            } else if kidResult == .network {
                Text("Le serveur Movix ne répond pas. Réessaie dans un instant.")
            } else if kidResult == .signedOut {
                Text("La télé n'est plus reliée au compte : la session a été supprimée sur le site.")
            } else if let limit {
                if limit <= 0 {
                    Text("Tous les titres sont proposés.")
                } else {
                    Text("Seuls les titres jusqu'à \(limit) ans sont proposés.")
                }
            } else {
                Text("Restriction d'âge du profil pas encore connue : rien n'est affiché en attendant.")
            }
        }
        .font(Theme.body(28))
        .foregroundStyle(kidResult.map { $0 != .ok } == true && !kidBusy ? Theme.accent : Theme.text)
        if let account = model.accounts.account {
            Text("Restriction du profil \(account.profileName), la même que sur le site.")
                .font(Theme.body(26))
                .foregroundStyle(Theme.textMuted)
        } else {
            Text("Réglage gardé sur cette télé.")
                .font(Theme.body(26))
                .foregroundStyle(Theme.textMuted)
        }
    }

    private func chooseLimit(_ value: Int) {
        guard !kidBusy, value != model.accounts.ageLimit else { return }
        kidBusy = true
        kidResult = nil
        // Tâche libre : menée au bout même si on quitte la page, sinon le
        // serveur aurait le réglage et la télé l'ancien.
        let accounts = model.accounts
        Task {
            let result = await accounts.setAgeLimit(value)
            kidResult = result
            kidBusy = false
        }
    }

    private var keyStatus: LocalizedStringKey {
        switch model.tmdbKeySource {
        case .user: "Ta clé personnelle est utilisée."
        case .embedded: "La clé de Movix est intégrée à l'appli. Tu peux la remplacer par la tienne."
        case .none: "Aucune clé : le catalogue ne peut pas se charger."
        }
    }

    private var keyAction: LocalizedStringKey {
        switch model.tmdbKeySource {
        case .user: "Changer la clé"
        case .embedded: "Utiliser ma clé"
        case .none: "Saisir la clé"
        }
    }

    static var version: String {
        let info = Bundle.main.infoDictionary
        return "\(info?["CFBundleShortVersionString"] as? String ?? "?") (\(info?["CFBundleVersion"] as? String ?? "?"))"
    }
}

extension AppLanguage {
    var label: LocalizedStringKey {
        switch self {
        case .system: "Celle de l'Apple TV"
        case .fr: "Français"
        case .en: "English"
        }
    }
}

/// Saisie de la clé TMDB, vérifiée auprès de TMDB avant d'être gardée.
private struct TmdbKeySheet: View {
    @Environment(AppModel.self) private var model
    @Environment(\.dismiss) private var dismiss
    @State private var key = ""
    @State private var checking = false
    @State private var refused = false
    @State private var unreachable = false

    var body: some View {
        VStack(alignment: .leading, spacing: 32) {
            Text("Clé TMDB")
                .font(Theme.display(56))
            Text("Crée une clé gratuite (API v3) sur themoviedb.org, dans les paramètres de ton compte, rubrique API.")
                .font(Theme.body(28))
                .foregroundStyle(Theme.textMuted)
            TextField("Clé API v3", text: $key)
                .textInputAutocapitalization(.never)
                .autocorrectionDisabled()
                .frame(maxWidth: 1000)
            if refused || unreachable {
                Text(refused ? "TMDB refuse cette clé. Vérifie-la puis réessaie." : "Vérifie la connexion de l'Apple TV, puis réessaie.")
                    .font(Theme.body(26))
                    .foregroundStyle(Theme.accent)
            }
            HStack(spacing: 24) {
                Button {
                    Task { await save() }
                } label: {
                    if checking { ProgressView() } else { Text("Vérifier et enregistrer") }
                }
                .buttonStyle(PillButtonStyle())
                .disabled(key.trimmingCharacters(in: .whitespaces).isEmpty || checking)
                if model.tmdbKeySource == .user {
                    Button(removeLabel) {
                        model.saveTmdbKey("")
                        dismiss()
                    }
                    .buttonStyle(PillButtonStyle())
                }
            }
        }
        .padding(80)
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
        .background(Theme.background)
    }

    private var removeLabel: LocalizedStringKey {
        if Settings.embeddedTmdbKey != nil { return "Revenir à la clé de Movix" }
        return "Supprimer la clé"
    }

    private func save() async {
        checking = true
        refused = false
        unreachable = false
        defer { checking = false }
        let candidate = key.trimmingCharacters(in: .whitespacesAndNewlines)
        do {
            if try await model.api.validate(key: candidate) {
                model.saveTmdbKey(candidate)
                dismiss()
            } else {
                refused = true
            }
        } catch {
            unreachable = true
        }
    }
}

/// Saisie de la clé VIP, vérifiée par le serveur avant d'être gardée.
struct VipKeySheet: View {
    @Environment(AppModel.self) private var model
    @Environment(\.dismiss) private var dismiss
    @State private var key = ""
    @State private var checking = false
    @State private var result: VipSubmitResult?

    var body: some View {
        VStack(alignment: .leading, spacing: 32) {
            Text("Clé VIP")
                .font(Theme.display(56))
            Text("La clé VIP de ton compte Movix, telle qu'elle apparaît sur le site.")
                .font(Theme.body(28))
                .foregroundStyle(Theme.textMuted)
            TextField("Clé VIP", text: $key)
                .textInputAutocapitalization(.never)
                .autocorrectionDisabled()
                .frame(maxWidth: 1000)
            switch result {
            case .invalid?:
                Text("Le serveur ne reconnaît pas cette clé.")
                    .font(Theme.body(26))
                    .foregroundStyle(Theme.accent)
            case .network?:
                Text("Le serveur Movix ne répond pas. Réessaie dans un instant.")
                    .font(Theme.body(26))
                    .foregroundStyle(Theme.accent)
            default:
                EmptyView()
            }
            Button {
                Task { await submit() }
            } label: {
                if checking { ProgressView() } else { Text("Vérifier et enregistrer") }
            }
            .buttonStyle(PillButtonStyle())
            .disabled(key.trimmingCharacters(in: .whitespaces).isEmpty || checking)
        }
        .padding(80)
    }

    private func submit() async {
        checking = true
        defer { checking = false }
        let outcome = await model.submitVip(key)
        result = outcome
        if outcome == .ok { dismiss() }
    }
}
