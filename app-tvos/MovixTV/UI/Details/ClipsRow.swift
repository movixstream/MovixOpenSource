import SwiftUI

/// Rangée « Bandes-annonces et bonus » d'une fiche : OK lance la vidéo.
struct ClipsRow: View {
    let clips: [VideoClip]
    let onPlay: (VideoClip) -> Void

    var body: some View {
        VStack(alignment: .leading, spacing: 16) {
            RowTitle(text: Text("Bandes-annonces et bonus"))
                .padding(.leading, -Theme.Layout.contentLeading)
            ScrollView(.horizontal) {
                LazyHStack(alignment: .top, spacing: 36) {
                    ForEach(clips) { clip in
                        Button { onPlay(clip) } label: { ClipCard(clip: clip) }
                            .buttonStyle(CardButtonStyle())
                    }
                }
                .padding(.vertical, 20)
            }
            .scrollClipDisabled()
        }
        .focusSection()
    }
}

/// Vignette YouTube, nom de la vidéo et son genre.
private struct ClipCard: View {
    let clip: VideoClip
    @Environment(\.cardState) private var state

    var body: some View {
        VStack(alignment: .leading, spacing: 14) {
            RemoteImage(url: clip.thumbnail, maxPixel: 800)
                .frame(width: Theme.Layout.still.width, height: Theme.Layout.still.height)
                .clipShape(RoundedRectangle(cornerRadius: Theme.Layout.cornerRadius))
                .cardFocusEffect(state)
            VStack(alignment: .leading, spacing: 4) {
                Text(verbatim: clip.name)
                    .font(Theme.body(26, weight: .semibold))
                    .foregroundStyle(Theme.text)
                Text(kind)
                    .font(Theme.body(23))
                    .foregroundStyle(Theme.textMuted)
            }
            .lineLimit(1)
            .frame(width: Theme.Layout.still.width, alignment: .leading)
            .offset(y: state.focused ? 14 : 0)
            .animation(.easeOut(duration: 0.15), value: state.focused)
        }
        .accessibilityElement(children: .combine)
    }

    private var kind: LocalizedStringKey {
        switch clip.type {
        case "Trailer": "Bande-annonce"
        case "Teaser": "Teaser"
        case "Clip": "Extrait"
        case "Featurette": "Bonus"
        case "Behind the Scenes", "Bloopers": "Coulisses"
        default: "Vidéo"
        }
    }
}
