import Foundation
import Network
import os
import UIKit

/// Synchronisation télé ↔ site (reprise, historique, Ma liste, épisodes vus),
/// comme `SyncManager.kt` d'Android TV :
///
/// - chaque écriture locale d'une clé synchronisée entre dans une file, gardée
///   avec la bibliothèque, envoyée 5 s après la dernière écriture et tout de
///   suite quand l'appli passe en arrière-plan ;
/// - le profil est tiré au lancement, au retour au premier plan (au plus toutes
///   les 30 s) et toutes les 5 min, puis fusionné par `SyncMerge` ;
/// - un 401 du serveur (session supprimée depuis le site) déconnecte la télé.
///
/// Si tvOS vide le cache, la bibliothèque et la file disparaissent ensemble :
/// le tirage suivant rapatrie tout du compte, rien n'est effacé sur le serveur.
final class SyncManager {
    private let store: LocalStore
    private let accounts: AccountManager
    private let log = Logger(subsystem: "com.movix.tvos", category: "sync")

    private var outbox: [String]
    /// Dernière valeur connue du serveur pour chaque clé de `outbox` (absente : aucune).
    private var base: [String: String]
    private var flushTask: Task<Void, Never>?
    private var periodicTask: Task<Void, Never>?
    private var retryTask: Task<Void, Never>?
    private let network = NWPathMonitor()
    private var lastPullAt: Date?
    /// Envois réussis : un tirage commencé avant l'un d'eux est à refaire.
    private var flushCount = 0
    /// Clé VIP du profil (`access_code` brut) après chaque tirage ou changement de profil.
    var onProfileVip: ((String?) -> Void)?
    /// Profil rangé dans la bibliothèque : vide ou non, et les clés qui attendaient déjà leur envoi.
    var onReceived: ((_ empty: Bool, _ pending: Set<String>) -> Void)?
    /// Télé et serveur viennent de se parler : la rangée « Reprendre » du serveur a pu changer.
    var onSynced: (() -> Void)?
    /// Compte quitté, bibliothèque déjà effacée.
    var onSignedOut: (() -> Void)?
    /// Dernière opération en cours : fusion, envoi et changement de profil passent un par un.
    private var tail: Task<Void, Never>?

    static let pullThrottle: TimeInterval = 30
    static let flushDelay: Duration = .seconds(5)
    static let periodicPull: Duration = .seconds(300)
    /// Envoi raté : nouvel essai, comme sur le site.
    static let retryDelay: Duration = .seconds(60)
    /// Attente au plus avant de se déconnecter quand même.
    static let signOutFlush: Duration = .seconds(15)
    static let profilesRefresh: Duration = .seconds(60)

    init(store: LocalStore, accounts: AccountManager) {
        self.store = store
        self.accounts = accounts
        outbox = Self.decodeOutbox(store[TvKeys.syncOutbox])
        base = store[TvKeys.syncBase].flatMap { try? JSONDecoder().decode([String: String].self, from: Data($0.utf8)) } ?? [:]
        store.onWrite = { [weak self] before in self?.markDirty(before) }
        accounts.onSignedOut = { [weak self] in self?.forget() }
        // Télé reliée avant que le propriétaire ne soit gardé, ou cache vidé par tvOS.
        if accounts.account != nil { claimLibrary() }
        network.pathUpdateHandler = { [weak self] path in
            guard path.status == .satisfied else { return }
            Task { @MainActor in
                // Retour du réseau : ce qui attendait part, sans attendre la minute.
                guard let self, self.retryTask != nil else { return }
                await self.flush()
            }
        }
        network.start(queue: DispatchQueue(label: "movix.sync.network"))
    }

    /// Clés en attente d'envoi (tests).
    var pendingKeys: [String] { outbox }

    // MARK: Cycle de vie

    /// Première synchro après la liaison : la bibliothèque de la télé est réunie
    /// à celle du profil, sauf si elle vient d'un autre compte ou profil.
    @discardableResult
    func onLinked() -> Task<Void, Never> {
        let local = store.values.keys.filter(SyncMerge.isSynced).sorted()
        if let owner = store[TvKeys.libraryOwner], owner != accounts.account.map(Self.owner) {
            setOutbox([])
            store.setAll(Dictionary(uniqueKeysWithValues: local.map { ($0, nil) }), notify: false)
        } else {
            enqueue(local)
        }
        claimLibrary()
        return Task {
            // Code parental du compte : connu tout de suite, sinon un enfant pourrait se déconnecter sans lui.
            async let known: Void = accounts.refreshProfiles(every: Self.profilesRefresh)
            await pull(force: true)
            await known
        }
    }

