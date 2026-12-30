import XCTest

/// TV en direct à la télécommande, avec les vraies listes du serveur : grille, lecture, retour.
@MainActor
final class LiveNavigationTests: XCTestCase {
    private func press(_ button: XCUIRemote.Button, times: Int = 1) {
        for _ in 0..<times {
            XCUIRemote.shared.press(button)
            Thread.sleep(forTimeInterval: 0.6)
        }
    }

    private func snapshot(_ name: String) {
        let shot = XCTAttachment(screenshot: XCUIScreen.main.screenshot())
        shot.name = name
        shot.lifetime = .keepAlways
        add(shot)
    }

    private func focused(_ app: XCUIApplication) -> String {
        app.buttons.matching(NSPredicate(format: "hasFocus == true")).firstMatch.label
    }

    func testAChannelOpensAndComesBack() throws {
        let app = XCUIApplication()
        app.launchEnvironment = ["MOVIX_EMPTY_LIBRARY": "1", "MOVIX_SECTION": "live"]
        app.launch()
        guard app.buttons["France"].waitForExistence(timeout: 30) else { throw XCTSkip("serveur injoignable") }
        Thread.sleep(forTimeInterval: 6)
        snapshot("1-listes")
        XCTAssertEqual(focused(app), "France")
        press(.down, times: 2)
        let channel = focused(app)
        snapshot("2-chaine")
        XCTAssertFalse(channel.isEmpty)
        press(.select)
        Thread.sleep(forTimeInterval: 30)
        snapshot("3-lecture")
        // Menu Chaînes : la suivante de la liste.
        press(.select)
        press(.up)
        press(.select)
        snapshot("3-menu-chaines")
        press(.down)
        press(.select)
        Thread.sleep(forTimeInterval: 30)
        snapshot("4-chaine-suivante")
        press(.menu)
        Thread.sleep(forTimeInterval: 2)
        if focused(app).isEmpty { press(.menu) }
        Thread.sleep(forTimeInterval: 1)
        XCTAssertEqual(focused(app), channel, "le focus ne revient pas à la chaîne")
        snapshot("5-retour")
    }
}
