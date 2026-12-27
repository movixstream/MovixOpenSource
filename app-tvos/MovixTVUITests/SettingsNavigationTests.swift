import XCTest

/// Réglages à la télécommande : la section suit le focus dans la colonne de
/// gauche, → entre dans son contenu, ← revient sur elle.
@MainActor
final class SettingsNavigationTests: XCTestCase {
    private func press(_ button: XCUIRemote.Button, times: Int = 1) {
        for _ in 0..<times {
            XCUIRemote.shared.press(button)
            Thread.sleep(forTimeInterval: 0.6)
        }
    }

    func testPaneFollowsFocusAndLeftComesBackToIt() {
        let app = XCUIApplication()
        app.launchArguments = ["-AppleLanguages", "(fr)"]
        app.launchEnvironment = ["MOVIX_SECTION": "settings", "MOVIX_OVERLAY": "none", "MOVIX_FAKE_TMDB": "1"]
        app.launch()
        let focused = app.buttons.matching(NSPredicate(format: "hasFocus == true")).firstMatch
        XCTAssertTrue(app.buttons["Compte"].waitForExistence(timeout: 20))
        Thread.sleep(forTimeInterval: 3)
        XCTAssertEqual(focused.label, "Compte")
        for (index, name) in ["Mode enfant", "Lecture", "Sous-titres", "Couleur d'accent", "Rangées de l'accueil",
                              "Menu de gauche", "VIP", "Clé TMDB", "Langue"].enumerated() {
            press(.down)
            XCTAssertEqual(focused.label, name)
            let shot = XCTAttachment(screenshot: XCUIScreen.main.screenshot())
            shot.name = "reglages-\(index + 2)"
            shot.lifetime = .keepAlways
            add(shot)
            press(.right)
            XCTAssertNotEqual(focused.label, name, "→ n'entre pas dans « \(name) »")
            press(.down)
            for _ in 0..<6 where focused.label != name { press(.left) }
            XCTAssertEqual(focused.label, name, "← ne revient pas sur « \(name) »")
        }
    }
}
