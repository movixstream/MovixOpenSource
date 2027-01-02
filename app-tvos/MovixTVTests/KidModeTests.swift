import Foundation
import Testing
@testable import MovixTV

@MainActor
struct KidModeTests {
    @Test func localLimitAppliesWithoutAccountAndSurvivesRestart() async {
        let defaults = UserDefaults(suiteName: "kid-mode-\(UUID().uuidString)")!
        let manager = AccountManager(api: AccountApi(session: .shared, hosts: ApiHostResolver()), vault: MemoryVault(), defaults: defaults)
        #expect(manager.ageLimit == 0)
        #expect(await manager.setAgeLimit(12) == .ok)
        #expect(manager.ageLimit == 12)
        let again = AccountManager(api: AccountApi(session: .shared, hosts: ApiHostResolver()), vault: MemoryVault(), defaults: defaults)
        #expect(again.ageLimit == 12)
        #expect(await again.setAgeLimit(0) == .ok)
        #expect(AccountManager(api: AccountApi(session: .shared, hosts: ApiHostResolver()), vault: MemoryVault(), defaults: defaults).ageLimit == 0)
    }

    /// Limite posée sur le site pendant qu'une page sans limite d'âge est ouverte.
    @Test func pagesClosedToALimitedProfileAreLeft() {
        let router = Router()
        router.path = [.explore(.topTen), .explore(.cineGraph(nil)), .explore(.requests)]
        router.leaveClosedPages()
        #expect(router.path == [.explore(.topTen)])
        router.leaveClosedPages()
        #expect(router.path == [.explore(.topTen)])
    }
}
