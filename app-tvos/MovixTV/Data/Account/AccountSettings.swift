import Foundation

/// Relie les réglages de la télé (UserDefaults, lus partout dans l'appli) à ceux du profil relié,
/// que la synchronisation garde dans la bibliothèque (`FollowedSettings`).
final class AccountSettings {
    private let store: LocalStore
    private let defaults: UserDefaults
    /// Profil relié (`PlaybackSettings.scope`) ; `nil` sans compte.
    private let scope: () -> String?
    /// Langue changée par le compte.
    var onLanguage: ((AppLanguage) -> Void)?
    /// Dernier profil suivi, pour garder ses choix quand on quitte le compte.
    private var followed: String?

    /// Profils dont la première synchronisation est faite : ce que le compte n'a pas vaut alors l'origine.
    static let settledKey = "movix_tv_settings_followed"
    /// Choix faits sur la télé avant de suivre un compte : un autre profil part d'eux, pas de ceux du précédent.
    static let deviceKey = "movix_tv_settings_device"

    init(store: LocalStore, defaults: UserDefaults = .standard, scope: @escaping () -> String?) {
        self.store = store
        self.defaults = defaults
        self.scope = scope
        followed = scope()
    }

    /// Réglage changé sur la télé : porté au compte, qui l'envoie.
    func save(_ change: FollowedSettings) {
        guard scope() != nil else { return }
        store.setAll(FollowedSettings.write(store.values, change))
    }

    /// Préférences de lecture ; la version et la qualité suivent le compte.
    func save(_ prefs: PlaybackPrefs) {
        let now = PlaybackSettings.prefs(scope: scope(), defaults: defaults)
        PlaybackSettings.save(prefs, scope: scope(), defaults: defaults)
        save(FollowedSettings(quality: prefs.quality == now.quality ? nil : prefs.quality.rawValue,
                              version: prefs.version == now.version ? nil : prefs.version))
    }

    /// Profil reçu du serveur, déjà rangé dans la bibliothèque. `empty` : sans aucune donnée,
    /// peut-être une panne ; `pending` : clés pas encore envoyées avant cette réception.
    func received(empty: Bool, pending: Set<String>) {
        guard let scope = scope() else { return }
        followed = scope
        let device = device()
        var settled = defaults.stringArray(forKey: Self.settledKey) ?? []
        if !empty, !settled.contains(scope) {
            var tv = device
            let own = PlaybackSettings.prefs(scope: scope, defaults: defaults)
            (tv.quality, tv.version) = (own.quality.rawValue, own.version)
            settled.append(scope)
            defaults.set(settled, forKey: Self.settledKey)
            store.setAll(FollowedSettings.first(store.values, tv: tv, pending: pending))
        }
        apply(FollowedSettings.read(store.values), otherwise: settled.contains(scope) ? FollowedSettings() : device, scope: scope)
    }

    /// Compte quitté : ses derniers réglages restent ceux de la télé, sauf le nom, qui désigne la personne :
    /// gardé, il partirait dans le compte suivant.
    func forget() {
        if defaults.data(forKey: Self.deviceKey) != nil { defaults.set(device().partyName, forKey: PartyName.key) }
        defaults.removeObject(forKey: Self.deviceKey)
        guard let followed else { return }
        self.followed = nil
        // Relié de nouveau, le compte reprend ce qui aura été réglé ici entre-temps.
        defaults.set((defaults.stringArray(forKey: Self.settledKey) ?? []).filter { $0 != followed }, forKey: Self.settledKey)
        let last = PlaybackSettings.prefs(scope: followed, defaults: defaults)
        var own = PlaybackSettings.prefs(scope: nil, defaults: defaults)
        (own.quality, own.version) = (last.quality, last.version)
        PlaybackSettings.save(own, scope: nil, defaults: defaults)
    }

    private func device() -> FollowedSettings {
        if let data = defaults.data(forKey: Self.deviceKey), let saved = try? JSONDecoder().decode(FollowedSettings.self, from: data) { return saved }
        let language = defaults.string(forKey: Settings.languageName)
        let now = FollowedSettings(
            language: language == "fr" || language == "en" ? language : nil,
            autoplay: PlaybackSettings.autoplayNext(defaults: defaults),
            subtitles: SubtitleStyle.load(defaults),
            partyName: defaults.string(forKey: PartyName.key)
        )
        defaults.set(try? JSONEncoder().encode(now), forKey: Self.deviceKey)
        return now
    }

    private func apply(_ account: FollowedSettings, otherwise base: FollowedSettings, scope: String) {
        PlaybackSettings.setAutoplayNext(account.autoplay ?? base.autoplay ?? true, defaults: defaults)
        SubtitleStyle.save(account.subtitles ?? base.subtitles ?? SubtitleStyle(), defaults)
        defaults.set(account.partyName ?? base.partyName, forKey: PartyName.key)

        let now = PlaybackSettings.prefs(scope: scope, defaults: defaults)
        var next = now
        if let quality = account.quality.flatMap(SourceQuality.init) { next.quality = quality }
        // « VO » n'existe pas sur le site : choisie ici, elle reste.
        if let version = account.version, now.version != Lang.vo.rawValue { next.version = version }
        if next != now { PlaybackSettings.save(next, scope: scope, defaults: defaults) }

        // « Langue de la télé », choisie ici, reste sur la télé.
        guard defaults.string(forKey: Settings.languageName) != AppLanguage.system.rawValue else { return }
        let language = (account.language ?? base.language).flatMap(AppLanguage.init)
        guard language?.rawValue != defaults.string(forKey: Settings.languageName) else { return }
        defaults.set(language?.rawValue, forKey: Settings.languageName)
        onLanguage?(language ?? .system)
    }
}

/// Nom choisi dans un salon.
nonisolated enum PartyName {
    static let key = "movix_party_name"
}
