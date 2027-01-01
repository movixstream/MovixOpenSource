import SwiftUI

/// Affiche d'un titre (rangées, grilles).
struct PosterCard: View {
    let item: MediaItem
    var size: CGSize = Theme.Layout.poster
    /// Coche « Vu » dans un coin (films d'une saga).
    var watched = false
    /// « À suivre » : le prochain film d'une saga.
    var next = false
    @Environment(\.cardState) private var state
    /// Affiche annoncée, mais illisible.
    @State private var missing = false

    var body: some View {
        RemoteImage(url: TmdbImage.poster(item.posterPath), maxPixel: 420, onMissing: { missing = true })
            .frame(width: size.width, height: size.height)
            // Sans affiche, rien d'autre ne dirait quel titre c'est.
            .overlay {
                if missing || item.posterPath == nil {
                    Text(verbatim: item.title)
                        .font(Theme.body(24, weight: .semibold))
                        .foregroundStyle(Theme.text)
                        .multilineTextAlignment(.center)
                        .lineLimit(5)
                        .minimumScaleFactor(0.8)
                        .padding(14)
                }
            }
            .overlay(alignment: .topTrailing) { if watched { WatchedBadge().padding(12) } else if next { NextBadge().padding(12) } }
            .clipShape(RoundedRectangle(cornerRadius: Theme.Layout.cornerRadius))
            .cardFocusEffect(state)
            .accessibilityLabel(watched ? Text("\(item.title), vu") : next ? Text("\(item.title), à suivre") : Text(verbatim: item.title))
    }
}

/// Classement (Top 10) : grand numéro, puis l'affiche.
struct RankCard: View {
    let item: MediaItem
    let rank: Int
    var size: CGFloat = 170
    /// Négatif : l'affiche recouvre un peu le chiffre.
    var gap: CGFloat = -18
    @Environment(\.cardState) private var state

    var body: some View {
        HStack(alignment: .bottom, spacing: gap) {
            Text(verbatim: "\(rank)")
                .font(Theme.display(size, extraBold: true))
                .kerning(rank > 9 ? -size * 0.12 : 0)
                .lineLimit(1)
                // Avec le retrait du bas : le pied du chiffre au ras de l'affiche, à toute taille.
                .padding(.bottom, 28 - size * 0.165)
                .fixedSize()
                .foregroundStyle(Color(hex: 0x2A2A2A))
                .padding(.bottom, -28)
                .zIndex(-1)
                .animation(.easeOut(duration: 0.15), value: state.focused)
            RemoteImage(url: TmdbImage.poster(item.posterPath), maxPixel: 420)
                .frame(width: Theme.Layout.poster.width, height: Theme.Layout.poster.height)
                .clipShape(RoundedRectangle(cornerRadius: Theme.Layout.cornerRadius))
                .cardFocusEffect(state)
        }
        .accessibilityLabel(Text(verbatim: "\(rank). \(item.title)"))
    }
}

/// Carte paysage de « Reprendre » : image, barre rouge, titre et temps restant.
struct ContinueCard: View {
    let entry: ContinueEntry
    let title: String
    let backdropPath: String?
    @Environment(\.cardState) private var state

    var body: some View {
        VStack(alignment: .leading, spacing: 14) {
            ZStack(alignment: .bottom) {
                RemoteImage(url: TmdbImage.landscape(backdropPath), maxPixel: 800)
                ProgressBar(ratio: entry.ratio)
            }
            .frame(width: Theme.Layout.landscape.width, height: Theme.Layout.landscape.height)
            .clipShape(RoundedRectangle(cornerRadius: Theme.Layout.cornerRadius))
            .cardFocusEffect(state)

            VStack(alignment: .leading, spacing: 4) {
                Text(verbatim: title)
                    .font(Theme.body(26, weight: .semibold))
                    .foregroundStyle(Theme.text)
                Text(Format.continueSubtitle(entry))
                    .font(Theme.body(23))
                    .foregroundStyle(Theme.textMuted)
            }
            .lineLimit(1)
            .frame(width: Theme.Layout.landscape.width, alignment: .leading)
            .offset(x: state.focused ? 22 : 0, y: state.focused ? 6 : 0)
            .animation(.spring(response: 0.25, dampingFraction: 0.8), value: state.focused)
        }
    }
}

