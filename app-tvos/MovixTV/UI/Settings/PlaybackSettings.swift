import SwiftUI

/// Réglages « Lecture » : enchaînement des épisodes, puis préférences du
/// profil relié (ou de la télé sans compte) : audio, version, sous-titres.
struct PlaybackSettingsView: View {
    @Environment(AppModel.self) private var model
    @State private var autoplay = PlaybackSettings.autoplayNext()
    @State private var prefs = PlaybackPrefs()

    private var scope: String? { PlaybackSettings.scope(model.accounts.account) }

    var body: some View {
        VStack(alignment: .leading, spacing: 32) {
            block("Enchaîner l'épisode suivant", "À la fin d'un épisode, le suivant démarre tout seul.") {
                yesNo(autoplay) { on in
                    autoplay = on
                    PlaybackSettings.setAutoplayNext(on)
                }
            }
            SpoilerSettings()
            if let account = model.accounts.account {
                note("Préférences ci-dessous propres au profil \(account.profileName) sur cette télé.")
            } else {
                note("Préférences ci-dessous propres à cette télé.")
            }
            block("Langue audio", "Piste choisie d'office quand la source en propose plusieurs.") {
                ForEach(Self.languages(including: prefs.audio), id: \.self) { code in
                    pill(Text(verbatim: Self.languageName(code)), selected: prefs.audio == code) { save(prefs.with(audio: code)) }
                }
            }
            block("Version préférée", "Pour choisir la source au lancement d'un film ou d'un épisode.") {
                ForEach([Lang.vf, .vostfr, .vo], id: \.self) { version in
                    pill(Text(verbatim: version.rawValue), selected: prefs.preferredVersion == version) { save(prefs.with(version: version)) }
                }
            }
            VStack(alignment: .leading, spacing: 16) {
                title("Sous-titres", "Selon la version : Auto ouvre le français pour une VOSTFR ou une VO.")
                subtitleRow(.vo, label: "En VO")
                subtitleRow(.vostfr, label: "En VOSTFR")
                subtitleRow(.vf, label: "En VF")
            }
            block("Retenir mes derniers choix", "Sous-titres, langue audio et version choisis pendant la lecture deviennent les préférences.") {
                yesNo(prefs.remember) { on in
                    var next = prefs
                    next.remember = on
                    save(next)
                }
            }
            Button { save(PlaybackPrefs()) } label: { Text("Rétablir les préférences par défaut") }
                .buttonStyle(PillButtonStyle())
            block("DNS chiffré 1.1.1.1", EncryptedDns.shared.summary) {
                yesNo(EncryptedDns.shared.wanted) { EncryptedDns.shared.setWanted($0) }
            }
        }
        .onAppear { prefs = PlaybackSettings.prefs(scope: scope) }
        // Autre profil choisi : ses préférences.
        .onChange(of: scope) { prefs = PlaybackSettings.prefs(scope: scope) }
    }

    private func save(_ next: PlaybackPrefs) {
        prefs = next
        PlaybackSettings.save(next, scope: scope)
    }

    private func subtitleRow(_ version: Lang, label: LocalizedStringKey) -> some View {
        let current = prefs.subtitles(for: version)
        return HStack(spacing: 16) {
            Text(label)
                .font(Theme.body(26))
                .foregroundStyle(Theme.textMuted)
                .frame(width: 200, alignment: .leading)
            pill(Text("Auto"), selected: current == nil) { save(prefs.withSubtitles(version, nil)) }
            pill(Text("Désactivés"), selected: current == PlaybackPrefs.off) { save(prefs.withSubtitles(version, PlaybackPrefs.off)) }
            ForEach(Self.languages(including: current), id: \.self) { code in
                pill(Text(verbatim: Self.languageName(code)), selected: current == code) { save(prefs.withSubtitles(version, code)) }
            }
        }
        .focusSection()
    }

    // MARK: Éléments

    private func block<Content: View>(_ name: LocalizedStringKey, _ body: LocalizedStringKey,
                                      @ViewBuilder content: () -> Content) -> some View {
        VStack(alignment: .leading, spacing: 16) {
            title(name, body)
            HStack(spacing: 16) { content() }
                .focusSection()
        }
    }

    private func title(_ name: LocalizedStringKey, _ body: LocalizedStringKey) -> some View {
        VStack(alignment: .leading, spacing: 6) {
            Text(name)
                .font(Theme.body(30, weight: .semibold))
                .foregroundStyle(Theme.text)
            Text(body)
                .font(Theme.body(24))
                .foregroundStyle(Theme.textMuted)
                .frame(maxWidth: 1100, alignment: .leading)
        }
    }

    private func note(_ text: LocalizedStringKey) -> some View {
        Text(text)
            .font(Theme.body(24))
            .foregroundStyle(Theme.textMuted)
    }

    private func pill(_ label: Text, selected: Bool, action: @escaping () -> Void) -> some View {
        Button(action: action) { label }
            .buttonStyle(PillButtonStyle(selected: selected))
    }

    private func yesNo(_ value: Bool, set: @escaping (Bool) -> Void) -> some View {
        Group {
            pill(Text("Oui"), selected: value) { set(true) }
            pill(Text("Non"), selected: !value) { set(false) }
        }
    }

    /// Français, anglais, et la langue retenue si c'en est une autre (choisie dans le lecteur).
    static func languages(including current: String?) -> [String] {
        var list = ["fr", "en"]
        if let current, current != PlaybackPrefs.off, !list.contains(current) { list.append(current) }
        return list
    }

    static func languageName(_ code: String) -> String {
        L10n.locale.localizedString(forLanguageCode: code)?.capitalized(with: L10n.locale) ?? code.uppercased()
    }
}
