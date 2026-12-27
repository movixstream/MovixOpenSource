import SwiftUI

@main
struct MovixTVApp: App {
    @State private var model = AppModel()
    @Environment(\.scenePhase) private var scenePhase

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
                model.sync.onForeground()
                Task { await model.updates.checkIfDue() }
            case .background:
                model.sync.onBackground()
                model.store.flush()
            default:
                if old == .active { model.store.flush() }
            }
        }
    }
}