    func onForeground() {
        guard accounts.account != nil else { return }
        Task { await pull(force: false) }
        // Restriction d'âge changée sur le site : profils relus au retour, puis avec chaque synchro.
        Task { await accounts.refreshProfiles(every: Self.profilesRefresh) }
        periodicTask?.cancel()
        periodicTask = Task { [weak self] in
            while !Task.isCancelled {
                try? await Task.sleep(for: Self.periodicPull)
                guard !Task.isCancelled else { return }
                await self?.refresh()
            }
        }
    }

    /// Toutes les cinq minutes, appli ouverte : bibliothèque, restriction d'âge et code parental.
    func refresh() async {
        await pull(force: true)
        await accounts.refreshProfiles(every: .zero)
    }

    func onBackground() {
        periodicTask?.cancel()
        flushTask?.cancel()
        guard accounts.account != nil, !outbox.isEmpty else { return }
        // tvOS suspend l'appli très vite : on demande le temps de finir l'envoi.
        let app = UIApplication.shared
        let background = BackgroundTask()
        background.id = app.beginBackgroundTask(withName: "movix-sync") { background.end() }
        Task {
            await flush()
            background.end()
        }
    }

    /// « Se déconnecter » : les derniers changements partent, la session est
    /// supprimée sur le serveur et la télé oublie tout ce qui vient du compte (`forget`).
    func signOut() async {
        flushTask?.cancel()
        periodicTask?.cancel()
        // Serveur muet : la télé se déconnecte quand même.
        await Self.atMost(Self.signOutFlush) { await self.flush() }
        retryTask?.cancel()
        retryTask = nil
        await accounts.logout()
    }

    /// Attend `work`, `limit` au plus ; il continue ensuite seul.
    static func atMost(_ limit: Duration, _ work: @escaping @MainActor () async -> Void) async {
        let (first, done) = AsyncStream<Void>.makeStream()
        let job = Task { await work(); done.finish() }
        let clock = Task { try? await Task.sleep(for: limit); done.finish() }
        for await _ in first {}
        clock.cancel()
        _ = job
    }

    private func retryLater() {
        guard retryTask == nil else { return }
        retryTask = Task { [weak self] in
            try? await Task.sleep(for: Self.retryDelay)
            guard !Task.isCancelled, let self else { return }
            self.retryTask = nil
            await self.flush()
        }
    }

    /// Compte quitté : bibliothèque effacée de la télé, jamais du compte ; les réglages restent.
    private func forget() {
        setOutbox([])
        var erased: [String: String?] = [TvKeys.watchMeta: nil, TvKeys.libraryOwner: nil]
        for key in store.values.keys where SyncMerge.isSynced(key) { erased[key] = .some(nil) }
        store.setAll(erased, notify: false)
        onSignedOut?()
    }

    // MARK: Envoi

    private func markDirty(_ before: [String: String?]) {
        guard accounts.account != nil else { return }
        let synced = before.keys.filter(SyncMerge.isSynced).sorted()
        guard !synced.isEmpty else { return }
        // Clé pas encore en attente : la télé et le serveur étaient d'accord sur sa valeur d'avant.
        for key in synced where !outbox.contains(key) { base[key] = before[key] ?? nil }
        enqueue(synced)
        flushTask?.cancel()
        flushTask = Task { [weak self] in
            try? await Task.sleep(for: Self.flushDelay)
            guard !Task.isCancelled else { return }
            await self?.flush()
        }
    }

