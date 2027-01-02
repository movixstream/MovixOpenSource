import SwiftUI
import UIKit

/// Retient l'élément quitté pour aller au menu. SwiftUI ne sait pas rendre le
/// focus à « la dernière carte » sans connaître chaque carte ; UIKit, si.
final class FocusMemory {
    private weak var previous: (any UIFocusItem)?
    private weak var kept: (any UIFocusItem)?

    func moved(_ note: Notification) {
        let context = note.userInfo?[UIFocusSystem.focusUpdateContextUserInfoKey] as? UIFocusUpdateContext
        previous = context?.previouslyFocusedItem
    }

    func keep() { kept = previous }

    func forget() { kept = nil }

    /// `false` : la carte n'est plus à l'écran.
    func restore() -> Bool {
        let scenes = UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }
        guard let kept, kept.canBecomeFocused, let system = scenes.compactMap(\.focusSystem).first else { return false }
        system.requestFocusUpdate(to: kept)
        return true
    }
}
