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
    private var flushTask: Task<Void, Never>?
    private var periodicTask: Task<Void, Never>?
    private var lastPullAt: Date?
    /// Clé VIP du profil (`access_code` brut) après chaque tirage ou changement de profil.
    var onProfileVip: ((String?) -> Void)?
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
        store.onWrite = { [weak self] keys in self?.markDirty(keys) }
    }

    /// Clés en attente d'envoi (tests).
    var pendingKeys: [String] { outbox }

    // MARK: Cycle de vie

    /// Première synchro après la liaison : la bibliothèque de la télé est réunie à celle du profil.
    @discardableResult
    func onLinked() -> Task<Void, Never> {
        let local = store.values.keys.filter(SyncMerge.isSynced).sorted()
        enqueue(local)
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

    /// « Se déconnecter » : la session est supprimée sur le serveur, la file
    /// est vidée ; la bibliothèque reste sur la télé.
    func signOut() async {
        flushTask?.cancel()
        periodicTask?.cancel()
        setOutbox([])
        await accounts.logout()
    }

    // MARK: Envoi

    private func markDirty(_ keys: [String]) {
        guard accounts.account != nil else { return }
        let synced = keys.filter(SyncMerge.isSynced)
        guard !synced.isEmpty else { return }
        enqueue(synced)
        flushTask?.cancel()
        flushTask = Task { [weak self] in
            try? await Task.sleep(for: Self.flushDelay)
            guard !Task.isCancelled else { return }
            await self?.flush()
        }
    }

    /// Envoie la file : la valeur actuelle de chaque clé (`nil` = supprimée).
    func flush() async {
        await exclusive { [self] in
            guard let account = accounts.account, !outbox.isEmpty else { return }
            let values = store.values
            let sent = outbox.map { SyncOp(key: $0, value: values[$0]) }
            do {
                for start in stride(from: 0, to: sent.count, by: 100) {
                    let chunk = Array(sent[start..<min(start + 100, sent.count)])
                    try await accounts.api.sync(token: account.token, userType: account.userType, userId: account.userId,
                                                profileId: account.profileId, ops: chunk)
                }
                // Une clé réécrite pendant l'envoi reste dans la file.
                let now = store.values
                let done = Set(sent.filter { now[$0.key] == $0.value }.map(\.key))
                setOutbox(outbox.filter { !done.contains($0) })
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
        await exclusive { [self] in
            // Profil changé pendant le tirage : ces données sont celles de l'ancien.
            guard accounts.account?.profileId == account.profileId else { return }
            let result = SyncMerge.merge(local: store.values, remote: remote, pending: Set(outbox))
            store.setAll(result.applyLocal, notify: false)
            enqueue(result.push.sorted())
            log.info("profil fusionné : \(result.applyLocal.count) reçue(s), \(result.push.count) à envoyer")
        }
        onProfileVip?(remote["access_code"])
        await flush()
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
            lastPullAt = .now
            log.info("profil changé : \(remote.keys.filter(SyncMerge.isSynced).count) clé(s) reçue(s)")
            return true
        }
        if switched { onProfileVip?(remote["access_code"]) }
        return switched
    }

    // MARK: File

    private func enqueue(_ keys: [String]) {
        var next = outbox
        for key in keys where !next.contains(key) { next.append(key) }
        if next != outbox { setOutbox(next) }
    }

    private func setOutbox(_ keys: [String]) {
        outbox = keys
        let raw = keys.isEmpty ? nil : (try? JSONEncoder().encode(keys)).flatMap { String(data: $0, encoding: .utf8) }
        store.setAll([TvKeys.syncOutbox: raw], notify: false)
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
