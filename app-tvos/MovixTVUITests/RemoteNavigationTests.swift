import XCTest

/// Parcours à la télécommande, dans le simulateur : ce que les tests unitaires
/// ne voient pas (focus, clavier du système). Schéma `MovixTVUITests`.
@MainActor
final class RemoteNavigationTests: XCTestCase {
    private var remote: XCUIRemote { .shared }

    private let rail = ["Recherche", "Accueil", "Films", "Séries", "Animés", "Explorer", "TV en direct", "Ma liste", "Réglages"]

    /// Les affiches sont aussi des boutons : on vise les entrées du rail. Le
    /// clavier du système, lui, n'apparaît pas dans l'arbre.
    private func railHasFocus(_ app: XCUIApplication) -> Bool {
        app.buttons.matching(NSPredicate(format: "hasFocus == true AND label IN %@", rail)).firstMatch.exists
    }

    private func press(_ button: XCUIRemote.Button, times: Int = 1) {
        for _ in 0..<times {
            remote.press(button)
            Thread.sleep(forTimeInterval: 0.6)
        }
    }

    private func snapshot(_ name: String) {
        let shot = XCTAttachment(screenshot: XCUIScreen.main.screenshot())
        shot.name = name
        shot.lifetime = .keepAlways
        add(shot)
    }

    /// Le rail mène au clavier de recherche, et → depuis le rail y revient.
    func testSearchTabIsReachableFromTheRail() {
        let app = XCUIApplication()
        app.launch()
        let entry = app.buttons["Recherche"]
        XCTAssertTrue(entry.waitForExistence(timeout: 20))
        Thread.sleep(forTimeInterval: 3)
        // Menu depuis l'accueil : focus sur le rail (Accueil), puis ↑ vers Recherche.
        press(.menu)
        press(.up)
        XCTAssertTrue(entry.hasFocus)
        press(.select)
        Thread.sleep(forTimeInterval: 1)
        snapshot("apres-choix")
        XCTAssertFalse(railHasFocus(app), "le focus reste sur le rail après avoir choisi Recherche")
        // Retour au rail, puis →.
        press(.menu)
        XCTAssertTrue(railHasFocus(app))
        press(.right)
        snapshot("apres-droite")
        XCTAssertFalse(railHasFocus(app), "→ depuis le rail ne mène pas au clavier")
    }

    /// « Qui regarde ? » fermé (faux compte à trois profils) : le focus va au
    /// contenu de l'accueil, pas au rail.
    func testProfilePickerHandsFocusToContent() {
        let app = XCUIApplication()
        app.launchEnvironment["MOVIX_FAKE_ACCOUNT"] = "1"
        app.launch()
        Thread.sleep(forTimeInterval: 8)
        press(.select)
        Thread.sleep(forTimeInterval: 3)
        snapshot("apres-profil")
        let focused = app.buttons.matching(NSPredicate(format: "hasFocus == true")).firstMatch
        XCTAssertTrue(focused.waitForExistence(timeout: 5), "aucun focus après « Qui regarde ? »")
        XCTAssertFalse(rail.contains(focused.label), "après « Qui regarde ? », le focus est sur le rail (\(focused.label))")
    }

    /// Ouverte directement, la recherche donne le focus au clavier, ↓ mène aux
    /// résultats (sous la rangée de suggestions), et une fiche ouverte de là ramène à la recherche.
    func testSearchResultsAreReachableFromTheKeyboard() {
        let app = XCUIApplication()
        app.launchEnvironment["MOVIX_SECTION"] = "search"
        app.launchEnvironment["MOVIX_QUERY"] = "dune"
        app.launchEnvironment["MOVIX_FAKE_TMDB"] = "1"
        app.launch()
        XCTAssertTrue(app.buttons["Recherche"].waitForExistence(timeout: 20))
        // Le temps que TMDB réponde.
        Thread.sleep(forTimeInterval: 6)
        XCTAssertFalse(railHasFocus(app))
        // Clavier, puis suggestions, puis résultats.
        press(.down, times: 3)
        snapshot("resultats")
        XCTAssertFalse(railHasFocus(app), "↓ depuis le clavier ne mène pas aux résultats")
        press(.select)
        Thread.sleep(forTimeInterval: 2)
        snapshot("fiche")
        XCTAssertFalse(app.buttons["Recherche"].exists, "la fiche ne s'ouvre pas")
        press(.menu)
        Thread.sleep(forTimeInterval: 1)
        snapshot("retour")
        XCTAssertTrue(app.buttons["Recherche"].exists)
        XCTAssertFalse(railHasFocus(app), "au retour de la fiche, le focus est sur le rail")
    }
}
