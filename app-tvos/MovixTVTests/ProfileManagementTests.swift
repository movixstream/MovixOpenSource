import Foundation
import Testing
@testable import MovixTV

/// Faux serveur des profils : réponse par méthode et chemin, requêtes gardées (corps compris).
nonisolated final class ProfileStubServer: URLProtocol, @unchecked Sendable {
    struct Received: Sendable {
        let method: String
        let path: String
        let body: [String: String]
    }

    static let host = "api.profiles.test"
    private static let lock = NSLock()
    nonisolated(unsafe) private static var handler: (@Sendable (String, String) -> (Int, String))?
    nonisolated(unsafe) private static var log: [Received] = []

    static func reset(_ handler: @escaping @Sendable (_ method: String, _ path: String) -> (Int, String)) {
        lock.withLock {
            self.handler = handler
            log = []
        }
    }

    static var received: [Received] { lock.withLock { log } }

    override class func canInit(with request: URLRequest) -> Bool { request.url?.host() == host }
    override class func canonicalRequest(for request: URLRequest) -> URLRequest { request }

    override func startLoading() {
        let url = request.url!
        let method = request.httpMethod ?? "GET"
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
        let json = (try? JSONSerialization.jsonObject(with: data)) as? [String: Any] ?? [:]
        let body = json.mapValues { "\($0)" }
        let reply = Self.lock.withLock {
            Self.log.append(Received(method: method, path: url.path(), body: body))
            return Self.handler?(method, url.path()) ?? (404, "{}")
        }
        client?.urlProtocol(self, didReceive: HTTPURLResponse(url: url, statusCode: reply.0, httpVersion: nil, headerFields: nil)!,
                            cacheStoragePolicy: .notAllowed)
        client?.urlProtocol(self, didLoad: Data(reply.1.utf8))
        client?.urlProtocolDidFinishLoading(self)
    }

    override func stopLoading() {}

    static func api() -> AccountApi {
        let defaults = UserDefaults(suiteName: "movix.tests.profiles.\(UUID().uuidString)")!
        defaults.set(host, forKey: "movix_tv_api_host")
        let config = URLSessionConfiguration.ephemeral
        config.protocolClasses = [ProfileStubServer.self]
        let session = URLSession(configuration: config)
        return AccountApi(session: session, hosts: ApiHostResolver(defaults: defaults, session: session,
                                                                          official: [String(host.dropFirst("api.".count))]))
    }
}

struct ProfileRulesTests {
    /// Mêmes cas que `ProfileVisualsTest.kt` (Android TV) et `app.test.ts` (LG).
    @Test func colorIsTheSameOnEveryTv() {
        #expect(ProfileAvatar.colorIndex(for: "p1") == 0)
        #expect(ProfileAvatar.colorIndex(for: "3f2504e0-4f89-41d3-9a0c-0305e82c3301") == 5)
        #expect(ProfileAvatar.colorIndex(for: "1b4e28ba-2fa1-41d2-883f-0016d3cca427") == 1)
    }

    @Test func nameIsCleanedLikeTheServer() {
        #expect(ProfileRules.profileName("  Léa  ") == "Léa")
        #expect(ProfileRules.profileName("Lé\u{200B}a\u{0007}") == "Léa")
        #expect(ProfileRules.profileName("   ") == nil)
        #expect(ProfileRules.profileName("\u{FEFF}") == nil)
        #expect(ProfileRules.profileName(String(repeating: "a", count: 40)) == String(repeating: "a", count: 32))
    }

    @Test func clipCountsUtf16WithoutSplittingCharacters() {
        // Un emoji compte pour deux unités, comme `length` en JavaScript.
        let name = String(repeating: "a", count: 31) + "😀"
        #expect(ProfileRules.clip(name) == String(repeating: "a", count: 31))
        #expect(ProfileRules.clip("😀😀") == "😀😀")
    }