    /// Envoie la file : ce qui a changé dans chaque clé depuis la dernière valeur connue du serveur.
    func flush() async {
        await exclusive { [self] in
            guard let account = accounts.account, !outbox.isEmpty else { return }
            do {
                if outbox.contains(Library.customListsKey) { try await refreshCustomLists(account) }
                // Autre compte ou profil relié pendant la lecture : sa bibliothèque ne part pas à l'ancien.
                guard isCurrent(account) else { return }
                let values = store.values
                let sent = outbox
                let ops = sent.flatMap { SyncMerge.ops(key: $0, value: values[$0], base: base[$0]) }
                var left: [TitleRef] = []
                for start in stride(from: 0, to: ops.count, by: 100) {
                    let chunk = Array(ops[start..<min(start + 100, ops.count)])
                    do {
                        left += try await accounts.api.sync(token: account.token, userType: account.userType, userId: account.userId,
                                                            profileId: account.profileId, ops: chunk)
                    } catch AccountError.http(let code) where SyncMerge.isRefused(code) {
                        // Refus définitif (profil supprimé…) : gardé, ce lot bloquerait la file et le changement de profil.
                        log.warning("envoi refusé, abandonné : \(code, privacy: .public)")
                    }
                }
                // Déconnexion pendant l'envoi : la file est celle du compte suivant.
                guard isCurrent(account) else { return }
                flushCount += 1
                // Une clé réécrite pendant l'envoi reste dans la file.
                let now = store.values
                let done = Set(sent.filter { now[$0] == values[$0] })
                for key in sent { base[key] = values[key] }
                setOutbox(outbox.filter { !done.contains($0) })
                // Commencés ou vus : le serveur les a déjà retirés d'« À voir », rien à lui renvoyer.
                store.setAll(Library.leftWatchlist(store.values, left), notify: false)
                retryTask?.cancel()
                retryTask = nil
                onSynced?()
            } catch AccountError.sessionRevoked {
                guard isCurrent(account) else { return }
                setOutbox([])
                accounts.signOutLocally()
            } catch {
                log.warning("envoi reporté : \(error.localizedDescription, privacy: .public)")
                retryLater()
            }
        }
    }

    private func isCurrent(_ account: Account) -> Bool {
        accounts.account?.token == account.token && accounts.account?.profileId == account.profileId
    }

    /// Le serveur remplace une liste perso entière : elle est réunie à sa version
    /// du moment juste avant l'envoi, sinon un titre ajouté ailleurs serait perdu.
    private func refreshCustomLists(_ account: Account) async throws {
        let key = Library.customListsKey
        let profile = try await accounts.api.profileData(token: account.token, profileId: account.profileId)
        // Profil entièrement vide : le serveur n'a pas pu lire son fichier. Sans sa base, un retrait ne partirait plus.
        guard isCurrent(account), !profile.isEmpty else { return }
        let remote = profile[key]
        let result = SyncMerge.merge(local: store.values.filter { $0.key == key }, remote: remote.map { [key: $0] } ?? [:],
                                     pending: [key], base: base)
        store.setAll(result.applyLocal, notify: false)
        base[key] = remote
    }

    // MARK: Tirage

    /// Tire le profil du serveur et le fusionne à la bibliothèque de la télé.
    func pull(force: Bool) async {
        guard let account = accounts.account else { return }
        if !force, let at = lastPullAt, Date.now.timeIntervalSince(at) < Self.pullThrottle { return }
        lastPullAt = .now
        let sentBefore = flushCount
        let remote: [String: String]
        do {
            remote = try await accounts.api.profileData(token: account.token, profileId: account.profileId)
        } catch AccountError.sessionRevoked {
            setOutbox([])
            accounts.signOutLocally()
            return
        } catch {
            log.warning("tirage reporté : \(error.localizedDescription, privacy: .public)")
            return
        }
        let stale = await exclusive { [self] in
            // Envoi passé pendant le tirage : ces données ne le contiennent peut-être pas.
            guard flushCount == sentBefore else { return true }
            // Profil changé pendant le tirage : ces données sont celles de l'ancien.
            guard accounts.account?.profileId == account.profileId else { return false }
            let pending = Set(outbox)
            let result = SyncMerge.merge(local: store.values, remote: remote, pending: pending, base: base)
            store.setAll(result.applyLocal.merging(Library.dataCollection(in: remote)) { $1 }, notify: false)
            for key in result.push.union(outbox) { base[key] = remote[key] }
            enqueue(result.push.sorted())
            onReceived?(remote.isEmpty, pending)
            log.info("profil fusionné : \(result.applyLocal.count) reçue(s), \(result.push.count) à envoyer")
            return false
        }
        if stale { return await pull(force: true) }
        // Télé déconnectée ou passée sur un autre profil : cette clé n'est plus la sienne.
        guard accounts.account?.token == account.token, accounts.account?.profileId == account.profileId else { return }
        onProfileVip?(remote["access_code"])
        await flush()
        onSynced?()
    }

