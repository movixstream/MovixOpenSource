import SwiftUI

/// Écran racine. Phase 0 : logo et nom ; le rail et l'accueil arrivent en phase 1.
struct RootView: View {
    var body: some View {
        ZStack {
            Theme.background.ignoresSafeArea()
            VStack(spacing: 32) {
                Image("MovixMark")
                    .resizable()
                    .scaledToFit()
                    .frame(width: 180, height: 180)
                    .accessibilityHidden(true)
                Text(verbatim: "Movix")
                    .font(Theme.display(96, extraBold: true))
                    .foregroundStyle(Theme.text)
                Text("Bientôt sur Apple TV")
                    .font(Theme.body(32, weight: .medium))
                    .foregroundStyle(Theme.textMuted)
            }
        }
    }
}

#Preview {
    RootView()
}