    @Test func onlyChangedFieldsAreSent() {
        let original = LinkedProfile(id: "p2", name: "Léa", avatar: "/avatars/mickey/mickey_avatar_1.png", ageRestriction: 12)
        #expect(ProfileRules.changes(original, name: " Léa ", avatar: "/avatars/mickey/mickey_avatar_1.png", limit: 12).isEmpty)
        #expect(ProfileRules.changes(original, name: "Lou", avatar: "/avatars/mickey/mickey_avatar_1.png", limit: 12)
                == ProfileEdit(name: "Lou"))
        #expect(ProfileRules.changes(original, name: "Léa", avatar: "/avatars/pixar/pixar_avatar_3.png", limit: 0)
                == ProfileEdit(avatar: "/avatars/pixar/pixar_avatar_3.png", ageRestriction: 0))
        // Nom vide et avatar hors du site ne partent jamais.
        #expect(ProfileRules.changes(original, name: "  ", avatar: "https://exemple.fr/a.png", limit: 12).isEmpty)
    }

    @Test func absentRestrictionEqualsNone() {
        let original = LinkedProfile(id: "p1", name: "A", avatar: "/avatars/a.png")
        #expect(ProfileRules.changes(original, name: "A", avatar: "/avatars/a.png", limit: 0).isEmpty)
        #expect(ProfileRules.changes(original, name: "A", avatar: "/avatars/a.png", limit: 7) == ProfileEdit(ageRestriction: 7))
    }

    @Test func currentAndLastProfilesCannotBeDeleted() {
        #expect(ProfileRules.deleteBlock(profileId: "p1", currentId: "p1", count: 3) == .current)
        #expect(ProfileRules.deleteBlock(profileId: "p2", currentId: "p1", count: 1) == .last)
        #expect(ProfileRules.deleteBlock(profileId: "p2", currentId: "p1", count: 2) == nil)
    }

    @Test func newProfileGetsAFreeAvatar() {
        let taken = [ProfileRules.newProfileAvatars[0], nil, ProfileRules.newProfileAvatars[1]]
        #expect(ProfileRules.newProfileAvatar(taken: taken) == ProfileRules.newProfileAvatars[2])
        #expect(ProfileRules.newProfileAvatar(taken: ProfileRules.newProfileAvatars) == ProfileRules.newProfileAvatars[0])
    }

    @Test func editBodyHasOnlyGivenFields() {
        let body = ProfileEdit(name: "Lou", ageRestriction: 0).body
        #expect(body.count == 2)
        #expect(body["name"] as? String == "Lou")
        #expect(body["ageRestriction"] as? Int == 0)
    }
}

struct ProfileDraftTests {
    @Test func newDraftHasAnEmptyNameNoAgeLimitAndAFreeAvatar() {
        let others = [LinkedProfile(id: "p1", name: "A", avatar: ProfileRules.newProfileAvatars[0])]
        let draft = ProfileDraft.new(others: others)
        #expect(draft.original == nil)
        #expect(draft.name == "")
        // Vide : refusé tant que personne ne l'a rempli.
        #expect(ProfileRules.profileName(draft.name) == nil)
        #expect(draft.limit == 0)
        #expect(draft.avatar == ProfileRules.newProfileAvatars[1])
        #expect(draft.choices == [0, 7, 12, 16])
    }

    @Test func restrictionSetOnTheSiteStaysOffered() {
        let draft = ProfileDraft.editing(LinkedProfile(id: "p1", name: "A", ageRestriction: 18))
        #expect(draft.limit == 18)
        #expect(draft.choices == [0, 7, 12, 16, 18])
        #expect(draft.avatar == "")
    }
}

struct AvatarCatalogTests {
    @Test func bundledCatalogMatchesTheSite() {
        let groups = AvatarCatalog.groups
        #expect(groups.count >= 2)
        #expect(groups.last?.name == AvatarCatalog.classics)
        let paths = groups.flatMap { $0.categories.flatMap(\.avatars) }
        #expect(paths.count > 1000)
        #expect(paths.allSatisfy { ProfileRules.isSiteAvatar($0) && $0.hasSuffix(".png") })
        // Les avatars proposés d'office sont dans le catalogue.
        for path in ProfileRules.newProfileAvatars {
            #expect(AvatarCatalog.locate(path) != nil)
        }
    }

    @Test func parseDropsEmptyEntriesAndLocates() {
        let json = #"[{"name":"A","categories":[{"name":"x","avatars":[]},{"name":"y","avatars":["/avatars/y/1.png"]}]},{"name":"B","categories":[]}]"#
        let groups = AvatarCatalog.parse(Data(json.utf8))
        #expect(groups.count == 1)
        #expect(groups[0].categories.map(\.name) == ["y"])
        let spot = AvatarCatalog.locate("/avatars/y/1.png", in: groups)
        #expect(spot?.group == 0 && spot?.category == 0)
        #expect(AvatarCatalog.locate("/avatars/z.png", in: groups) == nil)
        #expect(AvatarCatalog.parse(Data("nope".utf8)).isEmpty)
    }
}

