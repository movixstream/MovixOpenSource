import Foundation
import Testing
@testable import MovixTV

struct ParentalRulesTests {
    @Test func onlyLooserLimitsNeedTheCode() {
        #expect(ParentalRules.loosens(from: 12, to: 0))
        #expect(ParentalRules.loosens(from: 12, to: 16))
        #expect(!ParentalRules.loosens(from: 12, to: 12))
        #expect(!ParentalRules.loosens(from: 12, to: 7))
        #expect(!ParentalRules.loosens(from: 0, to: 7))
        #expect(!ParentalRules.loosens(from: 0, to: 0))
        // Limite pas encore connue : le code est demandé.
        #expect(ParentalRules.loosens(from: nil, to: 7))
    }

    @Test func codesAreFourPlainDigits() {
        #expect(ParentalRules.isValid("0420"))
        for bad in ["", "123", "12345", "12a4", "١٢٣٤"] { #expect(!ParentalRules.isValid(bad)) }
    }

    @Test func strictestLimitStaysAfterSignOut() {
        #expect(ParentalRules.limitAfterSignOut(profile: 12, local: 0) == 12)
        #expect(ParentalRules.limitAfterSignOut(profile: 12, local: 7) == 7)
        #expect(ParentalRules.limitAfterSignOut(profile: 0, local: 7) == 7)
        #expect(ParentalRules.limitAfterSignOut(profile: 0, local: 0) == 0)
        #expect(ParentalRules.limitAfterSignOut(profile: nil, local: 0) == AgeRules.unreadableLimit)
    }
}

@MainActor
struct ParentalLockTests {
    let suite = "movix.tests.parental.\(UUID().uuidString)"
    var defaults: UserDefaults { UserDefaults(suiteName: suite)! }

    @Test func codeIsCheckedAndKeptWithoutBeingReadable() {
        let lock = ParentalLock(defaults: defaults)
        #expect(!lock.hasCode)
        #expect(!lock.guards(from: 12, to: 0))
        #expect(!lock.set("12"))
        #expect(lock.set("4821"))
        #expect(defaults.string(forKey: ParentalLock.codeKey)?.contains("4821") == false)
        let again = ParentalLock(defaults: defaults)
        #expect(again.hasCode)
        #expect(again.guards(from: 12, to: 0))
        #expect(again.locks(limit: 12))
        #expect(again.locks(limit: nil))
        #expect(!again.locks(limit: 0))
        #expect(again.check("4822") == .wrong)
        #expect(again.check("4821") == .ok)
        again.remove()
        #expect(!ParentalLock(defaults: defaults).hasCode)
    }

    @Test func repeatedErrorsWaitEvenAfterRestart() {
        var clock = Date(timeIntervalSince1970: 1_000_000)
        let lock = ParentalLock(defaults: defaults, now: { clock })
        lock.set("4821")
        for _ in 1..<ParentalLock.maxFailures { #expect(lock.check("0000") == .wrong) }
        #expect(lock.check("0000") == .wait)
        // Même le bon code attend, appli relancée comprise.
        #expect(ParentalLock(defaults: defaults, now: { clock }).check("4821") == .wait)
        clock += ParentalLock.pause + 1
        #expect(lock.check("0000") == .wait)
        clock += ParentalLock.pause + 1
        #expect(lock.check("4821") == .ok)
        #expect(lock.check("0000") == .wrong)
    }

    private func manager(limit: Int?) -> AccountManager {
        let account = Account(token: "t", userType: "oauth", userId: "1", profileId: "p1", profileName: "A", ageRestriction: limit)
        return AccountManager(api: AccountApi(session: .shared, hosts: ApiHostResolver(defaults: UserDefaults(suiteName: suite)!)),
                              vault: MemoryVault(account), defaults: defaults)
    }

    @Test func lostAccountKeepsTheLimitOnlyWithACode() {
        let open = manager(limit: 12)
        open.signOutLocally()
        #expect(open.ageLimit == 0)
        let locked = manager(limit: 12)
        locked.parental.set("4821")
        locked.signOutLocally()
        #expect(locked.ageLimit == 12)
        #expect(locked.parental.locks(limit: locked.ageLimit))
    }
}
