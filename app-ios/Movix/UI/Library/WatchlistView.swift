import SwiftUI

struct WatchlistView: View {
  @EnvironmentObject private var container: AppContainer
  @EnvironmentObject private var library: LocalLibraryStore
  @State private var selectedItem: MediaItem?

  private let columns = [
    GridItem(.adaptive(minimum: 110, maximum: 150), spacing: 12)
  ]

  var body: some View {
    ScrollView {
      VStack(alignment: .leading, spacing: 24) {
        if !library.continueWatching.isEmpty {
          VStack(alignment: .leading, spacing: 10) {
            Text("En cours")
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
                }
              }
              .padding(.horizontal, 16)
            }
          }
        }

        VStack(alignment: .leading, spacing: 12) {
          Text("Ma liste")
            .font(MovixFonts.display(18, extraBold: false))
            .foregroundColor(MovixColors.text)
            .padding(.horizontal, 16)

          if library.watchlist.isEmpty {
            VStack(spacing: 10) {
              Image(systemName: "bookmark")
                .font(.largeTitle)
                .foregroundColor(MovixColors.dim)
              Text("Ta liste est vide")
                .font(MovixFonts.body(15, weight: .semibold))
                .foregroundColor(MovixColors.text)
              Text("Ajoute des films ou séries depuis leur fiche pour les retrouver ici.")
                .font(MovixFonts.body(13))
                .foregroundColor(MovixColors.muted)
                .multilineTextAlignment(.center)
            }
            .frame(maxWidth: .infinity)
            .padding(32)
            .padding(.top, 30)
          } else {
            LazyVGrid(columns: columns, spacing: 16) {
              ForEach(library.watchlist, id: \.key) { item in
                Button {
                  selectedItem = item
                } label: {
                  PosterCard(item: item, width: 112)
                }
                .buttonStyle(.plain)
              }
            }
            .padding(.horizontal, 16)
          }
        }
      }
      .padding(.vertical, 16)
    }
    .background(MovixColors.ink.ignoresSafeArea())
    .navigationTitle("Bibliothèque")
    .background(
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
    )
  }
}
