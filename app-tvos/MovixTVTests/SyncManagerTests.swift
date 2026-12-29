import Foundation
import Testing
@testable import MovixTV

/// Faux serveur Movix pour la synchro : réponses par chemin, requêtes gardées.
nonisolated final class SyncStubServer: URLProtocol, @unchecked Sendable {
    struct Reply: Sendable {
        var status = 200
        var body = #"{"success":true}"#
    }

    nonisolated(unsafe) static var replies: [String: Reply] = [:]
    nonisolated(unsafe) static var received: [(path: String, body: [String: Any])] = []
    static let lock = NSLock()

    static func reset(_ replies: [String: Reply] = [:]) {
        lock.withLock {
            self.replies = replies
            received = []
        }
    }

    /// Opérations reçues par `/api/sync`, dans l'ordre.
    static var syncOps: [[String: Any]] {
        lock.withLock { received.filter { $0.path == "/api/sync" }.flatMap { $0.body["ops"] as? [[String: Any]] ?? [] } }
    }

    override class func canInit(with request: URLRequest) -> Bool { request.url?.host() == "api.sync.test" }
    override class func canonicalRequest(for request: URLRequest) -> URLRequest { request }

    override func startLoading() {
        let url = request.url!
        let path = url.path()
        var data = request.httpBody ?? Data()
        if data.isEmpty, let stream = request.httpBodyStream {
            stream.open()
            var buffer = [UInt8](repeating: 0, count: 4096)
            while stream.hasBytesAvailable {
                let n = stream.read(&buffer, maxLength: buffer.count)
                if n <= 0 { break }
                data.append(buffer, count: n)
            }
            stream.close()
        }
        let body = (try? JSONSerialization.jsonObject(with: data)) as? [String: Any] ?? [:]
        let reply = Self.lock.withLock {
            Self.received.append((path, body))
            return Self.replies[path] ?? Reply()
        }
        client?.urlProtocol(self, didReceive: HTTPURLResponse(url: url, statusCode: reply.status, httpVersion: nil, headerFields: nil)!,
                            cacheStoragePolicy: .notAllowed)
        client?.urlProtocol(self, didLoad: Data(reply.body.utf8))
        client?.urlProtocolDidFinishLoading(self)
    }

    override func stopLoading() {}
}

@MainActor
@Suite(.serialized)
struct SyncManagerTests {
    let store = LocalStore(fileURL: nil)
    let defaults: UserDefaults
    let vault: MemoryVault
    let accounts: AccountManager
    let sync: SyncManager

    static let account = Account(token: "jeton", userType: "oauth", userId: "42", profileId: "p1",
                                 profileName: "Camille", ageRestriction: 0)

    init() {
        SyncStubServer.reset()
        let suite = "movix.tests.sync.\(UUID().uuidString)"
        defaults = UserDefaults(suiteName: suite)!
        defaults.set("api.sync.test", forKey: "movix_tv_api_host")
        let config = URLSessionConfiguration.ephemeral
        config.protocolClasses = [SyncStubServer.self]
        let api = AccountApi(session: URLSession(configuration: config), hosts: ApiHostResolver(defaults: UserDefaults(suiteName: suite)!, official: ["sync.test"]))
        vault = MemoryVault(Self.account)
        accounts = AccountManager(api: api, vault: vault, defaults: defaults)
        sync = SyncManager(store: store, accounts: accounts)
    }

    @Test func localWritesQueueOnlySyncedKeys() {
        store.set("watchlist_movie", "[]")
        store.set(TvKeys.watchMeta, "{}")
        store.set("movix_tv_language", "fr")
        #expect(sync.pendingKeys == ["watchlist_movie"])
        // La file est gardée avec la bibliothèque, sans se mettre elle-même en file.
        #expect(store[TvKeys.syncOutbox] == #"["watchlist_movie"]"#)
    }

    @Test func nothingQueuedWithoutAccount() async {
        accounts.signOutLocally()
        store.set("watchlist_movie", "[]")
        #expect(sync.pendingKeys.isEmpty)
    }

