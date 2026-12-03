import SwiftUI

struct HeroBannerView: View {
  let items: [MediaItem]
  let onPlay: (MediaItem) -> Void
  let onDetails: (MediaItem) -> Void

  @EnvironmentObject private var library: LocalLibraryStore
  @State private var currentIndex = 0

  var body: some View {
    let featured = Array(items.prefix(5))
    if featured.isEmpty {
      EmptyView()
    } else {
      TabView(selection: $currentIndex) {
        ForEach(Array(featured.enumerated()), id: \.element.key) { index, item in
          heroSlide(item)
            .tag(index)
        }
      }
      .tabViewStyle(.page(indexDisplayMode: .automatic))
      .frame(height: 410)
    }
  }

  private func heroSlide(_ item: MediaItem) -> some View {
    ZStack(alignment: .bottomLeading) {
      // L'image en .fill déborde de sa largeur proposée : posée en overlay
      // d'un Color.clear, elle ne dicte plus la largeur du slide et le texte
      // reste dans l'écran.
      Color.clear
        .overlay(
          AsyncCachedImage(url: item.backdropURL(width: "w1280") ?? item.posterURL(width: "w500")) {
            MovixColors.panel
          }
        )
        .clipped()

      LinearGradient(
        colors: [
          MovixColors.ink.opacity(0.25),
          .clear,
          MovixColors.ink.opacity(0.82),
          MovixColors.ink,
        ],
        startPoint: .top,
        endPoint: .bottom
      )

      VStack(alignment: .leading, spacing: 8) {
        HStack(spacing: 8) {
          Text(item.type == .movie ? "FILM" : "SÉRIE")
            .font(MovixFonts.body(11, weight: .bold))
            .foregroundColor(MovixColors.red)
            .tracking(1)

          if let year = item.year {
            Text("· \(year)")
              .font(MovixFonts.body(12, weight: .medium))
              .foregroundColor(MovixColors.soft)
          }

          if let rating = item.rating {
            HStack(spacing: 3) {
              Image(systemName: "star.fill")
                .font(.system(size: 10))
                .foregroundColor(MovixColors.gold)
              Text(String(format: "%.1f", rating))
                .font(MovixFonts.body(12, weight: .semibold))
                .foregroundColor(MovixColors.text)
            }
          }
        }

        Text(item.title)
          .font(MovixFonts.display(26))
          .foregroundColor(MovixColors.text)
          .lineLimit(2)

        if !item.overview.isEmpty {
          Text(item.overview)
            .font(MovixFonts.body(13))
            .foregroundColor(MovixColors.soft)
            .lineLimit(2)
        }

        HStack(spacing: 10) {
          Button {
            onPlay(item)
          } label: {
            Label("Lire", systemImage: "play.fill")
              .font(MovixFonts.body(14, weight: .semibold))
              .foregroundColor(MovixColors.ink)
              .padding(.horizontal, 18)
              .padding(.vertical, 10)
              .background(MovixColors.text)
              .clipShape(Capsule())
          }

          Button {
            onDetails(item)
          } label: {
            Label("Infos", systemImage: "info.circle")
              .font(MovixFonts.body(14, weight: .semibold))
              .foregroundColor(MovixColors.text)
              .padding(.horizontal, 16)
              .padding(.vertical, 10)
              .background(MovixColors.chip)
              .clipShape(Capsule())
          }

          Button {
            library.toggleWatchlist(item)
          } label: {
            Image(systemName: library.isInWatchlist(item) ? "checkmark" : "plus")
              .font(.system(size: 15, weight: .bold))
              .foregroundColor(MovixColors.text)
              .frame(width: 40, height: 40)
              .background(MovixColors.chip)
              .clipShape(Circle())
          }
          .accessibilityLabel("Ma liste")
        }
        .padding(.top, 4)
      }
      .frame(maxWidth: .infinity, alignment: .leading)
      .padding(.horizontal, 16)
      .padding(.bottom, 34)
    }
    .frame(maxWidth: .infinity)
    .clipped()
    .contentShape(Rectangle())
    .onTapGesture {
      onDetails(item)
    }
  }
}
