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

    /// Chaîne qui met du temps à répondre.
    private static let slow = "vavoo_3041190071"
    /// Identifiant inconnu du serveur : l'échec ne dépend pas de l'état d'une source.
    private static let dead = "vavoo_0"

    private func open(_ channel: String) -> XCUIApplication {
        let app = XCUIApplication()
        app.launchEnvironment = ["MOVIX_EMPTY_LIBRARY": "1", "MOVIX_SECTION": "live", "MOVIX_OVERLAY": "live:\(channel)"]
        app.launch()
        return app
    }

    private func expectGone(_ app: XCUIApplication, _ what: String) {
        Thread.sleep(forTimeInterval: 1.5)
        XCTAssertFalse(app.staticTexts[Self.dead].exists || app.staticTexts[Self.slow].exists || app.buttons["Retour"].exists, what)
    }

    /// Chaîne qui ne répond pas : « Retour » et la touche Retour la quittent du premier coup.
    func testADeadChannelClosesAtOnce() {
        var app = open(Self.dead)
        XCTAssertTrue(app.buttons["Retour"].waitForExistence(timeout: 40), app.debugDescription)
        Thread.sleep(forTimeInterval: 1)
        snapshot("d1-morte")
        XCTAssertEqual(focused(app), "Réessayer")
        press(.right)
        XCTAssertEqual(focused(app), "Retour")
        press(.select)
        expectGone(app, "Retour")
        app = open(Self.dead)
        XCTAssertTrue(app.buttons["Retour"].waitForExistence(timeout: 40))
        Thread.sleep(forTimeInterval: 1)
        press(.menu)
        expectGone(app, "Retour après l'échec")
    }

    /// Retour aussi pendant qu'une chaîne se connecte.
    func testAConnectingChannelClosesAtOnce() {
        let app = open(Self.slow)
        XCTAssertTrue(app.staticTexts[Self.slow].waitForExistence(timeout: 20))
        press(.menu)
        expectGone(app, "Retour pendant l'attente")
    }

    /// Appui long : la chaîne rejoint la liste « Favoris », en tête des pays.
    func testAFavoriteFillsItsOwnList() throws {
        let app = XCUIApplication()
        app.launchEnvironment = ["MOVIX_EMPTY_LIBRARY": "1", "MOVIX_SECTION": "live"]
        app.launch()
        guard app.buttons["France"].waitForExistence(timeout: 30) else { throw XCTSkip("serveur injoignable") }
        Thread.sleep(forTimeInterval: 4)
        XCTAssertEqual(focused(app), "France")
        XCTAssertFalse(app.buttons["Favoris"].exists)
        press(.down, times: 2)
        let channel = focused(app)
        XCUIRemote.shared.press(.select, forDuration: 1.5)
        Thread.sleep(forTimeInterval: 1)
        snapshot("f1-menu")
        press(.select)
        XCTAssertTrue(app.buttons["Favoris"].waitForExistence(timeout: 5))
        press(.up, times: 3)
        for _ in 0..<3 where focused(app) != "Favoris" { press(.left) }
        XCTAssertEqual(focused(app), "Favoris")
        press(.select)
        Thread.sleep(forTimeInterval: 4)
        snapshot("f2-favoris")
        XCTAssertTrue(app.buttons["\(channel), favori"].exists, app.debugDescription)
    }
}
