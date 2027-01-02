import Foundation
import Testing
@testable import MovixTV

/// Réglages qui suivent le compte. Cas communs : `tests/fixtures/reglages.json`.
@MainActor
struct FollowedSettingsTests {
    private func cases(_ group: String) throws -> [[String: Any]] {
        let root = URL(filePath: #filePath).deletingLastPathComponent().deletingLastPathComponent().deletingLastPathComponent()
        let data = try Data(contentsOf: root.appending(path: "tests/fixtures/reglages.json"))
        return try #require((JSONSerialization.jsonObject(with: data) as? [String: Any])?[group] as? [[String: Any]])
    }

    /// Le compte garde des textes : un objet du cas y est écrit en JSON.
    private func account(_ value: Any?) throws -> [String: String] {
        try (value as? [String: Any] ?? [:]).mapValues { value in
            if let text = value as? String { return text }
            return try String(decoding: JSONSerialization.data(withJSONObject: value), as: UTF8.self)
        }
    }

    private func settings(_ value: Any?) throws -> FollowedSettings {
        try JSONDecoder().decode(FollowedSettings.self, from: JSONSerialization.data(withJSONObject: value ?? [:]))
    }

    /// Textes comparés tels quels, objets comparés par leur contenu.
    private func same(_ got: [String: String], _ expected: Any?) throws -> Bool {
        let expected = expected as? [String: Any] ?? [:]
        guard Set(got.keys) == Set(expected.keys) else { return false }
        return try got.allSatisfy { key, text in
            guard let object = expected[key] as? NSDictionary else { return expected[key] as? String == text }
            return try object.isEqual(JSONSerialization.jsonObject(with: Data(text.utf8)))
        }
    }

    @Test func sharedReads() throws {
        for c in try cases("read") {
            #expect(try FollowedSettings.read(account(c["account"])) == settings(c["tv"]), "\(c["name"] ?? "")")
        }
    }

    @Test func sharedWrites() throws {
        for c in try cases("write") {
            let got = try FollowedSettings.write(account(c["account"]), settings(c["change"]))
            #expect(try same(got, c["after"]), "\(c["name"] ?? "") : \(got)")
        }
    }

    @Test func sharedFirstSyncs() throws {
        for c in try cases("first") {
            let got = try FollowedSettings.first(account(c["account"]), tv: settings(c["tv"]), pending: Set(c["pending"] as? [String] ?? []))
            #expect(try same(got, c["after"]), "\(c["name"] ?? "") : \(got)")
        }
    }

    // MARK: Télé reliée

    private func defaults() -> UserDefaults {
        let name = "followed-\(UUID().uuidString)"
        let defaults = UserDefaults(suiteName: name)!
        defaults.removePersistentDomain(forName: name)
        return defaults
    }

    @Test func accountReachesTheTvAndTheTvReachesTheAccount() {
        let store = LocalStore(fileURL: nil), defaults = defaults()
        let settings = AccountSettings(store: store, defaults: defaults) { "u_1" }
        var language: AppLanguage?
        settings.onLanguage = { language = $0 }
        store.setAll(["user_language": "en", "playerAutoNextEpisodePref": "false", "watchPartyNickname": "Léa"], notify: false)
        settings.received(empty: false, pending: [])
        #expect(language == .en && !PlaybackSettings.autoplayNext(defaults: defaults))
        #expect(defaults.string(forKey: PartyName.key) == "Léa")

        settings.save(PlaybackSettings.prefs(scope: "u_1", defaults: defaults).with(quality: .best))
        #expect(FollowedSettings.read(store.values).quality == "best")
        // Effacé sur le site une fois suivi : la valeur d'origine revient.
        store.set("playerAutoNextEpisodePref", nil)
        settings.received(empty: false, pending: [])
        #expect(PlaybackSettings.autoplayNext(defaults: defaults))
    }

    @Test func tvLanguageStaysOnTheTv() {
        let store = LocalStore(fileURL: nil), defaults = defaults()
        defaults.set(AppLanguage.system.rawValue, forKey: Settings.languageName)
        let settings = AccountSettings(store: store, defaults: defaults) { "u_1" }
        store.setAll(["user_language": "en"], notify: false)
        settings.received(empty: false, pending: [])
        #expect(defaults.string(forKey: Settings.languageName) == AppLanguage.system.rawValue)
        #expect(store["user_language"] == "en")
    }

    /// Le choix fait sur la télé part au premier compte ; les réglages d'un profil ne passent pas au suivant.
    @Test func anotherProfileStartsFromTheTvChoices() {
        let store = LocalStore(fileURL: nil), defaults = defaults()
        PlaybackSettings.setAutoplayNext(false, defaults: defaults)
        var scope = "u_1"
        let settings = AccountSettings(store: store, defaults: defaults) { scope }
        store.setAll(["watchPartyNickname": "Léa"], notify: false)
        settings.received(empty: false, pending: [])
        #expect(store["playerAutoNextEpisodePref"] == "false")

        scope = "u_2"
        store.setAll(["watchPartyNickname": nil, "playerAutoNextEpisodePref": nil, "watchlist_tv": "[]"], notify: false)
        settings.received(empty: false, pending: [])
        #expect(store["watchPartyNickname"] == nil && store["playerAutoNextEpisodePref"] == "false")
    }

    /// Un profil entièrement vide passe pour une panne : rien n'y est envoyé, et la télé garde ses choix.
    @Test func emptyProfileIsNotFilled() {
        let store = LocalStore(fileURL: nil), defaults = defaults()
        PlaybackSettings.setAutoplayNext(false, defaults: defaults)
        let settings = AccountSettings(store: store, defaults: defaults) { "u_1" }
        settings.received(empty: true, pending: [])
        #expect(store["playerAutoNextEpisodePref"] == nil && !PlaybackSettings.autoplayNext(defaults: defaults))
    }

    /// Le nom d'un compte quitté n'arrive jamais dans le suivant.
    @Test func partyNameDoesNotReachTheNextAccount() {
        let store = LocalStore(fileURL: nil), defaults = defaults()
        var scope: String? = "u_1"
        let settings = AccountSettings(store: store, defaults: defaults) { scope }
        store.setAll(["watchPartyNickname": "Léa"], notify: false)
        settings.received(empty: false, pending: [])
        #expect(defaults.string(forKey: PartyName.key) == "Léa")
        scope = nil
        settings.forget()
        #expect(defaults.string(forKey: PartyName.key) == nil)

        scope = "u_2"
        store.setAll(["watchPartyNickname": nil, "watchlist_tv": "[]"], notify: false)
        settings.received(empty: false, pending: [])
        #expect(store["watchPartyNickname"] == nil && defaults.string(forKey: PartyName.key) == nil)
    }

    @Test func leavingTheAccountKeepsTheLastSettings() {
        let store = LocalStore(fileURL: nil), defaults = defaults()
        var scope: String? = "u_1"
        let settings = AccountSettings(store: store, defaults: defaults) { scope }
        store.setAll(["playerAutoNextEpisodePref": "false"], notify: false)
        settings.received(empty: false, pending: [])
        settings.save(PlaybackPrefs().with(quality: .lowest))
        scope = nil
        settings.forget()
        #expect(!PlaybackSettings.autoplayNext(defaults: defaults))
        #expect(PlaybackSettings.prefs(scope: nil, defaults: defaults).quality == .lowest)
    }
}
