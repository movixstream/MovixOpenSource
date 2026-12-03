import SwiftUI

enum CatalogSection: String, CaseIterable, Identifiable {
  case home = "Accueil"
  case movies = "Films"
  case series = "Séries"
  case anime = "Animés"

  var id: String { rawValue }

  var specs: [RowSpec] {
    switch self {
    case .home: return RowRegistry.home
    case .movies: return RowRegistry.movies
    case .series: return RowRegistry.series
    case .anime: return RowRegistry.anime
    }
  }
}

struct CatalogPageView: View {
  let section: CatalogSection
  let onOpenSettings: () -> Void

  @EnvironmentObject private var container: AppContainer
  @EnvironmentObject private var library: LocalLibraryStore

  @State private var rows: [CatalogRow] = []
  @State private var isLoading = false
  @State private var errorMessage: String?
  @State private var missingTmdbKey = false
  @State private var selectedItem: MediaItem?
  @State private var selectedCollection: RowSpec?

  var body: some View {
    ScrollView {
      LazyVStack(alignment: .leading, spacing: 24) {
        if missingTmdbKey {
          missingKeyBanner
        } else if isLoading && rows.isEmpty {
          loadingView
        } else if let errorMessage, rows.isEmpty {
          errorView(errorMessage)
        } else {
          if let heroItems = rows.first?.items, !heroItems.isEmpty {
            HeroBannerView(
              items: heroItems,
              onPlay: { item in startDirectPlayback(for: item) },
              onDetails: { item in selectedItem = item }
            )
          }

          if section == .home, !library.continueWatching.isEmpty {
            continueWatchingRow
          }

          ForEach(rows) { row in
            MediaRowView(
              row: row,
              onSelect: { item in selectedItem = item },
              onSeeAll: { spec in selectedCollection = spec }
            )
          }
        }
      }
      .padding(.bottom, 32)
    }
    .background(MovixColors.ink.ignoresSafeArea())
    .background(
      Group {
        NavigationLink(
          isActive: Binding(
            get: { selectedItem != nil },
            set: { if !$0 { selectedItem = nil } }
          ),
          destination: {
            if let item = selectedItem {
              DetailsView(item: item)
            }
          },
          label: { EmptyView() }
        )
        .hidden()

        NavigationLink(
          isActive: Binding(
            get: { selectedCollection != nil },
            set: { if !$0 { selectedCollection = nil } }
          ),
          destination: {
            if let spec = selectedCollection {
              CollectionGridView(spec: spec)
            }
          },
          label: { EmptyView() }
        )
        .hidden()
      }
    )
    .refreshable {
      await loadRows(force: true)
    }
    .task(id: "\(section.rawValue)-\(library.userTmdbKey)") {
      await loadRows(force: false)
    }
  }

  private var continueWatchingRow: some View {
    VStack(alignment: .leading, spacing: 10) {
      Text("Reprendre")
        .font(MovixFonts.display(18, extraBold: false))
        .foregroundColor(MovixColors.text)
        .padding(.horizontal, 16)

      ScrollView(.horizontal, showsIndicators: false) {
        LazyHStack(spacing: 12) {
          ForEach(library.continueWatching) { progress in
            Button {
              container.play(
                PlayRequest(
                  type: progress.item.type,
                  tmdbId: progress.item.id,
                  title: progress.item.title,
                  posterPath: progress.item.posterPath,
                  backdropPath: progress.item.backdropPath,
                  season: progress.season,
                  episode: progress.episode,
                  episodeTitle: progress.episodeTitle,
                  imdbId: nil,
                  isAnimation: false
                )
              )
            } label: {
              ContinueWatchingCard(progress: progress)
            }
            .buttonStyle(.plain)
            .contextMenu {
              Button("Voir la fiche") {
                selectedItem = progress.item
              }
              Button("Retirer de Reprendre", role: .destructive) {
                library.clearProgress(for: progress.key)
              }
            }
          }
        }
        .padding(.horizontal, 16)
      }
    }
  }

  private var missingKeyBanner: some View {
    VStack(spacing: 16) {
      MovixMarkView(size: 38)
      Text("Clé TMDB requise")
        .font(MovixFonts.display(22))
        .foregroundColor(MovixColors.text)
      Text("Cette build ne contient pas de clé TMDB intégrée. Ajoute ta clé TMDB v3 dans les réglages pour charger le catalogue.")
        .font(MovixFonts.body(14))
        .foregroundColor(MovixColors.muted)
        .multilineTextAlignment(.center)
      Button {
        onOpenSettings()
      } label: {
        Text("Ouvrir les réglages")
          .font(MovixFonts.body(14, weight: .semibold))
          .foregroundColor(MovixColors.ink)
          .padding(.horizontal, 20)
          .padding(.vertical, 11)
          .background(MovixColors.text)
          .clipShape(Capsule())
      }
    }
    .frame(maxWidth: .infinity)
    .padding(32)
    .padding(.top, 80)
  }

  private var loadingView: some View {
    VStack(spacing: 14) {
      ProgressView()
        .tint(MovixColors.red)
        .scaleEffect(1.2)
      Text("Chargement du catalogue…")
        .font(MovixFonts.body(13))
        .foregroundColor(MovixColors.muted)
    }
    .frame(maxWidth: .infinity)
    .padding(.top, 160)
  }

  private func errorView(_ message: String) -> some View {
    VStack(spacing: 14) {
      Image(systemName: "wifi.exclamationmark")
        .font(.largeTitle)
        .foregroundColor(MovixColors.red)
      Text(message)
        .font(MovixFonts.body(14))
        .foregroundColor(MovixColors.muted)
        .multilineTextAlignment(.center)
      Button("Réessayer") {
        Task { await loadRows(force: true) }
      }
      .font(MovixFonts.body(14, weight: .semibold))
      .foregroundColor(MovixColors.text)
      .padding(.horizontal, 18)
      .padding(.vertical, 10)
      .background(MovixColors.chip)
      .clipShape(Capsule())
    }
    .frame(maxWidth: .infinity)
    .padding(32)
    .padding(.top, 100)
  }

  private func loadRows(force: Bool) async {
    if !force, !rows.isEmpty { return }
    isLoading = true
    errorMessage = nil
    missingTmdbKey = false
    do {
      let loaded = try await container.catalog.fetchRows(section.specs)
      rows = loaded
    } catch TmdbClientError.missingApiKey {
      missingTmdbKey = true
    } catch {
      errorMessage = error.localizedDescription
    }
    isLoading = false
  }

  private func startDirectPlayback(for item: MediaItem) {
    let saved = library.latestProgress(for: item)
    container.play(
      PlayRequest(
        type: item.type,
        tmdbId: item.id,
        title: item.title,
        posterPath: item.posterPath,
        backdropPath: item.backdropPath,
        season: item.type == .tv ? (saved?.season ?? 1) : nil,
        episode: item.type == .tv ? (saved?.episode ?? 1) : nil,
        episodeTitle: saved?.episodeTitle,
        imdbId: nil,
        isAnimation: false
      )
    )
  }
}
