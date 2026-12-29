import XCTest

/// Filmographie d'un acteur à la télécommande (schéma `MovixTVUITests`, clé TMDB requise).
@MainActor
final class PersonNavigationTests: XCTestCase {
    private func press(_ button: XCUIRemote.Button, times: Int = 1) {
        for _ in 0..<times {
            XCUIRemote.shared.press(button)
            Thread.sleep(forTimeInterval: 0.6)
        }
    }

    private func focused(_ app: XCUIApplication) -> XCUIElement {
        app.buttons.matching(NSPredicate(format: "hasFocus == true")).firstMatch
    }

    /// Ouverte directement, la filmographie donne le focus à une affiche ; OK
    /// ouvre sa fiche, Menu y ramène sur la même affiche.
    func testFilmographyOpensATitleAndComesBack() {
        let app = XCUIApplication()
        // Timothée Chalamet.
        app.launchEnvironment["MOVIX_PERSON"] = "1190668"
        app.launch()
        XCTAssertTrue(app.staticTexts["Timothée Chalamet"].waitForExistence(timeout: 20))
        Thread.sleep(forTimeInterval: 3)
        let poster = focused(app)
        XCTAssertTrue(poster.exists, "aucune affiche n'a le focus")
        let title = poster.label
        press(.select)
        Thread.sleep(forTimeInterval: 2)
        XCTAssertTrue(app.buttons["Ma liste"].exists || app.buttons["Dans ma liste"].exists, "la fiche ne s'ouvre pas")
        press(.menu)
        Thread.sleep(forTimeInterval: 1)
        XCTAssertTrue(app.staticTexts["Timothée Chalamet"].exists)
        XCTAssertEqual(focused(app).label, title)
    }
}
