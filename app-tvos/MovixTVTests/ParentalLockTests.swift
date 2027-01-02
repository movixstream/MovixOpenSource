import Foundation
import Testing
@testable import MovixTV

/// Cas communs à toutes les applis : `tests/fixtures/parental.json`.
private struct ParentalCases: Decodable {
    struct Valid: Decodable { let name: String; let code: String; let valid: Bool }
    struct Loosens: Decodable { let name: String; let current: Int?; let target: Int; let loosens: Bool }
    struct SignOut: Decodable { let name: String; let profile: Int?; let local: Int; let limit: Int }
    struct Answer: Decodable { let name: String; let status: Int; let code: String?; let outcome: String }
    struct Attempts: Decodable {
        struct Try: Decodable { let at: Double; let right: Bool; let outcome: String }
        let name: String
        let tries: [Try]
    }
    let valid: [Valid]
    let loosens: [Loosens]
    let limitAfterSignOut: [SignOut]
    let answers: [Answer]
    let attempts: [Attempts]

    static func load() throws -> ParentalCases {
        let root = URL(fileURLWithPath: #filePath).deletingLastPathComponent().deletingLastPathComponent().deletingLastPathComponent()
        return try JSONDecoder().decode(ParentalCases.self, from: Data(contentsOf: root.appendingPathComponent("tests/fixtures/parental.json")))
    }
}

struct ParentalRulesTests {
    @Test func sharedRules() throws {
        let cases = try ParentalCases.load()
        for c in cases.valid { #expect(ParentalRules.isValid(c.code) == c.valid, "\(c.name)") }
        for c in cases.loosens { #expect(ParentalRules.loosens(from: c.current, to: c.target) == c.loosens, "\(c.name)") }
        for c in cases.limitAfterSignOut {
            #expect(ParentalRules.limitAfterSignOut(profile: c.profile, local: c.local) == c.limit, "\(c.name)")
        }
        for c in cases.answers where c.status != 200 {
            #expect(ParentalRules.outcome(refusal: c.code).rawValue == c.outcome, "\(c.name)")
        }
    }
}

@MainActor
struct ParentalLockTests {
    let suite = "movix.tests.parental.\(UUID().uuidString)"
    var defaults: UserDefaults { UserDefaults(suiteName: suite)! }

    @Test func codeIsCheckedAndKeptWithoutBeingReadable() async {
        let lock = ParentalLock(defaults: defaults)
        #expect(!lock.hasCode)
        #expect(!lock.guards(from: 12, to: 0))
        #expect(await lock.set("12") != .ok)
        #expect(!lock.hasCode)
        #expect(await lock.set("4821") == .ok)
        #expect(defaults.string(forKey: ParentalLock.codeKey)?.contains(/\b4821\b/) == false)
        let again = ParentalLock(defaults: defaults)
        #expect(again.hasCode)
        #expect(again.guards(from: 12, to: 0))
        #expect(again.locks(limit: 12))
        #expect(again.locks(limit: nil))
        #expect(!again.locks(limit: 0))
        #expect(await again.check("4822") == .wrong)
        #expect(await again.check("4821") == .ok)
        #expect(await again.remove("4821") == .ok)
        #expect(!ParentalLock(defaults: defaults).hasCode)
    }

    @Test func mistakesAreForgottenAfterADay() async {
        await ParentalLock(defaults: defaults).set("4821")
        for _ in 0..<(ParentalLock.maxFailures - 1) {
            #expect(await ParentalLock(defaults: defaults, now: { Date(timeIntervalSince1970: 1_000_000) }).check("1111") == .wrong)
        }
        let later = ParentalLock(defaults: defaults, now: { Date(timeIntervalSince1970: 1_000_000 + ParentalLock.memory + 1) })
        #expect(await later.check("1111") == .wrong)
    }

    /// Essais ratés et pause, appli relancée à chaque essai.
    @Test func sharedAttempts() async throws {
        for c in try ParentalCases.load().attempts {
            await ParentalLock(defaults: defaults).set("4821")
            for t in c.tries {
                let lock = ParentalLock(defaults: defaults, now: { Date(timeIntervalSince1970: 1_000_000 + t.at) })
                let outcome = await lock.check(t.right ? "4821" : "0000")
                #expect(outcome.rawValue == t.outcome, "\(c.name), à \(t.at) s")
            }
        }
    }

    /// Code du compte : le serveur répond, la télé suit.
    @Test func linkedTvAsksTheServer() async {
        var code: String?
        var answer: ParentalLock.Outcome?
        let lock = ParentalLock(defaults: defaults)
        lock.ask = { method, current, new in
            if let answer { return answer }
            guard code == nil || current == code else { return .wrong }
            if method == "PUT" { code = new }
            if method == "DELETE" { code = nil }
            return .ok
        }
        #expect(await lock.set("4821") == .ok)
        #expect(lock.ofAccount)
        #expect(await lock.set("2468", replacing: "0000") == .wrong)
        #expect(await lock.set("2468", replacing: "4821") == .ok)
        #expect(await lock.check("4821") == .wrong)
        #expect(await lock.check("2468") == .ok)
        // Serveur muet : refus, sauf pour accepter une nouvelle adresse (dernier code donné).
        answer = .offline
        #expect(await lock.check("2468") == .offline)
        #expect(await lock.check("2468", trustingCopy: true) == .ok)
        #expect(await lock.check("0000", trustingCopy: true) == .wrong)
        #expect(await lock.remove("2468") == .offline)
        #expect(lock.hasCode)
        answer = nil
        // Relancée, la télé sait encore que le compte a un code.
        #expect(ParentalLock(defaults: defaults).ofAccount)
        #expect(await lock.remove("2468") == .ok)
        #expect(!lock.hasCode)
    }

    @Test func accountCodeIsLearnedAndForgotten() async {
        let lock = ParentalLock(defaults: defaults)
        // Code de la télé seule : gardé tant que le compte n'en a pas.
        await lock.set("4821")
        lock.noteAccountCode(false)
        #expect(lock.hasCode && !lock.ofAccount)
        lock.noteAccountCode(true)
        #expect(lock.ofAccount)
        // Délié : le dernier code donné protège encore la télé.
        lock.noteUnlinked()
        #expect(lock.hasCode && !lock.ofAccount)
        #expect(await lock.check("4821") == .ok)
        // Retiré ailleurs : oublié ici aussi.
        lock.noteAccountCode(true)
        lock.noteAccountCode(false)
        #expect(!lock.hasCode)
    }

    @Test func lateAnswerDoesNotForgetANewCode() async {
        let lock = ParentalLock(defaults: defaults)
        lock.ask = { _, _, _ in .ok }
        let before = lock.version
        await lock.set("4821")
        lock.noteAccountCode(false, seen: before)
        #expect(lock.ofAccount)
        lock.noteAccountCode(false)
        #expect(!lock.ofAccount)
    }

    private func manager(limit: Int?) -> AccountManager {
        let account = Account(token: "t", userType: "oauth", userId: "1", profileId: "p1", profileName: "A", ageRestriction: limit)
        return AccountManager(api: AccountApi(session: .shared, hosts: ApiHostResolver(defaults: UserDefaults(suiteName: suite)!)),
                              vault: MemoryVault(account), defaults: defaults)
    }

    @Test func lostAccountKeepsTheLimitOnlyWithACode() async {
        let open = manager(limit: 12)
        open.signOutLocally()
        #expect(open.ageLimit == 0)
        // Code choisi sur la télé avant de la relier.
        await ParentalLock(defaults: defaults).set("4821")
        let locked = manager(limit: 12)
        locked.signOutLocally()
        #expect(locked.ageLimit == 12)
        #expect(locked.parental.locks(limit: locked.ageLimit))
    }
}

/// Accord donné par le pavé du code.
@MainActor
struct ParentalApprovalTests {
    @Test func actionRunsOnceWhenTheKeypadCloses() {
        var given: [String] = []
        let request = ParentalRequest(kind: .verify) { given.append($0) }
        var approval = ParentalApproval()
        approval.grant(request, code: "1234", open: request)
        approval.take()?()
        approval.take()?()
        #expect(given == ["1234"])
    }

    @Test func answerAfterTheKeypadIsClosedIsIgnored() {
        var given: [String] = []
        let request = ParentalRequest(kind: .verify) { given.append($0) }
        var approval = ParentalApproval()
        approval.grant(request, code: "1234", open: nil)
        approval.grant(request, code: "1234", open: ParentalRequest(kind: .verify) { _ in })
        approval.take()?()
        #expect(given.isEmpty)
    }
}
