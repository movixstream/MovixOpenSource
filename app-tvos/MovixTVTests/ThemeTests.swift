import SwiftUI
import Testing
import UIKit
@testable import MovixTV

struct ThemeTests {
    /// Chaque graisse doit être enregistrée sous son propre nom : deux fichiers
    /// au même nom PostScript se masqueraient (voir `scripts/build-fonts.py`).
    @Test(arguments: Theme.FontName.all)
    func embeddedFontIsRegistered(_ name: String) {
        #expect(UIFont(name: name, size: 20) != nil)
    }

    @Test func hexColorMatchesMockup() {
        let resolved = Theme.accent.resolve(in: EnvironmentValues())
        #expect(abs(Double(resolved.red) - 220.0 / 255) < 0.001)
        #expect(abs(Double(resolved.green) - 38.0 / 255) < 0.001)
        #expect(abs(Double(resolved.blue) - 38.0 / 255) < 0.001)
    }

    @Test func logoIsInAssetCatalog() {
        #expect(UIImage(named: "MovixMark") != nil)
    }
}
