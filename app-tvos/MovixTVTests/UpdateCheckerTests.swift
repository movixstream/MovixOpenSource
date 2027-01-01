import Foundation
import Testing
@testable import MovixTV

struct UpdateRulesTests {
    private func manifest(_ code: Int = 2, minTvOS: String = "17.0", url: String = "https://github.com/movixstream/MovixOpenSource/tree/main/app-tvos") -> Data {
        Data("""
        {"versionCode":\(code),"versionName":"0.2.0","installUrl":"\(url)","minTvOS":"\(minTvOS)",
         "notes":{"fr":"Nouveautés","en":"What's new"}}
        """.utf8)
    }

    @Test func publishedManifestIsValid() throws {
        let url = URL(fileURLWithPath: #filePath).deletingLastPathComponent().deletingLastPathComponent().appendingPathComponent("version.json")
        let parsed = try #require(UpdateRules.parse(try Data(contentsOf: url)))
        #expect(parsed.versionCode >= 1)
    }

    @Test func parsesAndRejects() {
        #expect(UpdateRules.parse(manifest())?.notes(english: true) == "What's new")
        #expect(UpdateRules.parse(manifest(0)) == nil)
        #expect(UpdateRules.parse(manifest(minTvOS: "dix-sept")) == nil)
        #expect(UpdateRules.parse(manifest(url: "http://github.com/x")) == nil)
        #expect(UpdateRules.parse(manifest(url: "https://evil.test/x")) == nil)
        #expect(UpdateRules.parse(manifest(url: "https://user@github.com/x")) == nil)
        #expect(UpdateRules.parse(Data(#"{"versionCode":2}"#.utf8)) == nil)
    }

    @Test func newerAndCompatibleOnly() throws {
        let m = try #require(UpdateRules.parse(manifest(2, minTvOS: "18.2")))
        let os18_2 = OperatingSystemVersion(majorVersion: 18, minorVersion: 2, patchVersion: 0)
        let os18_1 = OperatingSystemVersion(majorVersion: 18, minorVersion: 1, patchVersion: 9)
        #expect(UpdateRules.isUpdate(m, currentBuild: 1, system: os18_2))
        #expect(!UpdateRules.isUpdate(m, currentBuild: 2, system: os18_2))
        #expect(!UpdateRules.isUpdate(m, currentBuild: 1, system: os18_1))
    }

    @Test func laterHidesOnlyThatVersion() throws {
        let m = try #require(UpdateRules.parse(manifest(3)))
        #expect(UpdateRules.shouldPrompt(m, ignored: nil))
        #expect(!UpdateRules.shouldPrompt(m, ignored: 3))
        #expect(UpdateRules.shouldPrompt(m, ignored: 2))
    }

    @Test func checkOncePerDay() {
        let now = Date(timeIntervalSince1970: 1_000_000)
        #expect(UpdateRules.isCheckDue(last: nil, now: now))
        #expect(!UpdateRules.isCheckDue(last: now.addingTimeInterval(-3600), now: now))
        #expect(UpdateRules.isCheckDue(last: now.addingTimeInterval(-86_400), now: now))
        #expect(UpdateRules.isCheckDue(last: now.addingTimeInterval(3600), now: now))
    }
}

@MainActor
struct UpdateCheckerTests {
    nonisolated private static let body = Data("""
    {"versionCode":5,"versionName":"0.5.0","installUrl":"https://github.com/movixstream/MovixOpenSource","minTvOS":"17.0",
     "notes":{"fr":"a","en":"b"}}
    """.utf8)

    private func defaults() -> UserDefaults {
        let name = "update-tests-\(UUID().uuidString)"
        return UserDefaults(suiteName: name)!
    }

    private let os17 = OperatingSystemVersion(majorVersion: 17, minorVersion: 0, patchVersion: 0)

    @Test func promptsThenRemembersLater() async {
        let store = defaults()
        let checker = UpdateChecker(fetch: { Self.body }, defaults: store, currentBuild: 1, system: os17)
        await checker.checkIfDue()
        #expect(checker.prompt?.versionCode == 5)
        checker.later()
        #expect(checker.prompt == nil)
        #expect(checker.available?.versionCode == 5)
        // Relancée : le choix tient toujours.
        let again = UpdateChecker(fetch: { Self.body }, defaults: store, currentBuild: 1, system: os17)
        await again.check()
        #expect(again.prompt == nil)
    }

    @Test func foundUpdateSurvivesARestartUntilInstalled() async {
        let store = defaults()
        let checker = UpdateChecker(fetch: { Self.body }, defaults: store, currentBuild: 1, system: os17)
        await checker.check()
        let again = UpdateChecker(fetch: { Self.body }, defaults: store, currentBuild: 1, system: os17)
        #expect(again.available?.versionCode == 5)
        let installed = UpdateChecker(fetch: { Self.body }, defaults: store, currentBuild: 5, system: os17)
        #expect(installed.available == nil)
    }

    @Test func checksAtMostOncePerDay() async {
        let store = defaults()
        let calls = UpdateFetchCounter()
        var clock = Date(timeIntervalSince1970: 1_000_000)
        let checker = UpdateChecker(fetch: { calls.add(); return Self.body }, defaults: store, currentBuild: 9, system: os17,
                                    now: { clock })
        await checker.checkIfDue()
        #expect(checker.upToDate)
        clock = clock.addingTimeInterval(3600)
        await checker.checkIfDue()
        #expect(calls.value == 1)
        clock = clock.addingTimeInterval(86_400)
        await checker.checkIfDue()
        #expect(calls.value == 2)
    }

    @Test func networkErrorKeepsStateAndRetries() async {
        let store = defaults()
        let checker = UpdateChecker(fetch: { throw URLError(.notConnectedToInternet) }, defaults: store, currentBuild: 1, system: os17)
        await checker.checkIfDue()
        #expect(checker.available == nil && !checker.upToDate)
        #expect(store.object(forKey: "movix.update.lastCheck") == nil)
    }
}

nonisolated private final class UpdateFetchCounter: @unchecked Sendable {
    private let lock = NSLock()
    private var count = 0
    var value: Int { lock.withLock { count } }
    func add() { lock.withLock { count += 1 } }
}
