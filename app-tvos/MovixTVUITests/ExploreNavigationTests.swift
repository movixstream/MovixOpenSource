import XCTest

/// « Explorer » à la télécommande : tuiles, Top 10, filtres, sagas, calendrier.
@MainActor
final class ExploreNavigationTests: XCTestCase {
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

    private func launch() -> XCUIApplication {
        let app = XCUIApplication()
        app.launchEnvironment = ["MOVIX_FAKE_TMDB": "1", "MOVIX_EMPTY_LIBRARY": "1", "MOVIX_SECTION": "explore"]
        app.launch()
        XCTAssertTrue(app.buttons["Sagas"].waitForExistence(timeout: 20))
        Thread.sleep(forTimeInterval: 2)
        return app
    }

    private func focused(_ app: XCUIApplication) -> String {
        // Un menu n'est pas un « bouton » dans l'arbre.
        let any = app.descendants(matching: .any).matching(NSPredicate(format: "hasFocus == true AND label != ''")).firstMatch
        return any.exists ? any.label : ""
    }

    /// Va à droite jusqu'à `label` et l'ouvre.
    private func open(_ label: String, in app: XCUIApplication) {
        for _ in 0..<12 where focused(app) != label { press(.right) }
        XCTAssertEqual(focused(app), label)
        press(.select)
        Thread.sleep(forTimeInterval: 2)
    }

    func testEveryPageOpensAndComesBack() {
        let app = launch()
        snapshot("1-explorer")
        for (index, page) in ["Top 10 de Movix", "Sagas", "Calendrier", "Au hasard", "WatchParty", "CinéGraph", "Listes partagées", "Demandes"].enumerated() {
            open(page, in: app)
            snapshot("\(index + 2)-\(page)")
            XCTAssertFalse(focused(app).isEmpty || focused(app) == page, "aucun focus sur \(page)")
            press(.menu)
            Thread.sleep(forTimeInterval: 1)
            XCTAssertEqual(focused(app), page, "le focus ne revient pas à \(page)")
        }
    }

    func testFiltersKeepTheFocus() {
        let app = launch()
        open("Filtrer", in: app)
        snapshot("6-filtres")
        press(.right)
        XCTAssertEqual(focused(app), "Genres")
        press(.select)
        press(.down)
        let genre = focused(app)
        XCTAssertTrue(["Action", "Animation"].contains(genre), "la rangée des genres n'a pas le focus (\(genre))")
        press(.select)
        Thread.sleep(forTimeInterval: 2)
        snapshot("7-genre")
        XCTAssertEqual(focused(app), genre, "le genre choisi, le focus doit rester")
        XCTAssertTrue(app.buttons["Effacer"].exists)
        press(.down)
        snapshot("8-grille")
        XCTAssertFalse(["", genre, "Genres"].contains(focused(app)))
    }
}
