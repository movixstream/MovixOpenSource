import XCTest

/// Code parental à la télécommande : création, limite posée sans code, puis
/// code demandé pour la lever. Faux compte : rien ne part au vrai serveur.
@MainActor
final class ParentalCodeTests: XCTestCase {
    private func press(_ button: XCUIRemote.Button) {
        XCUIRemote.shared.press(button)
        Thread.sleep(forTimeInterval: 0.5)
    }

    private func snapshot(_ name: String) {
        let shot = XCTAttachment(screenshot: XCUIScreen.main.screenshot())
        shot.name = name
        shot.lifetime = .keepAlways
        add(shot)
    }

    /// Quatre fois la touche 1, où le focus arrive en premier.
    private func typeOnes(_ focused: XCUIElement) {
        XCTAssertEqual(focused.label, "1")
        for _ in 0..<4 { press(.select) }
        Thread.sleep(forTimeInterval: 1)
    }

    func testLimitCannotBeLiftedWithoutTheCode() {
        let app = XCUIApplication()
        app.launchArguments = ["-AppleLanguages", "(fr)"]
        app.launchEnvironment = ["MOVIX_SECTION": "settings", "MOVIX_OVERLAY": "none", "MOVIX_FAKE_TMDB": "1",
                                 "MOVIX_FAKE_ACCOUNT": "1", "MOVIX_PARENTAL_RESET": "1"]
        app.launch()
        let focused = app.buttons.matching(NSPredicate(format: "hasFocus == true")).firstMatch
        XCTAssertTrue(app.buttons["Compte"].waitForExistence(timeout: 20))
        Thread.sleep(forTimeInterval: 3)
        press(.down)
        XCTAssertEqual(focused.label, "Mode enfant")

        // Créer le code (saisi deux fois).
        press(.right)
        for _ in 0..<3 where focused.label != "Créer un code" { press(.down) }
        XCTAssertEqual(focused.label, "Créer un code")
        press(.select)
        Thread.sleep(forTimeInterval: 1)
        snapshot("creer")
        typeOnes(focused)
        typeOnes(focused)
        XCTAssertTrue(app.buttons["Retirer le code"].waitForExistence(timeout: 5))
        XCTAssertEqual(focused.label, "Changer le code")
        snapshot("code-cree")

        // Poser une limite : sans code.
        press(.up)
        for _ in 0..<4 where focused.label != "12+" { press(.right) }
        for _ in 0..<4 where focused.label != "12+" { press(.left) }
        XCTAssertEqual(focused.label, "12+")
        press(.select)
        Thread.sleep(forTimeInterval: 1.5)
        XCTAssertTrue(app.buttons["12+"].isSelected)

        // La lever : le code est demandé ; Menu ne change rien.
        for _ in 0..<4 where focused.label != "Désactivé" { press(.left) }
        press(.select)
        Thread.sleep(forTimeInterval: 1)
        snapshot("demande")
        XCTAssertTrue(app.staticTexts["Code parental"].exists)
        press(.menu)
        Thread.sleep(forTimeInterval: 1)
        XCTAssertTrue(app.buttons["12+"].isSelected)

        // Bon code : la limite est levée.
        press(.select)
        Thread.sleep(forTimeInterval: 1)
        typeOnes(focused)
        Thread.sleep(forTimeInterval: 1.5)
        XCTAssertTrue(app.buttons["Désactivé"].isSelected)
        XCTAssertEqual(focused.label, "Désactivé")

        // Retirer le code : le focus reste dans la section.
        for _ in 0..<3 where focused.label != "Changer le code" { press(.down) }
        press(.right)
        XCTAssertEqual(focused.label, "Retirer le code")
        press(.select)
        Thread.sleep(forTimeInterval: 1)
        typeOnes(focused)
        Thread.sleep(forTimeInterval: 1)
        XCTAssertFalse(app.buttons["Retirer le code"].exists)
        XCTAssertEqual(focused.label, "Créer un code")
    }

