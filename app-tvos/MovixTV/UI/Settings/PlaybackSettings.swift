import SwiftUI

/// Réglages « Lecture » : enchaînement des épisodes, puis préférences du
/// profil relié (ou de la télé sans compte) : audio, version, sous-titres.
struct PlaybackSettingsView: View {
    @Environment(AppModel.self) private var model
    @State private var autoplay = PlaybackSettings.autoplayNext()
    @State private var prefs = PlaybackPrefs()
    @State private var maxQuality = PlaybackSettings.maxQuality()

    @State private var confirmingReset = false

    private var scope: String? { PlaybackSettings.scope(model.accounts.account) }

    var body: some View {
        VStack(alignment: .leading, spacing: 16) {
            SettingsToggle(title: Text("Enchaîner l'épisode suivant"),
                           detail: "À la fin d'un épisode, le suivant démarre tout seul.", isOn: autoplay) {
                autoplay.toggle()
                PlaybackSettings.setAutoplayNext(autoplay)
                model.settings.save(FollowedSettings(autoplay: autoplay))
            }
            SpoilerSettings()
            if let account = model.accounts.account {
                heading("Propres au profil \(account.profileName).")
            } else {
                heading("Propres à cette télé.")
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
            block("Choix de la source au lancement", "Meilleure et Plus basse mesurent d'abord les sources de la version préférée.") {
                pill(Text("Auto"), selected: prefs.quality == .auto) { save(prefs.with(quality: .auto)) }
                pill(Text("Meilleure qualité"), selected: prefs.quality == .best) { save(prefs.with(quality: .best)) }
                pill(Text("Plus basse qualité"), selected: prefs.quality == .lowest) { save(prefs.with(quality: .lowest)) }
            }
            block("Qualité maximale", "Sur cette télé, pour tous les profils. Une image plus grande n'est lancée que s'il n'y a rien d'autre dans la version préférée.") {
                ForEach(PlaybackSettings.maxQualities, id: \.self) { height in
                    pill(height == 0 ? Text("Sans limite") : Text(verbatim: "\(height)p"), selected: maxQuality == height) {
                        maxQuality = height
                        PlaybackSettings.setMaxQuality(height)
                    }
                }
            }
            SettingsBlock(title: "Sous-titres", detail: "Selon la version : Auto ouvre le français pour une VOSTFR ou une VO.") {
                subtitleRow(.vo, label: "En VO")
                subtitleRow(.vostfr, label: "En VOSTFR")
                subtitleRow(.vf, label: "En VF")
            }
            SettingsToggle(title: Text("Retenir mes derniers choix"),
                           detail: "Sous-titres, langue audio et version choisis pendant la lecture deviennent les préférences.",
                           isOn: prefs.remember) {
                var next = prefs
                next.remember.toggle()
                save(next)
            }
            Button { confirmingReset = true } label: { Text("Rétablir les préférences par défaut") }
                .buttonStyle(PillButtonStyle())
            SettingsToggle(title: Text("DNS chiffré 1.1.1.1"), detail: EncryptedDns.shared.summary, isOn: EncryptedDns.shared.wanted) {
                EncryptedDns.shared.setWanted(!EncryptedDns.shared.wanted)
            }
        }
        .dialog("Rétablir les préférences de lecture ?",
                message: "Audio, version, qualité et sous-titres reviennent aux choix de départ pour ce profil.",
                isPresented: $confirmingReset,
                actions: [
                    DialogAction(label: "Annuler"),
                    DialogAction(label: "Rétablir") { save(PlaybackPrefs()) },
                ])
        .onAppear { prefs = PlaybackSettings.prefs(scope: scope) }
        // Autre profil choisi : ses préférences.
        .onChange(of: scope) { prefs = PlaybackSettings.prefs(scope: scope) }
    }

    private func save(_ next: PlaybackPrefs) {
        prefs = next
        model.settings.save(next)
    }

    private func subtitleRow(_ version: Lang, label: LocalizedStringKey) -> some View {
        let current = prefs.subtitles(for: version)
        return SettingsChoiceRow(label: label) {
            pill(Text("Auto"), selected: current == nil) { save(prefs.withSubtitles(version, nil)) }
            pill(Text("Désactivés"), selected: current == PlaybackPrefs.off) { save(prefs.withSubtitles(version, PlaybackPrefs.off)) }
            ForEach(Self.languages(including: current), id: \.self) { code in
                pill(Text(verbatim: Self.languageName(code)), selected: current == code) { save(prefs.withSubtitles(version, code)) }
            }
        }
    }

    // MARK: Éléments

    private func block<Content: View>(_ name: LocalizedStringKey, _ body: LocalizedStringKey,
                                      @ViewBuilder content: () -> Content) -> some View {
        SettingsBlock(title: name, detail: body) {
            SettingsChoiceRow { content() }
        }
    }

    private func heading(_ detail: LocalizedStringKey) -> some View {
        SettingsHeading(title: "Préférences de lecture", detail: detail).padding(.top, 20).padding(.bottom, 8)
    }

    private func pill(_ label: Text, selected: Bool, action: @escaping () -> Void) -> some View {
        SettingsChoice(label: label, selected: selected, action: action)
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
