import SwiftUI

/// Anti-spoiler, le même réglage que sur le site : ce qui est masqué d'un épisode pas encore vu.
struct SpoilerSettings: View {
    @Environment(AppModel.self) private var model

    private static let parts: [(path: WritableKeyPath<AntiSpoiler, Bool>, label: LocalizedStringKey)] = [
        (\.episodeNames, "Titres"), (\.episodeImages, "Images"), (\.episodeOverviews, "Résumés"),
    ]

    var body: some View {
        let current = AntiSpoiler.read(model.store.values)
        VStack(alignment: .leading, spacing: 16) {
            VStack(alignment: .leading, spacing: 6) {
                Text("Anti-spoiler")
                    .font(Theme.body(30, weight: .semibold))
                    .foregroundStyle(Theme.text)
                Text("Masque les épisodes pas encore vus. Réglage suivi sur le site.")
                    .font(Theme.body(24))
                    .foregroundStyle(Theme.textMuted)
            }
            HStack(spacing: 16) {
                Button { save(current.toggled()) } label: { Text(current.enabled ? "Activé" : "Désactivé") }
                    .buttonStyle(PillButtonStyle(selected: current.enabled))
                if current.enabled {
                    ForEach(Array(Self.parts.enumerated()), id: \.offset) { _, part in
                        Button {
                            var next = current
                            next[keyPath: part.path].toggle()
                            save(next)
                        } label: {
                            Label(part.label, systemImage: current[keyPath: part.path] ? "eye.slash" : "eye")
                        }
                        .buttonStyle(PillButtonStyle(selected: current[keyPath: part.path]))
                    }
                }
            }
            .focusSection()
        }
    }

    private func save(_ value: AntiSpoiler) { model.store.set(AntiSpoiler.key, value.encoded) }
}