    /// « Qui regarde ? » : la télé passe sur `profile`. Les écritures en attente
    /// partent d'abord à l'ancien profil ; puis la bibliothèque est remplacée
    /// par celle du nouveau, sans fusion (l'historique d'un profil ne doit pas
    /// se recopier dans l'autre). `false` : serveur injoignable ou session
    /// supprimée ; rien n'a changé.
    func switchProfile(_ profile: LinkedProfile) async -> Bool {
        guard let account = accounts.account else { return false }
        if account.profileId == profile.id { return true }
        await flush()
        // Profil courant supprimé sur le site : le serveur refuse ses derniers changements, qui n'ont plus d'objet.
        if !outbox.isEmpty, (try? await accounts.loadProfiles()) != nil, accounts.currentProfileGone { setOutbox([]) }
        guard accounts.account != nil, outbox.isEmpty else { return false }
        let remote: [String: String]
        do {
            remote = try await accounts.api.profileData(token: account.token, profileId: profile.id)
        } catch AccountError.sessionRevoked {
            setOutbox([])
            accounts.signOutLocally()
            return false
        } catch {
            log.warning("changement de profil impossible : \(error.localizedDescription, privacy: .public)")
            return false
        }
        let switched = await exclusive { [self] in
            guard accounts.account?.token == account.token, outbox.isEmpty else { return false }
            var changes: [String: String?] = [:]
            for key in store.values.keys where SyncMerge.isSynced(key) { changes[key] = .some(nil) }
            for (key, value) in remote where SyncMerge.isSynced(key) { changes[key] = value }
            store.setAll(changes.merging(Library.dataCollection(in: remote)) { $1 }, notify: false)
            accounts.use(profile)
            claimLibrary()
            lastPullAt = .now
            onReceived?(remote.isEmpty, [])
            log.info("profil changé : \(remote.keys.filter(SyncMerge.isSynced).count) clé(s) reçue(s)")
            return true
        }
        if switched {
            onProfileVip?(remote["access_code"])
            onSynced?()
        }
        return switched
    }

    // MARK: Propriétaire

    private static func owner(_ account: Account) -> String {
        [account.userType, account.userId, account.profileId].joined(separator: "/")
    }

    private func claimLibrary() {
        store.setAll([TvKeys.libraryOwner: accounts.account.map(Self.owner)], notify: false)
    }

    // MARK: File

    private func enqueue(_ keys: [String]) {
        setOutbox(outbox + keys.filter { !outbox.contains($0) })
    }

    private func setOutbox(_ keys: [String]) {
        outbox = keys
        base = base.filter { keys.contains($0.key) }
        store.setAll([TvKeys.syncOutbox: keys.isEmpty ? nil : Self.json(keys),
                      TvKeys.syncBase: base.isEmpty ? nil : Self.json(base)], notify: false)
    }

    private static func json(_ value: some Encodable) -> String? {
        (try? JSONEncoder().encode(value)).map { String(decoding: $0, as: UTF8.self) }
    }

    private static func decodeOutbox(_ raw: String?) -> [String] {
        guard let data = raw?.data(using: .utf8) else { return [] }
        return (try? JSONDecoder().decode([String].self, from: data)) ?? []
    }

    /// Exécute `op` après la précédente : deux fusions ou envois ne se croisent jamais.
    private func exclusive<T: Sendable>(_ op: @escaping @MainActor () async -> T) async -> T {
        let previous = tail
        let task = Task { @MainActor in
            await previous?.value
            return await op()
        }
        tail = Task { _ = await task.value }
        return await task.value
    }
}

/// Délai demandé au système pour finir l'envoi ; rendu une seule fois.
nonisolated final class BackgroundTask: @unchecked Sendable {
    private let lock = NSLock()
    private var ended = false
    var id = UIBackgroundTaskIdentifier.invalid

    /// Garde l'appli éveillée le temps de `work`.
    @MainActor static func hold<T>(_ name: String, _ work: () async -> T) async -> T {
        let background = BackgroundTask()
        background.id = UIApplication.shared.beginBackgroundTask(withName: name) { background.end() }
        defer { background.end() }
        return await work()
    }

    func end() {
        let id: UIBackgroundTaskIdentifier? = lock.withLock {
            guard !ended else { return nil }
            ended = true
            return self.id
        }
        guard let id, id != .invalid else { return }
        Task { @MainActor in UIApplication.shared.endBackgroundTask(id) }
    }
}
