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
                ForEach(Array(Self.parts.enumerated()), id: \.offset) { _, part in
                    SettingsToggle(title: Text(part.label), isOn: current[keyPath: part.path], width: SettingsLayout.width - 48) {
                        var next = current
                        next[keyPath: part.path].toggle()
                        save(next)
                    }
                    .padding(.leading, 48)
                }
            }
        }
    }

    private func save(_ value: AntiSpoiler) { model.store.set(AntiSpoiler.key, value.encoded) }
}
