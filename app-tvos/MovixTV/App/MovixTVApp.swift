import SwiftUI
import UIKit

@main
struct MovixTVApp: App {
    @State private var model: AppModel
    @Environment(\.scenePhase) private var scenePhase

    init() {
        // Avant le modèle : il lance les premières requêtes.
        SecureDns.start()
        _model = State(initialValue: AppModel())
    }

    var body: some Scene {
        WindowGroup {
            RootView()
                .environment(model)
                .preferredColorScheme(.dark)
                .tint(Theme.accent)
        }
        .onChange(of: scenePhase) { old, phase in
            switch phase {
            case .active:
                SecureDns.check()
                model.sync.onForeground()
                Task { await model.updates.checkIfDue() }
            case .background:
                model.sync.onBackground()
                model.store.flush()
                // Top Shelf : « Reprendre » du profil en cours, le temps que le système accorde.
                let task = UIApplication.shared.beginBackgroundTask(withName: "topshelf")
                Task {
                    await model.publishTopShelf()
                    UIApplication.shared.endBackgroundTask(task)
                }
            default:
                if old == .active { model.store.flush() }
            }
        }
    }
}