    @Test func flushSendsCurrentValuesAndEmptiesQueue() async {
        store.set("progress_1", #"{"timestamp":"2026-12-01"}"#)
        store.set("watchlist_tv", "[]")
        store.set("watchlist_tv", nil)
        await sync.flush()
        let ops = SyncStubServer.syncOps
        #expect(ops.count == 2)
        #expect(ops.first { $0["key"] as? String == "progress_1" }?["op"] as? String == "set")
        #expect(ops.first { $0["key"] as? String == "watchlist_tv" }?["op"] as? String == "remove")
        #expect(sync.pendingKeys.isEmpty)
        #expect(store[TvKeys.syncOutbox] == nil)
    }

    @Test func pullMergesRemoteAndPushesNewerLocal() async {
        store.setAll(["progress_1": #"{"timestamp":"2026-12-10"}"#, "progress_2": #"{"timestamp":"2026-01-01"}"#], notify: false)
        SyncStubServer.reset(["/api/profiles/p1/data": .init(body: """
            {"data":{"progress_1":"{\\"timestamp\\":\\"2026-11-01\\"}","progress_2":"{\\"timestamp\\":\\"2026-12-20\\"}","watchlist_movie":"[]"}}
            """)])
        await sync.pull(force: true)
        #expect(store["progress_2"] == #"{"timestamp":"2026-12-20"}"#)
        #expect(store["watchlist_movie"] == "[]")
        // La reprise plus récente de la télé repart au serveur.
        #expect(SyncStubServer.syncOps.map { $0["key"] as? String } == ["progress_1"])
        #expect(sync.pendingKeys.isEmpty)
    }

    @Test func answerWithoutDataErasesNothing() async {
        store.setAll(["progress_1": "{}", "watchlist_movie": "[]"], notify: false)
        await sync.pull(force: true)
        #expect(store["progress_1"] == "{}")
        #expect(store["watchlist_movie"] == "[]")
    }

    @Test func revokedSessionSignsOut() async {
        store.set("watchlist_movie", #"[{"id":1,"type":"movie"}]"#)
        SyncStubServer.reset(["/api/sync": .init(status: 401, body: "{}")])
        await sync.flush()
        #expect(accounts.account == nil)
        #expect(vault.load() == nil)
        #expect(sync.pendingKeys.isEmpty)
    }

    @Test func signOutSendsPendingChangesFirst() async {
        store.set("watchlist_movie", #"[{"id":1,"type":"movie"}]"#)
        await sync.signOut()
        #expect(SyncStubServer.syncOps.count == 1)
        #expect(accounts.account == nil)
        #expect(sync.pendingKeys.isEmpty)
    }

    @Test func networkFailureKeepsQueue() async {
        store.set("watchlist_movie", #"[{"id":1,"type":"movie"}]"#)
        SyncStubServer.reset(["/api/sync": .init(status: 503, body: "{}")])
        await sync.flush()
        #expect(sync.pendingKeys == ["watchlist_movie"])
        #expect(accounts.account != nil)
    }

    @Test func switchProfileReplacesLibrary() async {
        store.setAll(["watchlist_movie": #"[{"id":1}]"#, "progress_9": "{}", TvKeys.watchMeta: "{}"], notify: false)
        SyncStubServer.reset(["/api/profiles/p2/data": .init(body: #"{"data":{"watchlist_tv":"[]","access_code":"x"}}"#)])
        let ok = await sync.switchProfile(LinkedProfile(id: "p2", name: "Léa", ageRestriction: 12))
        #expect(ok)
        #expect(store["watchlist_movie"] == nil)
        #expect(store["progress_9"] == nil)
        #expect(store["watchlist_tv"] == "[]")
        // Ni les clés propres à la télé ni celles hors bibliothèque ne bougent.
        #expect(store[TvKeys.watchMeta] == "{}")
        #expect(store["access_code"] == nil)
        #expect(accounts.account?.profileId == "p2")
        #expect(accounts.ageLimit == 12)
        #expect(sync.pendingKeys.isEmpty)
    }

    @Test func deletedProfileDoesNotBlockTheSwitch() async {
        store.set("watchlist_movie", #"[{"id":1,"type":"movie"}]"#)
        let refused = SyncStubServer.Reply(status: 404, body: #"{"code":"PROFILE_NOT_FOUND"}"#)
        let data = SyncStubServer.Reply(body: #"{"data":{"watchlist_tv":"[]"}}"#)
        // Le profil existe toujours : ses changements attendent, la télé ne bouge pas.
        SyncStubServer.reset(["/api/sync": refused, "/api/profiles/p2/data": data,
                              "/api/profiles": .init(body: #"{"profiles":[{"id":"p1","name":"Camille"},{"id":"p2","name":"Léa"}]}"#)])
        #expect(await !sync.switchProfile(LinkedProfile(id: "p2", name: "Léa")))
        #expect(sync.pendingKeys == ["watchlist_movie"])
        SyncStubServer.reset(["/api/sync": refused, "/api/profiles/p2/data": data,
                              "/api/profiles": .init(body: #"{"profiles":[{"id":"p2","name":"Léa"}]}"#)])
        #expect(await sync.switchProfile(LinkedProfile(id: "p2", name: "Léa")))
        #expect(accounts.account?.profileId == "p2")
        #expect(store["watchlist_movie"] == nil)
        #expect(store["watchlist_tv"] == "[]")
        #expect(sync.pendingKeys.isEmpty)
    }

    @Test func switchProfileFailsWithoutChangingAnything() async {
        store.setAll(["watchlist_movie": "[]"], notify: false)
        SyncStubServer.reset(["/api/profiles/p2/data": .init(status: 500, body: "{}")])
        let ok = await sync.switchProfile(LinkedProfile(id: "p2", name: "Léa"))
        #expect(!ok)
        #expect(store["watchlist_movie"] == "[]")
        #expect(accounts.account?.profileId == "p1")
    }

    @Test func onlyTheChangeIsSentNotTheWholeList() async throws {
        // Un autre appareil a pu ajouter un titre que la télé ne connaît pas encore.
        store.setAll(["watchlist_movie": #"[{"id":1,"type":"movie"}]"#], notify: false)
        store.set("watchlist_movie", #"[{"id":2,"type":"movie"},{"id":1,"type":"movie"}]"#)
        await sync.flush()
        let ops = SyncStubServer.syncOps
        #expect(ops.map { $0["op"] as? String } == ["arrayAdd"])
        #expect((ops.first?["value"] as? [String: Any])?["id"] as? Int == 2)
        #expect(sync.pendingKeys.isEmpty)
        #expect(store[TvKeys.syncBase] == nil)
    }

    @Test func removalSurvivesAFailedSendAndAPull() async {
        store.setAll(["watchlist_movie": #"[{"id":1,"type":"movie"},{"id":2,"type":"movie"}]"#], notify: false)
        SyncStubServer.reset(["/api/sync": .init(status: 503, body: "{}")])
        store.set("watchlist_movie", #"[{"id":2,"type":"movie"}]"#)
        await sync.flush()
        // Entre-temps, le téléphone a ajouté le titre 3.
        SyncStubServer.reset(["/api/profiles/p1/data": .init(body: """
            {"data":{"watchlist_movie":"[{\\"id\\":1,\\"type\\":\\"movie\\"},{\\"id\\":2,\\"type\\":\\"movie\\"},{\\"id\\":3,\\"type\\":\\"movie\\"}]"}}
            """)])
        await sync.pull(force: true)
        #expect(store["watchlist_movie"] == #"[{"id":2,"type":"movie"},{"id":3,"type":"movie"}]"#)
        let ops = SyncStubServer.syncOps
        #expect(ops.map { $0["op"] as? String } == ["arrayRemove"])
        #expect((ops.first?["value"] as? [String: Any])?["id"] as? Int == 1)
        #expect(sync.pendingKeys.isEmpty)
    }

    /// Déconnexion, puis liaison à `userId`/`profileId` ; le profil du serveur contient un seul titre.
    private func relink(userId: String, profileId: String) async {
        await sync.signOut()
        SyncStubServer.reset(["/api/profiles/\(profileId)/data": .init(body: #"{"data":{"progress_7":"{}"}}"#)])
        _ = accounts.onLinked(LinkPoll(status: "approved", token: "a.b.c", userType: "oauth", userId: userId, profileId: profileId))
        await sync.onLinked().value
    }

    @Test func anotherAccountDoesNotReceiveTheLibrary() async {
        store.set("watchlist_movie", #"[{"id":1,"type":"movie"}]"#)
        await relink(userId: "99", profileId: "p9")
        #expect(SyncStubServer.syncOps.isEmpty)
        #expect(store["watchlist_movie"] == nil)
        #expect(store["progress_7"] == "{}")
    }

    @Test func theSameAccountKeepsItsLibrary() async {
        store.set("watchlist_movie", #"[{"id":1,"type":"movie"}]"#)
        await relink(userId: "42", profileId: "p1")
        #expect(SyncStubServer.syncOps.map { $0["key"] as? String } == ["watchlist_movie"])
        #expect(store["watchlist_movie"] != nil)
        #expect(store["progress_7"] == "{}")
    }

    @Test func linkingQueuesWholeLocalLibrary() async {
        // Télé jamais reliée : la bibliothèque n'est à personne.
        store.setAll([TvKeys.libraryOwner: nil], notify: false)
        store.setAll(["watchlist_movie": #"[{"id":1,"type":"movie"}]"#, "progress_3": "{}", TvKeys.watchMeta: "{}"], notify: false)
        SyncStubServer.reset(["/api/sync": .init(status: 503, body: "{}"), "/api/profiles/p1/data": .init(body: #"{"data":{}}"#)])
        let first = sync.onLinked()
        #expect(sync.pendingKeys == ["progress_3", "watchlist_movie"])
        await first.value
        // Le profil distant est vide : toute la bibliothèque de la télé lui est proposée.
        #expect(SyncStubServer.syncOps.count == 2)
    }
}

@MainActor
struct AccountManagerTests {
    func make(_ account: Account? = nil, profiles: [LinkedProfile] = []) -> (AccountManager, MemoryVault, UserDefaults) {
        let suite = "movix.tests.account.\(UUID().uuidString)"
        let defaults = UserDefaults(suiteName: suite)!
        defaults.set("api.sync.test", forKey: "movix_tv_api_host")
        if !profiles.isEmpty { defaults.set(try! JSONEncoder().encode(profiles), forKey: AccountManager.profilesKey) }
        let vault = MemoryVault(account)
        let api = AccountApi(session: .shared, hosts: ApiHostResolver(defaults: UserDefaults(suiteName: suite)!, official: ["sync.test"]))
        return (AccountManager(api: api, vault: vault, defaults: defaults), vault, defaults)
    }

    @Test func signingOutTellsOnceSoTheVipKeyCanGo() {
        let linked = Account(token: "t", userType: "oauth", userId: "1", profileId: "p1", profileName: "A", ageRestriction: 0)
        let (manager, _, _) = make(linked)
        var calls = 0
        manager.onSignedOut = { calls += 1 }
        manager.signOutLocally()
        manager.signOutLocally()
        #expect(calls == 1)
    }

    @Test func incompleteApprovalIsRefused() {
        let (manager, _, _) = make()
        #expect(manager.onLinked(LinkPoll(status: "approved", token: "t", userType: "oauth")) == nil)
        #expect(manager.account == nil)
        #expect(manager.ageLimit == 0)
    }

    @Test func approvalKeepsAccountInVault() {
        let (manager, vault, _) = make()
        let poll = LinkPoll(status: "approved", token: "a.b.c", userType: "oauth", userId: "42", profileId: nil,
                            profile: LinkedProfile(id: "p1", name: "Léa", ageRestriction: 12))
        let account = manager.onLinked(poll)
        #expect(account?.profileId == "p1")
        #expect(vault.load() == account)
        #expect(manager.ageLimit == 12)
    }

    @Test func unknownRestrictionBlocksUntilKnown() {
        var account = SyncManagerTests.account
        account.ageRestriction = nil
        let (manager, _, _) = make(account)
        #expect(manager.ageLimit == nil)
        // Profils gardés sur la télé : la restriction en vient au lancement.
        let (restored, vault, _) = make(account, profiles: [LinkedProfile(id: "p1", name: "G", ageRestriction: 16)])
        #expect(restored.ageLimit == 16)
        #expect(vault.load()?.ageRestriction == 16)
    }

    @Test func linkPromptOnlyOnce() {
        let (manager, _, _) = make()
        #expect(manager.takeLinkPrompt())
        #expect(!manager.takeLinkPrompt())
        let (linked, _, _) = make(SyncManagerTests.account)
        #expect(!linked.takeLinkPrompt())
    }

    @Test func clientIdIsStableLowercaseUUID() {
        let (manager, _, _) = make()
        let id = manager.clientId()
        #expect(id == manager.clientId())
        #expect(id == id.lowercased())
        #expect(UUID(uuidString: id) != nil)
    }
}