@MainActor
@Suite(.serialized)
struct ProfileManagementTests {
    static let account = Account(token: "jeton", userType: "oauth", userId: "42", profileId: "p1",
                                 profileName: "Camille", avatar: "/avatars/pixar/pixar_avatar_1.png", sessionId: "s", ageRestriction: 0)
    static let profiles = [
        LinkedProfile(id: "p1", name: "Camille", avatar: "/avatars/pixar/pixar_avatar_1.png"),
        LinkedProfile(id: "p2", name: "Léa", avatar: "/avatars/mickey/mickey_avatar_1.png", ageRestriction: 12),
    ]

    func make(profiles: [LinkedProfile] = Self.profiles) -> (AccountManager, MemoryVault) {
        let defaults = UserDefaults(suiteName: "movix.tests.profiles.\(UUID().uuidString)")!
        defaults.set(try! JSONEncoder().encode(profiles), forKey: AccountManager.profilesKey)
        let vault = MemoryVault(Self.account)
        return (AccountManager(api: ProfileStubServer.api(), vault: vault, defaults: defaults), vault)
    }

    @Test func createSendsTheProfileAndKeepsIt() async {
        ProfileStubServer.reset { _, _ in
            (200, #"{"success":true,"profile":{"id":"p3","name":"Enfant","avatar":"/avatars/pixar/pixar_avatar_2.png","ageRestriction":7}}"#)
        }
        let (manager, _) = make()
        let result = await manager.createProfile(name: "  Enfant ", limit: 7, avatar: nil)
        #expect(result.change == .ok)
        #expect(result.profile?.id == "p3")
        #expect(manager.profiles.map(\.id) == ["p1", "p2", "p3"])
        let sent = ProfileStubServer.received.first
        #expect(sent?.method == "POST")
        #expect(sent?.path == "/api/profiles")
        #expect(sent?.body["name"] == "Enfant")
        #expect(sent?.body["ageRestriction"] == "7")
        // Avatar d'office : un que les autres profils n'ont pas.
        #expect(sent?.body["avatar"] == "/avatars/pixar/pixar_avatar_2.png")
        // La télé reste sur son profil.
        #expect(manager.account?.profileId == "p1")
    }

    @Test func refusedCreationChangesNothing() async {
        ProfileStubServer.reset { _, _ in (400, #"{"error":"Maximum 5 profiles allowed"}"#) }
        let (manager, _) = make()
        #expect(await manager.createProfile(name: "Lou", limit: 0, avatar: "/avatars/pixar/pixar_avatar_9.png").change == .refused)
        #expect(manager.profiles == Self.profiles)
        // Nom vide : rien n'est envoyé.
        ProfileStubServer.reset { _, _ in (200, "{}") }
        #expect(await manager.createProfile(name: " ", limit: 0, avatar: nil).change == .refused)
        #expect(ProfileStubServer.received.isEmpty)
    }

    @Test func editingTheCurrentProfileUpdatesTheTv() async {
        ProfileStubServer.reset { _, _ in
            (200, #"{"success":true,"profile":{"id":"p1","name":"Gaby","avatar":"/avatars/pixar/pixar_avatar_1.png","ageRestriction":12}}"#)
        }
        let (manager, vault) = make()
        let result = await manager.updateProfile(Self.profiles[0], name: "Gaby", avatar: "/avatars/pixar/pixar_avatar_1.png", limit: 12)
        #expect(result.change == .ok)
        let sent = ProfileStubServer.received.first
        #expect(sent?.method == "PUT")
        #expect(sent?.path == "/api/profiles/p1")
        #expect(sent?.body == ["name": "Gaby", "ageRestriction": "12"])
        #expect(manager.account?.profileName == "Gaby")
        #expect(manager.ageLimit == 12)
        #expect(vault.load()?.profileName == "Gaby")
        #expect(manager.profiles.first?.name == "Gaby")
    }

    @Test func editingAnotherProfileLeavesTheTvAlone() async {
        ProfileStubServer.reset { _, _ in
            (200, #"{"success":true,"profile":{"id":"p2","name":"Léa","avatar":"/avatars/mickey/mickey_avatar_1.png","ageRestriction":0}}"#)
        }
        let (manager, _) = make()
        #expect(await manager.updateProfile(Self.profiles[1], name: "Léa", avatar: "/avatars/mickey/mickey_avatar_1.png", limit: 0).change == .ok)
        #expect(manager.account == Self.account)
        #expect(manager.profiles[1].ageRestriction == 0)
    }

    @Test func unchangedProfileSendsNothing() async {
        ProfileStubServer.reset { _, _ in (500, "{}") }
        let (manager, _) = make()
        let result = await manager.updateProfile(Self.profiles[1], name: "Léa", avatar: "/avatars/mickey/mickey_avatar_1.png", limit: 12)
        #expect(result == AccountManager.ProfileResult(change: .ok, profile: Self.profiles[1]))
        #expect(ProfileStubServer.received.isEmpty)
    }

    @Test func profileDeletedElsewhereIsRefusedOnEdit() async {
        ProfileStubServer.reset { _, _ in (404, #"{"error":"Profile not found"}"#) }
        let (manager, _) = make()
        #expect(await manager.updateProfile(Self.profiles[1], name: "Lou", avatar: "", limit: 12).change == .refused)
    }

    @Test func deleteRemovesTheProfile() async {
        ProfileStubServer.reset { _, _ in (200, #"{"success":true,"newDefaultProfile":null}"#) }
        let (manager, _) = make()
        #expect(await manager.deleteProfile(Self.profiles[1]) == .ok)
        #expect(ProfileStubServer.received.map(\.method) == ["DELETE"])
        #expect(ProfileStubServer.received.first?.path == "/api/profiles/p2")
        #expect(manager.profiles.map(\.id) == ["p1"])
    }

    @Test func deleteAlreadyDoneElsewhereCountsAsDone() async {
        ProfileStubServer.reset { _, _ in (404, #"{"error":"Profile not found"}"#) }
        let (manager, _) = make()
        #expect(await manager.deleteProfile(Self.profiles[1]) == .ok)
        #expect(manager.profiles.map(\.id) == ["p1"])
    }

    @Test func currentOrLastProfileIsNeverSent() async {
        ProfileStubServer.reset { _, _ in (200, "{}") }
        let (manager, _) = make()
        #expect(await manager.deleteProfile(Self.profiles[0]) == .refused)
        let (alone, _) = make(profiles: [Self.profiles[1]])
        #expect(await alone.deleteProfile(Self.profiles[1]) == .refused)
        #expect(ProfileStubServer.received.isEmpty)
    }

    @Test func errorsKeepTheProfiles() async {
        ProfileStubServer.reset { _, _ in (503, "{}") }
        let (manager, _) = make()
        #expect(await manager.deleteProfile(Self.profiles[1]) == .network)
        ProfileStubServer.reset { _, _ in (429, "{}") }
        #expect(await manager.updateProfile(Self.profiles[1], name: "Lou", avatar: "", limit: 12).change == .network)
        #expect(manager.profiles == Self.profiles)
    }

    @Test func revokedSessionSignsOut() async {
        ProfileStubServer.reset { _, _ in (401, #"{"error":"Unauthorized"}"#) }
        let (manager, vault) = make()
        #expect(await manager.createProfile(name: "Lou", limit: 0, avatar: nil).change == .signedOut)
        #expect(manager.account == nil)
        #expect(vault.load() == nil)
        #expect(manager.profiles.isEmpty)
        #expect(await manager.deleteProfile(Self.profiles[1]) == .signedOut)
    }

    @Test func currentProfileGoneWhenMissingFromTheList() async {
        let (manager, _) = make()
        #expect(!manager.currentProfileGone)
        ProfileStubServer.reset { _, _ in
            (200, #"{"success":true,"profiles":[{"id":"p2","name":"Léa","ageRestriction":12}]}"#)
        }
        _ = try? await manager.loadProfiles()
        #expect(manager.currentProfileGone)
        let (empty, _) = make(profiles: [])
        #expect(!empty.currentProfileGone)
    }

    /// Le compte a un code parental, créé entre-temps ailleurs : chaque changement protégé le demande.
    @Test func protectedChangesAskForTheCode() async {
        ProfileStubServer.reset { _, _ in (403, #"{"success":false,"code":"PARENTAL_CODE_REQUIRED"}"#) }
        let (manager, _) = make()
        #expect(!manager.parental.hasCode)
        #expect(await manager.setAgeLimit(0) == .code)
        #expect(manager.parental.ofAccount)
        #expect(await manager.createProfile(name: "Zoé", limit: 12, avatar: nil).change == .code)
        #expect(await manager.updateProfile(Self.profiles[1], name: "Léa", avatar: "", limit: 0).change == .code)
        #expect(await manager.deleteProfile(Self.profiles[1]) == .code)
        #expect(manager.profiles == Self.profiles)

        ProfileStubServer.reset { _, _ in (200, #"{"success":true,"profile":{"id":"p2","name":"Léa","ageRestriction":0}}"#) }
        #expect(await manager.updateProfile(Self.profiles[1], name: "Léa", avatar: "", limit: 0, parentalCode: "4821").change == .ok)
        #expect(await manager.deleteProfile(Self.profiles[1], parentalCode: "4821") == .ok)
        #expect(ProfileStubServer.received.map { $0.body["parentalCode"] } == ["4821", "4821"])
    }

    /// Code appris avec la liste des profils, puis vérifié et créé par le serveur.
    @Test func accountCodeGoesThroughTheServer() async {
        ProfileStubServer.reset { method, path in
            if method == "GET" { return (200, #"{"success":true,"profiles":[{"id":"p1","name":"Camille"}],"parentalCode":true}"#) }
            return path == "/api/profiles/parental/check" ? (403, #"{"code":"PARENTAL_CODE_WRONG"}"#) : (200, #"{"success":true}"#)
        }
        let (manager, _) = make()
        _ = try? await manager.loadProfiles()
        #expect(manager.parental.ofAccount)
        #expect(await manager.parental.check("0000") == .wrong)
        #expect(await manager.parental.set("2468", replacing: "4821") == .ok)
        let sent = ProfileStubServer.received.last
        #expect(sent?.method == "PUT")
        #expect(sent?.path == "/api/profiles/parental")
        #expect(sent?.body == ["code": "2468", "parentalCode": "4821"])
        #expect(manager.parental.hasCode)
    }
}

/// Votes de la fiche, avec le faux serveur des profils.
extension ProfileManagementTests {
    private static let film = MediaItem(id: 693134, type: .movie, title: "Dune", overview: "")

    /// Une adresse « //api/… » n'existe pas pour le serveur.
    @Test func countsAreReadWithoutAnAccount() async throws {
        let api = ProfileStubServer.api()
        ProfileStubServer.reset { _, path in path == "/api/likes/movie/693134" ? (200, #"{"likes":103,"dislikes":3,"userVote":null}"#) : (404, "{}") }
        let votes = try await api.votes(token: nil, profileId: nil, type: .movie, id: 693134)
        #expect(votes == MovixVotes(likes: 103, dislikes: 3))
        #expect(votes.rating == 9.7)
    }

    @Test func sameRulesAsTheSite() {
        let none = MovixVotes(likes: 10, dislikes: 2)
        #expect(none.voting(.like) == MovixVotes(likes: 11, dislikes: 2, mine: .like))
        #expect(none.voting(.like).voting(.like) == none)
        #expect(none.voting(.like).voting(.dislike) == MovixVotes(likes: 10, dislikes: 3, mine: .dislike))
        #expect(MovixVotes(likes: 0, dislikes: 0, mine: .like).voting(.like) == MovixVotes(likes: 0, dislikes: 0))
    }

    @Test func voteIsSentThenTakesTheServerCounts() async {
        ProfileStubServer.reset { method, _ in
            (200, method == "POST" ? #"{"success":true,"likes":15,"dislikes":2,"userVote":"like"}"# : #"{"likes":10,"dislikes":2,"userVote":null}"#)
        }
        let (accounts, _) = make(), votes = TitleVotes()
        await votes.load(Self.film, accounts: accounts)
        await votes.vote(.like, on: Self.film, accounts: accounts)
        #expect(votes.votes == MovixVotes(likes: 15, dislikes: 2, mine: .like))
        #expect(votes.problem == nil)
        let sent = ProfileStubServer.received.last
        #expect(sent?.path == "/api/likes")
        #expect(sent?.body["contentType"] == "movie")
        #expect(sent?.body["contentId"] == "693134")
        #expect(sent?.body["voteType"] == "like")
        #expect(sent?.body["profileId"] == "p1")
        // Encore OK : le vote est retiré.
        await votes.vote(.like, on: Self.film, accounts: accounts)
        #expect(ProfileStubServer.received.last?.body["voteType"] == "<null>")
    }

    @Test func refusedVoteComesBack() async {
        ProfileStubServer.reset { method, _ in method == "POST" ? (400, #"{"error":"Vérification de sécurité requise"}"#) : (200, #"{"likes":10,"dislikes":2,"userVote":"dislike"}"#) }
        let (accounts, _) = make(), votes = TitleVotes()
        await votes.vote(.like, on: Self.film, accounts: accounts)
        #expect(votes.votes == MovixVotes(likes: 10, dislikes: 2, mine: .dislike))
        #expect(votes.problem == .refused)
    }

    @Test func unknownCountsAreNeverZero() async {
        ProfileStubServer.reset { _, _ in (500, "{}") }
        let (accounts, _) = make(), votes = TitleVotes()
        await votes.vote(.like, on: Self.film, accounts: accounts)
        #expect(votes.votes == nil)
        #expect(votes.problem == .refused)
        #expect(!ProfileStubServer.received.contains { $0.method == "POST" })
    }
}
