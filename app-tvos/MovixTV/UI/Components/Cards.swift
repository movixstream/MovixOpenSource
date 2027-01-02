import SwiftUI

/// Affiche d'un titre (rangées, grilles).
struct PosterCard: View {
    let item: MediaItem
    var size: CGSize = Theme.Layout.poster
    /// Coche « Vu » dans un coin (films d'une saga).
    var watched = false
    /// « À suivre » : le prochain film d'une saga.
    var next = false
    /// « Actuel » : le film de la fiche ouverte.
    var current = false
    /// Titre « En cours » : barre de progression, et « Nouvelle saison » s'il y en a une.
    var started: ContinueEntry?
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
            .overlay(alignment: .topTrailing) {
                if current { CornerBadge(text: "Actuel").padding(12) } else if watched { WatchedBadge().padding(12) } else if next { CornerBadge(text: "À suivre").padding(12) }
            }
            .overlay(alignment: .top) {
                if started?.newSeason == true {
                    Text("Nouvelle saison")
                        .font(Theme.body(20, weight: .bold))
                        .foregroundStyle(Theme.text)
                        .lineLimit(1)
                        .minimumScaleFactor(0.8)
                        .frame(maxWidth: .infinity)
                        .padding(.vertical, 4)
                        .background(RoundedRectangle(cornerRadius: 8).fill(.black.opacity(0.7)))
                        .padding(8)
                }
            }
            .overlay(alignment: .bottom) {
                if let ratio = started?.ratio, ratio > 0 { ProgressBar(ratio: ratio) }
            }
            .clipShape(RoundedRectangle(cornerRadius: Theme.Layout.cornerRadius))
            .cardFocusEffect(state)
            .accessibilityLabel(started?.newSeason == true ? Text("\(item.title), nouvelle saison") : current ? Text("\(item.title), actuel") : watched ? Text("\(item.title), vu") : next ? Text("\(item.title), à suivre") : Text(verbatim: item.title))
    }
}

/// Classement (Top 10) : grand numéro, puis l'affiche.
struct RankCard: View {
    let item: MediaItem
    let rank: Int
    var size: CGFloat = 128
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
                .foregroundStyle(Theme.line)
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
    /// Nom de l'épisode, sauf si l'anti-spoil le cache.
    var episodeTitle: String?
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
                // Une place même vide : toutes les cartes gardent la même hauteur.
                Text(verbatim: Format.continueSubtitle(entry, title: episodeTitle) ?? " ")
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
    /// Image de la série, quand l'épisode n'en a pas.
    var show: URL?
    /// L'anti-spoil cache son image.
    var hidesImage = false
    var hidesOverview = false
    /// Mode anime : anime-sama n'a pas d'image par épisode, et son nom est déjà un numéro.
    var anime = false
    @Environment(\.cardState) private var state

    var body: some View {
        VStack(alignment: .leading, spacing: 14) {
            ZStack {
                if hidesImage {
                    Theme.surface
                    VStack(spacing: 10) {
                        Image(systemName: "eye.slash").font(.system(size: 36))
                        Text("Image masquée").font(Theme.body(22, weight: .medium))
                    }
                    .foregroundStyle(Theme.textMuted)
                } else {
                    RemoteImage(url: (anime ? nil : TmdbImage.still(episode.stillPath)) ?? show, maxPixel: 800)
                }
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
                if let ratio, ratio > 0, ratio < Library.finishedRatio, !watched {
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
                Text(verbatim: Format.episodeSummary(episode, hidden: hidesOverview))
                    .font(Theme.body(22))
                    .foregroundStyle(Theme.textMuted)
                    .lineLimit(2, reservesSpace: true)
            }
            .frame(width: Theme.Layout.still.width, alignment: .leading)
        }
    }
}

private struct CornerBadge: View {
    let text: LocalizedStringKey

    var body: some View {
        Text(text)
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
            Image(systemName: "chevron.right")
                .font(.system(size: 30, weight: .semibold))
                .foregroundStyle(state.focused ? Theme.background : Theme.text)
                .frame(width: 68, height: 68)
                .background(Circle().fill(state.focused ? Theme.text : Theme.chip))
            Text("Voir tout")
                .font(Theme.body(26, weight: .semibold))
        }
        .foregroundStyle(Theme.text)
        .frame(width: Theme.Layout.poster.width, height: Theme.Layout.poster.height)
        .background(RoundedRectangle(cornerRadius: Theme.Layout.cornerRadius).fill(Theme.surface))
        .overlay(RoundedRectangle(cornerRadius: Theme.Layout.cornerRadius).strokeBorder(Theme.line, lineWidth: 2))
        .cardFocusEffect(state)
    }
}
