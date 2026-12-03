import SwiftUI

struct PosterCard: View {
  let item: MediaItem
  var rank: Int? = nil
  var width: CGFloat = 120

  var body: some View {
    VStack(alignment: .leading, spacing: 6) {
      ZStack(alignment: .bottomLeading) {
        AsyncCachedImage(url: item.posterURL(width: "w342")) {
          ZStack {
            MovixColors.panel
            Image(systemName: "film")
              .font(.title2)
              .foregroundColor(MovixColors.dim)
          }
        }
        .frame(width: width, height: width * 1.5)
        .clipShape(RoundedRectangle(cornerRadius: 10, style: .continuous))
        .overlay(
          RoundedRectangle(cornerRadius: 10, style: .continuous)
            .stroke(MovixColors.line.opacity(0.6), lineWidth: 0.75)
        )

        if let rank {
          Text("\(rank)")
            .font(MovixFonts.display(36))
            .foregroundColor(MovixColors.text)
            .shadow(color: .black.opacity(0.9), radius: 6, x: 0, y: 2)
            .padding(.horizontal, 8)
            .padding(.vertical, 2)
        } else if let rating = item.rating {
          HStack(spacing: 3) {
            Image(systemName: "star.fill")
              .font(.system(size: 9))
              .foregroundColor(MovixColors.gold)
            Text(String(format: "%.1f", rating))
              .font(MovixFonts.body(11, weight: .semibold))
              .foregroundColor(MovixColors.text)
          }
          .padding(.horizontal, 6)
          .padding(.vertical, 3)
          .background(.black.opacity(0.75))
          .clipShape(Capsule())
          .padding(6)
        }
      }

      Text(item.title)
        .font(MovixFonts.body(12.5, weight: .semibold))
        .foregroundColor(MovixColors.text)
        .lineLimit(1)
        .frame(width: width, alignment: .leading)
    }
  }
}

struct ContinueWatchingCard: View {
  let progress: WatchProgress
  var width: CGFloat = 220

  var body: some View {
    VStack(alignment: .leading, spacing: 6) {
      ZStack(alignment: .bottomLeading) {
        AsyncCachedImage(url: progress.item.backdropURL(width: "w500") ?? progress.item.posterURL(width: "w342")) {
          MovixColors.panel
        }
        .frame(width: width, height: width * 9 / 16)
        .clipShape(RoundedRectangle(cornerRadius: 10, style: .continuous))

        LinearGradient(
          colors: [.clear, .black.opacity(0.75)],
          startPoint: .center,
          endPoint: .bottom
        )
        .clipShape(RoundedRectangle(cornerRadius: 10, style: .continuous))

        VStack(alignment: .leading, spacing: 6) {
          HStack {
            Image(systemName: "play.circle.fill")
              .font(.system(size: 26))
              .foregroundColor(MovixColors.text)
            Spacer()
            if let remaining = progress.remainingText {
              Text(remaining)
                .font(MovixFonts.body(10.5, weight: .medium))
                .foregroundColor(MovixColors.soft)
                .padding(.horizontal, 7)
                .padding(.vertical, 3)
                .background(.black.opacity(0.65))
                .clipShape(Capsule())
            }
          }
          .padding(.horizontal, 8)

          GeometryReader { geo in
            ZStack(alignment: .leading) {
              Capsule().fill(Color.white.opacity(0.28))
              Capsule()
                .fill(MovixColors.red)
                .frame(width: geo.size.width * progress.fraction)
            }
          }
          .frame(height: 3)
          .padding(.horizontal, 8)
          .padding(.bottom, 8)
        }
      }
      .frame(width: width, height: width * 9 / 16)
      .overlay(
        RoundedRectangle(cornerRadius: 10, style: .continuous)
          .stroke(MovixColors.line.opacity(0.6), lineWidth: 0.75)
      )

      Text(progress.item.title)
        .font(MovixFonts.body(13, weight: .semibold))
        .foregroundColor(MovixColors.text)
        .lineLimit(1)
        .frame(width: width, alignment: .leading)

      if let s = progress.season, let e = progress.episode {
        Text("S\(s) E\(e)" + (progress.episodeTitle.map { " · \($0)" } ?? ""))
          .font(MovixFonts.body(11.5))
          .foregroundColor(MovixColors.muted)
          .lineLimit(1)
          .frame(width: width, alignment: .leading)
      }
    }
  }
}
