import SwiftUI

/// Anti-spoiler, le même réglage que sur le site : ce qui est masqué d'un épisode pas encore vu.
struct SpoilerSettings: View {
    @Environment(AppModel.self) private var model

    private static let parts: [(path: WritableKeyPath<AntiSpoiler, Bool>, label: LocalizedStringKey)] = [
        (\.episodeNames, "Titres"), (\.episodeImages, "Images"), (\.episodeOverviews, "Résumés"),
        (\.nextEpisodeInfo, "Prochain épisode"),
    ]

    var body: some View {
        let current = AntiSpoiler.read(model.store.values)
        VStack(alignment: .leading, spacing: 16) {
            SettingsToggle(title: Text("Anti-spoil"),
                           detail: "Masque les épisodes pas encore vus. Réglage suivi sur le site.",
                           isOn: current.enabled) { save(current.toggled()) }
            if current.enabled {
                SettingsChoiceRow(label: "Ce qui est masqué") {
                    ForEach(Array(Self.parts.enumerated()), id: \.offset) { _, part in
                        let on = current[keyPath: part.path]
                        Button {
                            var next = current
                            next[keyPath: part.path].toggle()
                            save(next)
                        } label: {
                            if on { Label(part.label, systemImage: "checkmark") } else { Text(part.label) }
                        }
                        .buttonStyle(PillButtonStyle(selected: on, compact: true))
                    }
                }
            }
        }
    }

    private func save(_ value: AntiSpoiler) { model.store.set(AntiSpoiler.key, value.encoded) }
}