/// Épisode d'une saison : vignette, numéro, vu ou progression, titre et résumé.
struct EpisodeCard: View {
    let episode: Episode
    let watched: Bool
    let ratio: Double?
    /// Image de la série en mode anime : anime-sama n'en a pas par épisode, et son nom est déjà un numéro.
    var animeBackdrop: URL?
    var anime = false
    @Environment(\.cardState) private var state

    var body: some View {
        VStack(alignment: .leading, spacing: 14) {
            ZStack {
                RemoteImage(url: anime ? animeBackdrop : TmdbImage.still(episode.stillPath), maxPixel: 800)
                VStack {
                    HStack(alignment: .top) {
                        if !anime {
                            Text("É\(episode.number)")
                                .font(Theme.body(24, weight: .bold))
                                .foregroundStyle(Theme.text)
                                .padding(.horizontal, 10)
                                .padding(.vertical, 4)
                                .background(RoundedRectangle(cornerRadius: 8).fill(.black.opacity(0.65)))
                        }
                        Spacer()
                        if watched { WatchedBadge() }
                    }
                    Spacer()
                }
                .padding(16)
                if let ratio, ratio > 0, !watched {
                    VStack { Spacer(); ProgressBar(ratio: ratio) }
                }
            }
            .frame(width: Theme.Layout.still.width, height: Theme.Layout.still.height)
            .clipShape(RoundedRectangle(cornerRadius: Theme.Layout.cornerRadius))
            .cardFocusEffect(state)

            VStack(alignment: .leading, spacing: 6) {
                Text(verbatim: episode.title.isEmpty ? String(localized: "Épisode \(episode.number)", bundle: L10n.bundle) : episode.title)
                    .font(Theme.body(26, weight: .semibold))
                    .foregroundStyle(Theme.text)
                    .lineLimit(1)
                Text(verbatim: Format.episodeSummary(episode))
                    .font(Theme.body(22))
                    .foregroundStyle(Theme.textMuted)
                    .lineLimit(2, reservesSpace: true)
            }
            .frame(width: Theme.Layout.still.width, alignment: .leading)
        }
    }
}

private struct NextBadge: View {
    var body: some View {
        Text("À suivre")
            .font(Theme.body(20, weight: .bold))
            .foregroundStyle(Theme.text)
            .padding(.horizontal, 14)
            .padding(.vertical, 4)
            .background(Capsule().fill(Theme.accent))
    }
}

private struct WatchedBadge: View {
    var body: some View {
        Image(systemName: "checkmark")
            .font(.system(size: 20, weight: .bold))
            .foregroundStyle(Theme.text)
            .frame(width: 38, height: 38)
            .background(Circle().fill(.black.opacity(0.65)))
            .accessibilityLabel(Text("Vu"))
    }
}

struct ProgressBar: View {
    let ratio: Double
    var height: CGFloat = 6

    var body: some View {
        GeometryReader { geo in
            ZStack(alignment: .leading) {
                Rectangle().fill(Color.white.opacity(0.25))
                Rectangle().fill(Theme.accent).frame(width: geo.size.width * min(max(ratio, 0), 1))
            }
        }
        .frame(height: height)
    }
}

/// Carte « Voir tout » en fin de rangée.
struct SeeAllCard: View {
    @Environment(\.cardState) private var state

    var body: some View {
        VStack(spacing: 14) {
            Image(systemName: "arrow.right")
                .font(.system(size: 30, weight: .semibold))
                .foregroundStyle(state.focused ? Theme.background : Theme.text)
                .frame(width: 68, height: 68)
                .background(Circle().fill(state.focused ? Theme.text : .clear))
                .overlay(Circle().strokeBorder(state.focused ? .clear : Theme.text.opacity(0.3), lineWidth: 2))
            Text("Voir tout")
                .font(Theme.body(26, weight: .semibold))
        }
        .foregroundStyle(Theme.text)
        .frame(width: Theme.Layout.poster.width, height: Theme.Layout.poster.height)
        .background(RoundedRectangle(cornerRadius: Theme.Layout.cornerRadius).fill(Theme.surface))
        .cardFocusEffect(state)
    }
}