    /// Avec un compte (faux, relié ici puis délié) : profil enfant choisi sans
    /// code ; en sortir, gérer les profils ou se déconnecter le demande.
    func testLeavingAKidProfileNeedsTheCode() {
        let app = XCUIApplication()
        app.launchArguments = ["-AppleLanguages", "(fr)"]
        app.launchEnvironment = ["MOVIX_SECTION": "settings", "MOVIX_OVERLAY": "link", "MOVIX_FAKE_TMDB": "1",
                                 "MOVIX_FAKE_ACCOUNT": "1", "MOVIX_PARENTAL_RESET": "1"]
        app.launch()
        let focused = app.buttons.matching(NSPredicate(format: "hasFocus == true")).firstMatch
        let title = app.staticTexts["Code parental"]
        func go(to label: String, _ direction: XCUIRemote.Button) {
            for _ in 0..<6 where !focused.label.contains(label) { press(direction) }
            XCTAssertTrue(focused.label.contains(label), "\(label) introuvable, focus sur \(focused.label)")
        }
        XCTAssertTrue(app.staticTexts["Profil Camille"].waitForExistence(timeout: 40))
        Thread.sleep(forTimeInterval: 2)

        // Créer le code.
        go(to: "Compte", .left)
        go(to: "Mode enfant", .down)
        press(.right)
        go(to: "Créer un code", .down)
        press(.select)
        Thread.sleep(forTimeInterval: 1)
        typeOnes(focused)
        typeOnes(focused)

        // Vers Léa (12 ans) : sans code.
        go(to: "Mode enfant", .left)
        go(to: "Compte", .up)
        press(.right)
        go(to: "Changer de profil", .up)
        press(.select)
        Thread.sleep(forTimeInterval: 2)
        go(to: "Léa", .right)
        press(.select)
        XCTAssertTrue(app.staticTexts["Profil Léa"].waitForExistence(timeout: 10))
        Thread.sleep(forTimeInterval: 1)

        // De Léa à Camille : code demandé, refusé par Menu.
        if focused.label == "Compte" { press(.right) }
        go(to: "Changer de profil", .up)
        press(.select)
        Thread.sleep(forTimeInterval: 2)
        go(to: "Camille", .left)
        press(.select)
        XCTAssertTrue(title.waitForExistence(timeout: 5))
        snapshot("profil-code")
        press(.menu)
        Thread.sleep(forTimeInterval: 1)
        // « Gérer les profils » dans le choix du profil : aussi.
        go(to: "Gérer les profils", .down)
        press(.select)
        XCTAssertTrue(title.waitForExistence(timeout: 5))
        press(.menu)
        Thread.sleep(forTimeInterval: 1)
        press(.menu)
        XCTAssertTrue(app.staticTexts["Profil Léa"].waitForExistence(timeout: 5))
        Thread.sleep(forTimeInterval: 1)

        // Se déconnecter : code, puis la limite reste sur la télé.
        if focused.label == "Compte" { press(.right) }
        go(to: "Se déconnecter", .right)
        press(.select)
        XCTAssertTrue(title.waitForExistence(timeout: 5))
        typeOnes(focused)
        XCTAssertTrue(app.buttons["Annuler"].firstMatch.waitForExistence(timeout: 5))
        Thread.sleep(forTimeInterval: 1)
        snapshot("deconnexion")
        go(to: "Se déconnecter", .right)
        press(.select)
        XCTAssertTrue(app.buttons["Connecter mon compte"].waitForExistence(timeout: 10))
        Thread.sleep(forTimeInterval: 2)
        XCTAssertEqual(focused.label, "Connecter mon compte")
        press(.left)
        go(to: "Mode enfant", .down)
        XCTAssertTrue(app.buttons["12+"].waitForExistence(timeout: 5))
        XCTAssertTrue(app.buttons["12+"].isSelected)
        snapshot("limite-gardee")
    }
}
