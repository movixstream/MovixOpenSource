import XCTest

/// CinéGraph, listes partagées, bilan, demandes et commentaires à la télécommande
/// (schéma `MovixTVUITests`, clé TMDB requise ; faux compte).
@MainActor
final class CommunityNavigationTests: XCTestCase {
    private let app = XCUIApplication()

    private func press(_ button: XCUIRemote.Button, times: Int = 1) {
        for _ in 0..<times {
            XCUIRemote.shared.press(button)
            Thread.sleep(forTimeInterval: 0.7)
        }
    }

    private func snapshot(_ name: String) {
        let shot = XCTAttachment(screenshot: XCUIScreen.main.screenshot())
        shot.name = name
        shot.lifetime = .keepAlways
        add(shot)
    }

    private var focused: String {
        let any = app.descendants(matching: .any).matching(NSPredicate(format: "hasFocus == true AND label != ''")).firstMatch
        return any.exists ? any.label : ""
    }

    private func launch(_ environment: [String: String]) {
        app.launchEnvironment = ["MOVIX_EMPTY_LIBRARY": "1", "MOVIX_FAKE_ACCOUNT": "1"].merging(environment) { $1 }
        app.launch()
    }

    /// Le bouton d'une fiche ouvre la carte ; une vignette dit pourquoi elle est là et devient le centre.
    func testCineGraphGoesFromLinkToLink() {
        launch(["MOVIX_DETAILS": "movie:27205"])
        XCTAssertTrue(app.buttons["CinéGraph"].waitForExistence(timeout: 20))
        Thread.sleep(forTimeInterval: 2)
        snapshot("cine-0-fiche")
        for _ in 0..<8 where focused != "CinéGraph" { press(.right) }
        XCTAssertEqual(focused, "CinéGraph")
        press(.select)
        XCTAssertTrue(app.buttons["Voir la fiche"].waitForExistence(timeout: 25))
        Thread.sleep(forTimeInterval: 2)
        snapshot("cine-1-carte")
        XCTAssertEqual(focused, "Voir la fiche")
        press(.down)
        press(.right)
        snapshot("cine-2-equipe")
        press(.down)
        snapshot("cine-3-zone")
        press(.select)
        XCTAssertTrue(app.staticTexts["Pourquoi c'est là ?"].waitForExistence(timeout: 5))
        Thread.sleep(forTimeInterval: 1)
        snapshot("cine-4-pourquoi")
        XCTAssertEqual(focused, "Explorer d'ici")
        press(.select)
        Thread.sleep(forTimeInterval: 6)
        snapshot("cine-5-suite")
        XCTAssertFalse(app.staticTexts["Pourquoi c'est là ?"].exists)
        press(.menu)
        Thread.sleep(forTimeInterval: 2)
        XCTAssertTrue(app.staticTexts["Inception"].exists, "Menu ne revient pas à la carte d'avant")
        XCTAssertFalse(focused.isEmpty)
    }

    func testCineGraphStartsFromTrends() {
        launch(["MOVIX_SECTION": "explore", "MOVIX_PAGE": "cinegraph"])
        XCTAssertTrue(app.staticTexts["Tendances"].waitForExistence(timeout: 20))
        Thread.sleep(forTimeInterval: 4)
        press(.down)
        snapshot("cine-6-depart")
        press(.select)
        Thread.sleep(forTimeInterval: 6)
        snapshot("cine-7-carte")
        XCTAssertFalse(app.staticTexts["Tendances"].exists)
    }

    func testSharedListIsCopied() {
        launch(["MOVIX_SECTION": "explore", "MOVIX_PAGE": "sharedLists"])
        XCTAssertTrue(app.staticTexts["Listes partagées"].waitForExistence(timeout: 20))
        Thread.sleep(forTimeInterval: 4)
        press(.down)
        snapshot("listes-1")
        XCTAssertTrue(focused.contains("Soirée ciné"), focused)
        press(.select)
        Thread.sleep(forTimeInterval: 3)
        snapshot("listes-2")
        for _ in 0..<2 where focused != "Copier dans mes listes" { press(.up) }
        XCTAssertEqual(focused, "Copier dans mes listes")
        press(.select)
        XCTAssertTrue(app.buttons["Ajoutée"].exists)
    }

    /// Le faux compte se lie tout seul, puis le bilan apparaît.
    func testYearReviewFollowsTheLinkedAccount() {
        launch(["MOVIX_SECTION": "explore", "MOVIX_PAGE": "year", "MOVIX_OVERLAY": "link"])
        Thread.sleep(forTimeInterval: 16)
        snapshot("annee-0")
        for _ in 0..<3 where !app.staticTexts["Tes titres de l'année"].exists { press(.select); Thread.sleep(forTimeInterval: 3) }
        XCTAssertTrue(app.staticTexts["Tes titres de l'année"].waitForExistence(timeout: 10))
        snapshot("annee-1")
        press(.down, times: 2)
        snapshot("annee-2")
        XCTAssertTrue(app.staticTexts["Mois par mois"].exists)
    }

    func testCommentsOpenWithTheirReplies() {
        launch(["MOVIX_DETAILS": "movie:693134"])
        XCTAssertTrue(app.buttons["Ma liste"].waitForExistence(timeout: 20))
        Thread.sleep(forTimeInterval: 4)
        for _ in 0..<8 where !focused.contains("scotché") { press(.down) }
        snapshot("commentaires-1")
        XCTAssertTrue(focused.contains("scotché"), focused)
        press(.select)
        Thread.sleep(forTimeInterval: 2)
        press(.down)
        snapshot("commentaires-2")
        XCTAssertTrue(focused.contains("Pareil"), focused)
        press(.menu)
        Thread.sleep(forTimeInterval: 1)
        XCTAssertTrue(focused.contains("scotché"), "le focus ne revient pas au commentaire")
    }

    func testRequestShowsItsHistory() {
        launch(["MOVIX_SECTION": "explore", "MOVIX_PAGE": "requests"])
        XCTAssertTrue(app.staticTexts["Demandes"].waitForExistence(timeout: 20))
        Thread.sleep(forTimeInterval: 4)
        press(.down, times: 2)
        snapshot("demandes-1")
        press(.select)
        Thread.sleep(forTimeInterval: 3)
        snapshot("demandes-2")
        XCTAssertTrue(app.staticTexts["Historique"].exists)
        XCTAssertEqual(focused, "Voir la fiche")
    }
}
