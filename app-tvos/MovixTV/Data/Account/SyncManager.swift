import Foundation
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
    private var lastPullAt: Date?
    /// Envois réussis : un tirage commencé avant l'un d'eux est à refaire.
    private var flushCount = 0
    /// Clé VIP du profil (`access_code` brut) après chaque tirage ou changement de profil.
    var onProfileVip: ((String?) -> Void)?
    /// Télé et serveur viennent de se parler : la rangée « Reprendre » du serveur a pu changer.
    var onSynced: (() -> Void)?
    /// Dernière opération en cours : fusion, envoi et changement de profil passent un par un.
    private var tail: Task<Void, Never>?

    static let pullThrottle: TimeInterval = 30
    static let flushDelay: Duration = .seconds(5)
    static let periodicPull: Duration = .seconds(300)
    static let profilesRefresh: Duration = .seconds(900)

    init(store: LocalStore, accounts: AccountManager) {
        self.store = store
        self.accounts = accounts
        outbox = Self.decodeOutbox(store[TvKeys.syncOutbox])
        base = store[TvKeys.syncBase].flatMap { try? JSONDecoder().decode([String: String].self, from: Data($0.utf8)) } ?? [:]
        store.onWrite = { [weak self] before in self?.markDirty(before) }
        // Télé reliée avant que le propriétaire ne soit gardé, ou cache vidé par tvOS.
        if accounts.account != nil { claimLibrary() }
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
        return Task { await pull(force: true) }
    }

    func onForeground() {
        guard accounts.account != nil else { return }
        Task { await pull(force: false) }
        // Restriction d'âge changée sur le site : profils relus au plus tous les quarts d'heure.
        Task { await accounts.refreshProfiles(every: Self.profilesRefresh) }
        periodicTask?.cancel()
        periodicTask = Task { [weak self] in
            while !Task.isCancelled {
                try? await Task.sleep(for: Self.periodicPull)
                guard !Task.isCancelled else { return }
                await self?.pull(force: true)
            }
        }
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
    /// supprimée sur le serveur, la file est vidée ; la bibliothèque reste sur la télé.
    func signOut() async {
        flushTask?.cancel()
        periodicTask?.cancel()
        await flush()
        setOutbox([])
        await accounts.logout()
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
            let values = store.values
            let sent = outbox
            let ops = sent.flatMap { SyncMerge.ops(key: $0, value: values[$0], base: base[$0]) }
            do {
                for start in stride(from: 0, to: ops.count, by: 100) {
                    let chunk = Array(ops[start..<min(start + 100, ops.count)])
                    try await accounts.api.sync(token: account.token, userType: account.userType, userId: account.userId,
                                                profileId: account.profileId, ops: chunk)
                }
                flushCount += 1
                // Une clé réécrite pendant l'envoi reste dans la file.
                let now = store.values
                let done = Set(sent.filter { now[$0] == values[$0] })
                for key in sent { base[key] = values[key] }
                setOutbox(outbox.filter { !done.contains($0) })
                onSynced?()
            } catch AccountError.sessionRevoked {
                setOutbox([])
                accounts.signOutLocally()
            } catch {
                log.warning("envoi reporté : \(error.localizedDescription, privacy: .public)")
            }
        }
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
            let result = SyncMerge.merge(local: store.values, remote: remote, pending: Set(outbox), base: base)
            store.setAll(result.applyLocal, notify: false)
            for key in result.push.union(outbox) { base[key] = remote[key] }
            enqueue(result.push.sorted())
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
            store.setAll(changes, notify: false)
            accounts.use(profile)
            claimLibrary()
            lastPullAt = .now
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
nonisolated private final class BackgroundTask: @unchecked Sendable {
    private let lock = NSLock()
    private var ended = false
    var id = UIBackgroundTaskIdentifier.invalid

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
