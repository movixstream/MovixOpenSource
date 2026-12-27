import Foundation
import Observation
import SwiftUI

/// Langue de l'appli et de TMDB.
nonisolated enum AppLanguage: String, CaseIterable, Sendable {
    case system, fr, en

    /// Langue effective : celle de la télé si elle est anglaise, sinon le français.
    var resolved: AppLanguage {
        guard self == .system else { return self }
        return Locale.preferredLanguages.first?.hasPrefix("en") == true ? .en : .fr
    }

    var tmdbCode: String { resolved == .en ? "en-US" : "fr-FR" }
    var locale: Locale { Locale(identifier: resolved == .en ? "en" : "fr") }
}

/// D'où vient la clé TMDB utilisée.
nonisolated enum TmdbKeySource: Sendable {
    /// Saisie dans les réglages : prioritaire.
    case user
    /// Clé du site, intégrée au build (`scripts/embed-tmdb-key.sh`), comme sur Android TV.
    case embedded
    case none
}

/// Réglages courts, dans UserDefaults : plus durables que le cache, et petits.
nonisolated enum Settings {
    static let tmdbKeyName = "movix_tv_tmdb_key"
    static let languageName = "movix_tv_language"

    static var userTmdbKey: String? {
        UserDefaults.standard.string(forKey: tmdbKeyName).flatMap { $0.isEmpty ? nil : $0 }
    }

    /// Clé du site intégrée au build, absente si le build n'en avait pas.
    static var embeddedTmdbKey: String? {
        (Bundle.main.object(forInfoDictionaryKey: "MovixTMDBKey") as? String).flatMap { $0.isEmpty ? nil : $0 }
    }

    static var tmdbKeySource: TmdbKeySource {
        if userTmdbKey != nil { return .user }
        return tmdbKey != nil ? .embedded : .none
    }

    static var tmdbKey: String? {
        if let key = userTmdbKey { return key }
        #if DEBUG
        // Développement : `SIMCTL_CHILD_MOVIX_TMDB_KEY=… xcrun simctl launch …`, jamais dans le dépôt.
        if let key = ProcessInfo.processInfo.environment["MOVIX_TMDB_KEY"], !key.isEmpty { return key }
        #endif
        if let key = embeddedTmdbKey { return key }
        #if DEBUG
        if DebugFakeTmdb.enabled { return "fake" }
        #endif
        return nil
    }

    static var language: AppLanguage {
        UserDefaults.standard.string(forKey: languageName).flatMap(AppLanguage.init(rawValue:)) ?? .system
    }
}

/// Services partagés par les écrans.
@Observable
final class AppModel {
    let store: LocalStore
    let registry: RowRegistry
    let api: TmdbClient
    let catalog: Catalog

    /// Change à chaque nouvelle clé ou langue : les écrans s'en servent pour recharger.
    private(set) var catalogRevision = 0
    private(set) var language: AppLanguage = Settings.language
    private(set) var tmdbKeySource: TmdbKeySource = Settings.tmdbKeySource

    init(store: LocalStore = .onDisk(), registry: RowRegistry = .bundled, session: URLSession = AppModel.makeSession()) {
        self.store = store
        self.registry = registry
        api = TmdbClient(session: session, keyProvider: { Settings.tmdbKey }, languageProvider: { Settings.language.tmdbCode })
        catalog = Catalog(api: api, language: { Settings.language.tmdbCode })
    }

    /// Une seule session pour toute l'appli ; cache HTTP sur disque pour les réponses TMDB.
    static func makeSession() -> URLSession {
        let config = URLSessionConfiguration.default
        config.timeoutIntervalForRequest = 15
        config.urlCache = URLCache(memoryCapacity: 8 << 20, diskCapacity: 64 << 20)
        config.httpAdditionalHeaders = ["Accept": "application/json"]
        #if DEBUG
        if DebugFakeTmdb.enabled { config.protocolClasses = [DebugFakeTmdb.self] + (config.protocolClasses ?? []) }
        #endif
        return URLSession(configuration: config)
    }

    func saveTmdbKey(_ key: String) {
        let trimmed = key.trimmingCharacters(in: .whitespacesAndNewlines)
        UserDefaults.standard.set(trimmed.isEmpty ? nil : trimmed, forKey: Settings.tmdbKeyName)
        tmdbKeySource = Settings.tmdbKeySource
        catalogRevision += 1
    }

    func setLanguage(_ value: AppLanguage) {
        UserDefaults.standard.set(value.rawValue, forKey: Settings.languageName)
        language = value
        catalogRevision += 1
    }

    // MARK: Bibliothèque locale

    func isInWatchlist(_ item: MediaItem) -> Bool {
        Library.isInWatchlist(store.values, item)
    }

    func toggleWatchlist(_ item: MediaItem) {
        store.set(Library.watchlistKey(item.type), Library.toggleWatchlist(store.values, item))
    }

    var continueWatching: [ContinueEntry] {
        Array(Library.continueWatching(store.values).prefix(20))
    }

    var watchlist: [WatchlistEntry] {
        (Library.watchlist(store.values, .movie) + Library.watchlist(store.values, .tv))
            .sorted { $0.addedAt > $1.addedAt }
    }
}
