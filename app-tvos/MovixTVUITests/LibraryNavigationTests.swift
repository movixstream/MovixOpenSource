import XCTest

/// Favoris, déjà vu et listes perso à la télécommande.
@MainActor
final class LibraryNavigationTests: XCTestCase {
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

    private func launch(_ environment: [String: String]) -> XCUIApplication {
        let app = XCUIApplication()
        app.launchEnvironment = ["MOVIX_FAKE_TMDB": "1", "MOVIX_EMPTY_LIBRARY": "1"].merging(environment) { $1 }
        app.launch()
        return app
    }

    private func focused(_ app: XCUIApplication) -> String {
        app.buttons.matching(NSPredicate(format: "hasFocus == true")).firstMatch.label
    }

    /// Fiche d'une série : cœur, œil (épisodes cochés avec elle), listes ; puis « Ma liste » du rail.
    func testTitleButtonsFillTheLibrary() {
        let app = launch(["MOVIX_DETAILS": "tv:94997"])
        XCTAssertTrue(app.buttons["Favori"].waitForExistence(timeout: 20))
        Thread.sleep(forTimeInterval: 2)
        press(.right, times: 2)
        XCTAssertEqual(focused(app), "Favori")
        press(.select)
        XCTAssertEqual(focused(app), "Retirer des favoris")
        press(.right)
        press(.select)
        XCTAssertEqual(focused(app), "Retirer de « Vu »")
        snapshot("fiche")
        press(.right)
        press(.select)
        Thread.sleep(forTimeInterval: 1.5)
        snapshot("listes")
        XCTAssertTrue(app.buttons["Nouvelle liste"].exists)
        press(.select)
        Thread.sleep(forTimeInterval: 1.5)
        snapshot("nom")
        press(.menu)
        press(.menu)
        Thread.sleep(forTimeInterval: 1.5)
        XCTAssertEqual(focused(app), "Listes", "les listes fermées, le focus ne revient pas à leur bouton")
        press(.down, times: 2)
        snapshot("episodes")
        XCTAssertTrue(app.images["Vu"].firstMatch.exists || focused(app).contains("Vu"), "épisodes non cochés avec la série")
        press(.menu)
        Thread.sleep(forTimeInterval: 1)
        press(.menu)
        press(.down, times: 6)
        press(.select)
        Thread.sleep(forTimeInterval: 1)
        XCTAssertTrue(app.buttons["Favoris"].exists)
        // Ma liste est vide : le focus va à son onglet.
        snapshot("ma-liste")
        XCTAssertEqual(focused(app), "À voir")
        for tab in ["En cours", "Vu", "Favoris"] {
            press(.right)
            XCTAssertEqual(focused(app), tab)
        }
        press(.select)
        snapshot("favoris")
        press(.left)
        press(.select)
        snapshot("vus")
        XCTAssertEqual(focused(app), "Vu")
        press(.down)
        snapshot("vus-affiche")
        XCTAssertTrue(focused(app).hasPrefix("Arcane"))
        // Regarder, favoris, puis « Retirer de « Vu » ».
        XCUIRemote.shared.press(.select, forDuration: 1.5)
        Thread.sleep(forTimeInterval: 2)
        press(.down, times: 2)
        snapshot("vus-menu")
        press(.select)
        Thread.sleep(forTimeInterval: 3)
        snapshot("vus-vide")
        XCTAssertEqual(focused(app), "Vu", "le seul titre retiré, la sélection ne va pas à l'onglet")
    }
}
