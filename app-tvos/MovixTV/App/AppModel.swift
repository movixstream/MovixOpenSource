import Foundation
import Observation
import SwiftUI

/// Langue de l'appli et de TMDB.
nonisolated enum AppLanguage: String, CaseIterable, Sendable {
    case system, fr, en

    /// Langue effective : le français si la télé est en français, sinon l'anglais, comme le site.
    var resolved: AppLanguage {
        guard self == .system else { return self }
        return Locale.preferredLanguages.first?.hasPrefix("fr") == true ? .fr : .en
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
    static let profilePromptName = "movix_tv_profile_prompt"
    static let liveSoundDelaysName = "movix_tv_live_sound_delays"

    /// « Qui regarde ? » au lancement quand le compte a plusieurs profils (oui par défaut).
    static var profilePrompt: Bool {
        UserDefaults.standard.object(forKey: profilePromptName) as? Bool ?? true
    }

    /// Décalage du son réglé pour un serveur de chaîne, en secondes ; positif : le son arrive plus tard.
    static func liveSoundDelay(_ server: String) -> Double {
        UserDefaults.standard.dictionary(forKey: liveSoundDelaysName)?[server] as? Double ?? 0
    }

    static func setLiveSoundDelay(_ seconds: Double, _ server: String) {
        var all = UserDefaults.standard.dictionary(forKey: liveSoundDelaysName) ?? [:]
        all[server] = seconds == 0 ? nil : seconds
        UserDefaults.standard.set(all, forKey: liveSoundDelaysName)
    }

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
    let cineGraph: CineGraphLoader
    let accounts: AccountManager
    let sync: SyncManager
    /// Réglages qui suivent le profil relié.
    let settings: AccountSettings
    let movix: MovixApi
    let vip: VipManager
    let sources: SourceRepository
    let anime: AnimeSources
    let voltaflux: VoltaFluxClient
    let swiftflux: SwiftFluxClient
    /// Session réseau de l'appli (sous-titres, extraction).
    let session: URLSession
    let updates = UpdateChecker()
    /// Salon en cours (« Regarder ensemble »), et son invitation à l'écran.
    var party: WatchParty?
    var partyPanel = false
    /// Dernier salon, perdu avec le réseau : « Réessayer » le propose un moment.
    var partyLost: WatchParty?
    /// Version montrée par l'avis (`Overlay.update`).
    var updateShown: TvUpdateManifest?

    /// Change à chaque nouvelle clé ou langue : les écrans s'en servent pour recharger.
    private(set) var catalogRevision = 0
    private(set) var language: AppLanguage = Settings.language
    private(set) var tmdbKeySource: TmdbKeySource = Settings.tmdbKeySource

    init(store: LocalStore = .onDisk(), registry: RowRegistry = .bundled, session: URLSession = AppModel.makeSession()) {
        self.store = store
        self.registry = registry
        api = TmdbClient(session: session, keyProvider: { Settings.tmdbKey }, languageProvider: { Settings.language.tmdbCode })
        cineGraph = CineGraphLoader(api: api) { Settings.language.tmdbCode }
        #if DEBUG
        // Tests d'interface : part d'une télé sans code parental ni limite.
        if ProcessInfo.processInfo.environment["MOVIX_PARENTAL_RESET"] == "1" {
            for key in [ParentalLock.codeKey, ParentalLock.failuresKey, ParentalLock.blockedKey, AccountManager.kidLimitKey] {
                UserDefaults.standard.removeObject(forKey: key)
            }
        }
        #endif
        let accounts = AccountManager(api: AccountApi(session: session, hosts: ApiHostResolver()))
        self.accounts = accounts
        let tmdb = api
        let movix = MovixApi(session: session, hosts: accounts.api.hosts)
        self.movix = movix
        let catalog = Catalog(
            api: api,
            ages: ContentAges.onDisk { type, id in try await tmdb.age(type: type, id: id) },
            anime: AnimeCatalogue(api: movix),
            imdb: ImdbSuggestions(session: session),
            language: { Settings.language.tmdbCode },
            ageLimit: { await accounts.resolveAgeLimit() }
        )
        self.catalog = catalog
        sync = SyncManager(store: store, accounts: accounts)
        settings = AccountSettings(store: store) { PlaybackSettings.scope(accounts.account) }
        lastAgeLimit = accounts.ageLimit
        vip = VipManager(api: movix)
        let vodix = VodixSources(api: movix, session: session)
        anime = AnimeSources(api: movix) { try await catalog.details(type: $0, id: $1) }
        sources = SourceRepository(api: movix, vodix: { await vodix.load($0) }, anime: { [anime] in await anime.load($0) })
        voltaflux = VoltaFluxClient(api: movix)
        swiftflux = SwiftFluxClient(api: movix)
        self.session = session
        sync.onReceived = { [settings] in settings.received(empty: $0, pending: $1) }
        settings.onLanguage = { [weak self] in self?.useLanguage($0) }
        sync.onSynced = { [weak self] in self?.refreshContinue() }
        sync.onProfileVip = { [weak self] raw in self?.syncProfileVip(raw) }
        // La clé VIP appartient au compte : gardée, elle serait recopiée dans le suivant.
        sync.onSignedOut = { [weak self] in
            guard let self else { return }
            self.removedVip.save(nil)
            self.vip.clear()
            self.settings.forget()
        }
        vip.start()
        let proposals = accounts.api.hosts.proposals
        Task { [weak self] in
            for await domain in proposals {
                guard let self else { return }
                if !self.refusedDomains.contains(domain) { self.proposedDomain = domain }
            }
        }
    }

    // MARK: Adresse de Movix

    /// Adresse inconnue annoncée par la liste publique, à accepter ou non (`NewAddressPrompt`).
    private(set) var proposedDomain: String?
    /// Refusées jusqu'au prochain lancement : chaque appel en échec relance la recherche.
    @ObservationIgnored private var refusedDomains: Set<String> = []

    func refuseDomain() {
        if let proposedDomain { refusedDomains.insert(proposedDomain) }
        proposedDomain = nil
    }

    func acceptDomain(_ domain: String) async {
        proposedDomain = nil
        await accounts.api.hosts.trust(domain)
        await accounts.refreshSiteHost()
        sync.onForeground()
        await vip.refresh()
    }

    // MARK: Lecture

    /// Épisode que la fiche d'une série proposerait : celui à reprendre d'après l'historique, sinon le premier.
    func episodeToPlay(_ tvId: Int) async -> PlayRequest {
        let details = try? await catalog.details(type: .tv, id: tvId)
        if let details, details.animation, AnimeMode.onByDefault(tvId), let work = await anime.series(tvId) {
            let at = Library.resumeEpisode(store.values, tvId: tvId).flatMap { AnimeMode.resume(work, season: $0.season, episode: $0.episode) }
            let season = at?.season ?? AnimeMode.ranks(work).first ?? 1
            return PlayRequest(type: .tv, tmdbId: tvId, season: season,
                               episode: at?.episode ?? AnimeMode.episodes(work, season: season).first?.number ?? 1, anime: true)
        }
        let at = Library.resumeEpisode(store.values, tvId: tvId, counts: details?.episodeCounts ?? [:], lastAired: details?.lastAired)
        return PlayRequest(type: .tv, tmdbId: tvId, season: at?.season ?? details?.seasonNumbers.first ?? 1, episode: at?.episode ?? 1)
    }

    // MARK: VIP

    /// Clé supprimée sur la télé, tant que le profil l'a peut-être encore.
    @ObservationIgnored private let removedVip = KeychainVipStore(name: "removed")

    /// Clé tapée dans les réglages : vérifiée, puis rangée dans le profil pour tout le compte.
    func submitVip(_ raw: String) async -> VipSubmitResult {
        let result = await vip.submit(raw, typed: true)
        if result == .ok {
            removedVip.save(nil)
            await shareVip()
        }
        return result
    }

    /// Date de sortie à annoncer avant de lancer un titre pas encore sorti ; `nil` : sorti, ou date inconnue.
    func unreleased(_ request: PlayRequest) async -> String? {
        // La question ne doit jamais retenir la lecture longtemps.
        await SourceRepository.withTimeout(.seconds(4)) { [catalog = self.catalog, anime = self.anime] () -> String? in
            guard request.isTv else {
                return await ReleaseCalendar.releasing(try? catalog.details(type: .movie, id: request.tmdbId).item.releasedOn)
            }
            // Numéros d'anime-sama : les dates de TMDB seraient celles d'autres épisodes.
            if request.isAnimeMode { return nil }
            if request.anime == nil, await anime.startsInAnimeMode(request) { return nil }
            let list = try? await catalog.episodes(tvId: request.tmdbId, season: request.season ?? 1)
            let day = list?.first { $0.number == request.episode ?? 1 }?.airDate
            if let day, Airing.matters(day), let imdb = try? await catalog.details(type: .tv, id: request.tmdbId).imdbId,
               let instant = await SourceRepository.withTimeout(.milliseconds(1_500), {
                   await Airing.instant(imdb: imdb, season: request.season ?? 1, episode: request.episode ?? 1, day: day)
               }) ?? nil {
                return Airing.upcoming(instant)
            }
            return ReleaseCalendar.scheduled(day)
        } ?? nil
    }

    /// « Supprimer la clé » : retirée aussi du profil, comme sur le site, sinon la synchro suivante la ramène.
    func removeVip() async {
        // Gardée jusqu'à ce que le profil ne l'ait plus : sans réseau, le retrait est retenté à la synchro.
        if accounts.account != nil { removedVip.save(vip.state.key) }
        vip.clear()
        await eraseProfileVip()
    }

    private func eraseProfileVip() async {
        guard let account = accounts.account, removedVip.load() != nil else { return }
        try? await accounts.api.sync(token: account.token, userType: account.userType, userId: account.userId,
                                     profileId: account.profileId, ops: VipProfileRule.removeOps)
    }

    /// Clé VIP du profil (`access_code`), lue à chaque tirage ou changement de profil.
    private func syncProfileVip(_ raw: String?) {
        let key = VipProfileRule.profileKey(raw)
        // Le profil n'a plus la clé retirée : c'est fait.
        let removed = removedVip.load()
        if removed != nil, key != removed { removedVip.save(nil) }
        switch VipProfileRule.action(tv: vip.state, profileKey: key, removed: removed) {
        case .erase: Task { await eraseProfileVip() }
        case .importKey:
            let token = accounts.account?.token
            Task {
                guard token != nil, accounts.account?.token == token else { return }
                _ = await vip.submit(key ?? "")
            }
        case .share: Task { await shareVip() }
        case .none: break
        }
    }

    /// Range la clé de la télé dans le profil qui regarde ; le serveur la recopie dans les autres.
    private func shareVip() async {
        guard let account = accounts.account else { return }
        let ops = VipProfileRule.shareOps(vip.state)
        guard !ops.isEmpty else { return }
        try? await accounts.api.sync(token: account.token, userType: account.userType, userId: account.userId,
                                     profileId: account.profileId, ops: ops)
    }

    /// Une seule session pour toute l'appli ; cache HTTP sur disque pour les réponses TMDB.
    static func makeSession() -> URLSession {
        let config = URLSessionConfiguration.default
        config.timeoutIntervalForRequest = 15
        config.urlCache = URLCache(memoryCapacity: 8 << 20, diskCapacity: 64 << 20)
        config.httpAdditionalHeaders = ["Accept": "application/json"]
        #if DEBUG
        if DebugFakeTmdb.enabled { config.protocolClasses = [DebugFakeTmdb.self] + (config.protocolClasses ?? []) }
        DebugFakeAccount.install(into: config)
        #endif
        return URLSession(configuration: config)
    }

    func saveTmdbKey(_ key: String) {
        let trimmed = key.trimmingCharacters(in: .whitespacesAndNewlines)
        UserDefaults.standard.set(trimmed.isEmpty ? nil : trimmed, forKey: Settings.tmdbKeyName)
        tmdbKeySource = Settings.tmdbKeySource
        catalogRevision += 1
    }

    private(set) var profilePrompt = Settings.profilePrompt

    func setProfilePrompt(_ value: Bool) {
        UserDefaults.standard.set(value, forKey: Settings.profilePromptName)
        profilePrompt = value
    }

    // MARK: Accueil, rail, apparence

    @ObservationIgnored private var recommended: (key: String, at: Date, found: Recommendations)?

    /// Recommandations du profil ; `nil` sans compte relié, coupées dans ses réglages ou en panne.
    func recommendations() async -> Recommendations? {
        guard let account = accounts.account, Recommendations.enabled(store.values) else { return nil }
        let key = "\(account.profileId)|\(language.tmdbCode)"
        if let last = recommended, last.key == key, Date.now.timeIntervalSince(last.at) < Catalog.rowTTL { return last.found }
        guard let found = try? await accounts.api.recommendations(token: account.token, profileId: account.profileId, language: language.tmdbCode),
              accounts.account?.profileId == account.profileId else { return nil }
        recommended = (key, .now, found)
        return found
    }

    /// Change à chaque retrait de « Reprendre » (relit la liste des retraits).
    private var continueHiddenRevision = 0

    /// Rangées de l'accueil choisies dans les réglages.
    private(set) var homeRows = HomePrefs.rows()
    /// Entrées du rail cachées (jamais toutes, jamais Réglages).
    private(set) var railHidden = Section.railHidden()

    /// `nil` : disposition par défaut.
    func setHomeRows(_ rows: HomeRows?) {
        HomePrefs.saveRows(rows)
        homeRows = HomePrefs.rows()
    }

    /// Refusé (`false`) s'il ne resterait que Réglages.
    @discardableResult
    func setRailHidden(_ hidden: Set<Section>) -> Bool {
        let hideable = Set(Section.hideable)
        let next = hidden.intersection(hideable)
        guard next.count < hideable.count else { return false }
        HomePrefs.saveRailHidden(Set(next.map(\.prefName)))
        railHidden = next
        return true
    }

    var accent: AccentColor { Appearance.shared.accent }

    func setAccent(_ value: AccentColor) {
        Appearance.shared.setAccent(value)
    }

    @ObservationIgnored private var lastAgeLimit: Int?

    /// Compte relié, délié ou autre profil : si la restriction d'âge change,
    /// les écrans de titres se rechargent (rien de l'ancien profil ne reste).
    func accountChanged() {
        let limit = accounts.ageLimit
        guard limit != lastAgeLimit else { return }
        lastAgeLimit = limit
        // Un profil limité ne reste pas dans un salon avec des inconnus.
        if limit != 0 { party?.finish(.limited) }
        catalogRevision += 1
    }

    func setLanguage(_ value: AppLanguage) {
        UserDefaults.standard.set(value.rawValue, forKey: Settings.languageName)
        // « Langue de la télé » reste sur la télé : le compte garde la sienne.
        if value != .system { settings.save(FollowedSettings(language: value.rawValue)) }
        useLanguage(value)
    }

    private func useLanguage(_ value: AppLanguage) {
        language = value
        catalogRevision += 1
        serverContinue = nil
        refreshContinue()
    }

    // MARK: Bibliothèque locale

    @ObservationIgnored let shelfIndex = ShelfIndex()

    func isInWatchlist(_ item: MediaItem) -> Bool {
        isIn(.watchlist, item)
    }

    func toggleWatchlist(_ item: MediaItem) {
        store.set(Library.watchlistKey(item.type), Library.toggleWatchlist(store.values, item))
    }

    /// Rangée « Reprendre » lue sur le serveur pour un profil.
    private struct ServerContinue {
        var profileId: String
        var readAt: String
        var entries: [ContinueEntry]
    }

    private var serverContinue: ServerContinue?
    @ObservationIgnored private var continueTask: Task<Void, Never>?
    @ObservationIgnored private var continueRead: (profileId: String, at: Date)?
    /// Écart minimal entre deux lectures : la télé synchronise souvent pendant un film.
    private static let continueInterval: TimeInterval = 30

    /// Relit la rangée « Reprendre » du serveur : elle a l'historique et les
    /// retraits faits sur le site. En échec, la dernière bonne reste, sinon celle de la télé.
    func refreshContinue() {
        guard let account = accounts.account else { return }
        let same = continueRead?.profileId == account.profileId
        // Une lecture attend déjà pour ce profil : elle verra ce changement.
        if same, continueTask != nil { return }
        continueTask?.cancel()
        let last = same ? continueRead?.at ?? .distantPast : .distantPast
        let wait = max(0, Self.continueInterval - Date.now.timeIntervalSince(last))
        continueRead = (account.profileId, Date.now.addingTimeInterval(wait))
        continueTask = Task {
            if wait > 0 { try? await Task.sleep(for: .seconds(wait)) }
            guard !Task.isCancelled else { return }
            let readAt = Library.now()
            var entries: [ContinueEntry]?
            do {
                entries = try await accounts.api.continueWatching(token: account.token, profileId: account.profileId,
                                                                  language: language.tmdbCode)
            } catch {
                // Session supprimée sur le site : la télé se déconnecte sans attendre la synchro suivante.
                accounts.leaveIfRevoked(error, token: account.token)
            }
            guard !Task.isCancelled else { return }
            continueTask = nil
            guard let entries, accounts.account?.profileId == account.profileId else { return }
            serverContinue = ServerContinue(profileId: account.profileId, readAt: readAt, entries: entries)
        }
    }

    var continueWatching: [ContinueEntry] {
        _ = continueHiddenRevision
        let hidden = ContinueHidden.load(scope: PlaybackSettings.scope(accounts.account))
        let all = if let row = serverContinue, row.profileId == accounts.account?.profileId {
            Library.continueWatching(store.values, server: row.entries, readAt: row.readAt, pending: Set(sync.pendingKeys))
        } else {
            Library.continueWatching(store.values)
        }
        return all.compactMap { entry in
            guard entry.guessed else { return entry }
            // Pas encore vérifié, ou pas d'épisode suivant : rien plutôt qu'un numéro qui n'existe pas.
            return nextEpisodes[entry.key].flatMap { (next: NextEpisode?) -> ContinueEntry? in
                guard let next else { return nil }
                guard next.season != entry.season || next.episode != entry.episode else { return entry }
                var moved = entry
                (moved.season, moved.episode) = (next.season, next.episode)
                moved.key = Library.episodeProgressKey(entry.id, season: next.season, episode: next.episode)
                moved.meta = Library.watchMeta(store.values)[moved.key]
                return moved
            }
        }.filter { !ContinueHidden.isHidden($0, in: hidden) }
    }

    /// Titres « En cours », et ceux que la télé savait déjà vus en les lisant.
    struct InProgress {
        fileprivate var entries: [ContinueEntry]
        fileprivate var watched: Set<String>
    }

    /// Ceux du serveur, qui tient la règle ; sans compte ou sans réponse, ceux de la télé.
    func loadInProgress() async -> InProgress {
        var entries: [ContinueEntry]?
        if let account = accounts.account {
            // Ce qui vient d'être regardé compte.
            await sync.flush()
            do {
                entries = try await accounts.api.inProgress(token: account.token, profileId: account.profileId, language: language.tmdbCode)
            } catch {
                accounts.leaveIfRevoked(error, token: account.token)
            }
        }
        let found = entries ?? Library.started(store.values)
        return InProgress(entries: found, watched: Set(found.filter { Library.isWatched(store.values, $0.type, $0.id) }.map(\.mediaKey)))
    }

    /// Marqué « Vu » ou retiré depuis la lecture : le titre sort tout de suite de la liste.
    func stillInProgress(_ loaded: InProgress) -> [ContinueEntry] {
        _ = continueHiddenRevision
        let hidden = ContinueHidden.load(scope: PlaybackSettings.scope(accounts.account))
        return loaded.entries.filter { entry in
            (!Library.isWatched(store.values, entry.type, entry.id) || loaded.watched.contains(entry.mediaKey)) && !ContinueHidden.isHidden(entry, in: hidden)
        }
    }

    /// Ce que le compte dit d'un titre ; `nil` : sans compte, inconnu ou pas de réponse.
    func isInProgress(_ item: MediaItem) async -> Bool? {
        guard let account = accounts.account else { return nil }
        do {
            return try await accounts.api.isInProgress(token: account.token, profileId: account.profileId, type: item.type, id: item.id)
        } catch {
            accounts.leaveIfRevoked(error, token: account.token)
            return nil
        }
    }

    func canWatchlist(_ item: MediaItem, inProgress: Bool? = nil) -> Bool {
        Library.canWatchlist(store.values, item, inProgress: inProgress)
    }

    @ObservationIgnored private var alertDatesRead = Date.distantPast

    /// Dates des alertes relues, au plus une fois par heure : une sortie peut être repoussée après la pose de l'alerte.
    /// Faux sans réponse : une alerte passée est alors gardée, sa date a pu changer.
    func refreshAlertDates() async -> Bool {
        let keys = [Library.alertsKey, ReleaseAlerts.moviesKey]
        let items = Set(keys.flatMap { Library.alertMap(store[$0]).values.compactMap(ReleaseAlerts.key) }).sorted()
        guard !items.isEmpty, Date.now.timeIntervalSince(alertDatesRead) > 3600 else { return true }
        guard let dates = await movix.releaseDates(items) else { return false }
        alertDatesRead = .now
        for key in keys {
            if let moved = ReleaseAlerts.withDates(store[key], dates) { store.set(key, moved) }
        }
        return true
    }

    nonisolated struct NextEpisode: Equatable, Sendable { var season: Int, episode: Int }
    /// Suite réelle des épisodes finis sur la télé, d'après la fiche ; valeur `nil` : aucune.
    private var nextEpisodes: [String: NextEpisode?] = [:]

    /// Suites encore à vérifier.
    var unverifiedNext: [ContinueEntry] {
        Library.continueWatching(store.values).filter { $0.guessed && nextEpisodes[$0.key] == nil }
    }

    /// Cherche l'épisode qui suit vraiment : même règle que le bouton de la fiche.
    func verifyNext() async {
        for entry in unverifiedNext {
            guard let season = entry.season, let episode = entry.episode,
                  let details = try? await catalog.details(type: .tv, id: entry.id) else { continue }
            guard !Task.isCancelled else { return }
            // Numéros d'anime-sama : la fiche TMDB ne les connaît pas.
            if details.animation, AnimeMode.onByDefault(entry.id) || details.episodeCounts.isEmpty {
                nextEpisodes.updateValue(NextEpisode(season: season, episode: episode), forKey: entry.key)
                continue
            }
            let next = Library.nextEpisode(details.episodeCounts, lastAired: details.lastAired, season: season, episode: episode - 1)
            nextEpisodes.updateValue(next.map { NextEpisode(season: $0.season, episode: $0.episode) }, forKey: entry.key)
        }
    }

    /// Retire le titre de « Reprendre » sur la télé, et sur le site pour un compte relié.
    func hideFromContinue(_ entry: ContinueEntry) {
        let account = accounts.account
        ContinueHidden.hide(entry.mediaKey, scope: PlaybackSettings.scope(account))
        continueHiddenRevision += 1
        Task {
            await publishTopShelf()
            guard let account else { return }
            try? await accounts.api.hideContinue(token: account.token, profileId: account.profileId,
                                                 type: entry.type, id: entry.id)
        }
    }

    var watchlist: [WatchlistEntry] {
        (Library.watchlist(store.values, .movie) + Library.watchlist(store.values, .tv))
            .sorted { $0.addedAt > $1.addedAt }
    }
}
