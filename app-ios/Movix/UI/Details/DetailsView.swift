import SwiftUI

struct DetailsView: View {
  let item: MediaItem

  @EnvironmentObject private var container: AppContainer
  @EnvironmentObject private var library: LocalLibraryStore

  @State private var details: TmdbDetails?
  @State private var selectedSeason: Int = 1
  @State private var seasonData: TmdbSeason?
  @State private var isLoading = true
  @State private var errorMessage: String?

  @State private var nextItem: MediaItem?
  @State private var selectedPerson: TmdbCast?

  var body: some View {
    ScrollView {
      if isLoading && details == nil {
        ProgressView()
          .tint(MovixColors.red)
          .frame(maxWidth: .infinity)
          .padding(.top, 140)
      } else if let errorMessage, details == nil {
        VStack(spacing: 12) {
          Text(errorMessage)
            .font(MovixFonts.body(14))
            .foregroundColor(MovixColors.muted)
          Button("Réessayer") {
            Task { await loadDetails() }
          }
          .foregroundColor(MovixColors.red)
        }
        .padding(32)
      } else {
        content
      }
    }
    .background(MovixColors.ink.ignoresSafeArea())
    .navigationBarTitleDisplayMode(.inline)
    .background(
      Group {
        NavigationLink(
          isActive: Binding(
            get: { nextItem != nil },
            set: { if !$0 { nextItem = nil } }
          ),
          destination: {
            if let next = nextItem {
              DetailsView(item: next)
            }
          },
          label: { EmptyView() }
        )
        .hidden()

        NavigationLink(
          isActive: Binding(
            get: { selectedPerson != nil },
            set: { if !$0 { selectedPerson = nil } }
          ),
          destination: {
            if let person = selectedPerson {
              PersonView(personId: person.id, initialName: person.name)
            }
          },
          label: { EmptyView() }
        )
        .hidden()
      }
    )
    .task(id: item.key) {
      await loadDetails()
    }
  }

  private var content: some View {
    VStack(alignment: .leading, spacing: 20) {
      headerBanner

      VStack(alignment: .leading, spacing: 14) {
        actionButtons

        if let overview = details?.overview, !overview.isEmpty {
          Text(overview)
            .font(MovixFonts.body(14))
            .foregroundColor(MovixColors.soft)
            .fixedSize(horizontal: false, vertical: true)
        }

        if let genres = details?.genres, !genres.isEmpty {
          ScrollView(.horizontal, showsIndicators: false) {
            HStack(spacing: 8) {
              ForEach(genres) { genre in
                Text(genre.name)
                  .font(MovixFonts.body(12, weight: .medium))
                  .foregroundColor(MovixColors.soft)
                  .padding(.horizontal, 10)
                  .padding(.vertical, 5)
                  .background(MovixColors.panel)
                  .clipShape(Capsule())
              }
            }
          }
        }
      }
      .padding(.horizontal, 16)

      if item.type == .tv {
        episodesSection
      }

      if let cast = details?.credits?.cast, !cast.isEmpty {
        castSection(Array(cast.prefix(15)))
      }

      let related = (details?.recommendations?.results ?? details?.similar?.results ?? [])
        .compactMap { $0.toMediaItem(fallback: item.type) }
      if !related.isEmpty {
        relatedSection(Array(related.prefix(15)))
      }
    }
    .padding(.bottom, 32)
  }

  private var headerBanner: some View {
    ZStack(alignment: .bottomLeading) {
      // Même principe que HeroBannerView : l'image ne doit pas élargir la page.
      Color.clear
        .frame(height: 280)
        .frame(maxWidth: .infinity)
        .overlay(
          AsyncCachedImage(url: item.backdropURL(width: "w1280") ?? item.posterURL(width: "w500")) {
            MovixColors.panel
          }
        )
        .clipped()

      LinearGradient(
        colors: [.clear, MovixColors.ink.opacity(0.85), MovixColors.ink],
        startPoint: .top,
        endPoint: .bottom
      )

      VStack(alignment: .leading, spacing: 6) {
        Text(details?.displayTitle.isEmpty == false ? details!.displayTitle : item.title)
          .font(MovixFonts.display(26))
          .foregroundColor(MovixColors.text)
          .lineLimit(3)
          .fixedSize(horizontal: false, vertical: true)

        HStack(spacing: 10) {
          if let year = details?.year ?? item.year {
            Text(year)
          }
          if let runtime = details?.displayRuntimeMinutes, runtime > 0 {
            Text("· \(runtime) min")
          }
          if item.type == .tv, let seasonsCount = details?.numberOfSeasons {
            Text("· \(seasonsCount) saison\(seasonsCount > 1 ? "s" : "")")
          }
          if let rating = details?.voteAverage ?? item.rating, rating > 0 {
            HStack(spacing: 3) {
              Image(systemName: "star.fill")
                .font(.system(size: 11))
                .foregroundColor(MovixColors.gold)
              Text(String(format: "%.1f", rating))
            }
          }
        }
        .font(MovixFonts.body(13, weight: .medium))
        .foregroundColor(MovixColors.muted)
      }
      .frame(maxWidth: .infinity, alignment: .leading)
      .padding(.horizontal, 16)
      .padding(.bottom, 12)
    }
    .frame(maxWidth: .infinity)
    .clipped()
  }

  private var actionButtons: some View {
    let savedProgress = library.latestProgress(for: item)
    let isSaved = library.isInWatchlist(item)

    return HStack(spacing: 10) {
      Button {
        playPrimary(savedProgress: savedProgress)
      } label: {
        Label(primaryPlayLabel(savedProgress), systemImage: "play.fill")
          .font(MovixFonts.body(14, weight: .semibold))
          .foregroundColor(MovixColors.ink)
          .frame(maxWidth: .infinity)
          .padding(.vertical, 12)
          .background(MovixColors.text)
          .clipShape(Capsule())
      }

      Button {
        library.toggleWatchlist(item)
      } label: {
        Image(systemName: isSaved ? "checkmark" : "plus")
          .font(.system(size: 16, weight: .bold))
          .foregroundColor(MovixColors.text)
          .frame(width: 44, height: 44)
          .background(MovixColors.panel)
          .clipShape(Circle())
      }
      .accessibilityLabel("Ma liste")

      if let trailer = details?.bestTrailer,
         let url = URL(string: "https://www.youtube.com/watch?v=\(trailer.key)") {
        Link(destination: url) {
          Image(systemName: "film")
            .font(.system(size: 16, weight: .semibold))
            .foregroundColor(MovixColors.text)
            .frame(width: 44, height: 44)
            .background(MovixColors.panel)
            .clipShape(Circle())
        }
        .accessibilityLabel("Bande-annonce")
      }
    }
  }

  private var episodesSection: some View {
    let validSeasons = (details?.seasons ?? []).filter { $0.seasonNumber > 0 }
    return VStack(alignment: .leading, spacing: 12) {
      HStack {
        Text("Épisodes")
          .font(MovixFonts.display(18, extraBold: false))
          .foregroundColor(MovixColors.text)

        Spacer()

        if !validSeasons.isEmpty {
          Menu {
            ForEach(validSeasons) { season in
              Button(season.name ?? "Saison \(season.seasonNumber)") {
                selectedSeason = season.seasonNumber
                Task { await loadSeason(season.seasonNumber) }
              }
            }
          } label: {
            HStack(spacing: 6) {
              Text("Saison \(selectedSeason)")
              Image(systemName: "chevron.down")
                .font(.caption)
            }
            .font(MovixFonts.body(13, weight: .semibold))
            .foregroundColor(MovixColors.text)
            .padding(.horizontal, 12)
            .padding(.vertical, 7)
            .background(MovixColors.panel)
            .clipShape(Capsule())
          }
        }
      }
      .padding(.horizontal, 16)

      if let episodes = seasonData?.episodes, !episodes.isEmpty {
        LazyVStack(spacing: 12) {
          ForEach(episodes) { ep in
            episodeRow(ep)
          }
        }
        .padding(.horizontal, 16)
      } else {
        ProgressView()
          .tint(MovixColors.red)
          .padding(.horizontal, 16)
      }
    }
  }

  private func episodeRow(_ ep: TmdbEpisode) -> some View {
    let epKey = "progress_tv_\(item.id)_s\(selectedSeason)_e\(ep.episodeNumber)"
    let progress = library.progress(for: epKey)
    let watched = library.isEpisodeWatched(tvId: item.id, season: selectedSeason, episode: ep.episodeNumber)

    return Button {
      playEpisode(season: selectedSeason, episode: ep)
    } label: {
      HStack(alignment: .top, spacing: 12) {
        ZStack(alignment: .bottomLeading) {
          AsyncCachedImage(url: ep.stillURL() ?? item.backdropURL(width: "w300")) {
            MovixColors.panel
          }
          .frame(width: 132, height: 74)
          .clipShape(RoundedRectangle(cornerRadius: 8, style: .continuous))

          if let progress, progress.fraction > 0 {
            GeometryReader { geo in
              ZStack(alignment: .leading) {
                Rectangle().fill(Color.white.opacity(0.3))
                Rectangle()
                  .fill(MovixColors.red)
                  .frame(width: geo.size.width * progress.fraction)
              }
            }
            .frame(height: 3)
          }
        }
        .frame(width: 132, height: 74)

        VStack(alignment: .leading, spacing: 4) {
          HStack {
            Text("\(ep.episodeNumber). \(ep.name ?? "Épisode \(ep.episodeNumber)")")
              .font(MovixFonts.body(13.5, weight: .semibold))
              .foregroundColor(MovixColors.text)
              .lineLimit(2)

            Spacer()

            if watched {
              Image(systemName: "checkmark.circle.fill")
                .font(.system(size: 14))
                .foregroundColor(MovixColors.red)
            }
          }

          if let runtime = ep.runtime, runtime > 0 {
            Text("\(runtime) min")
              .font(MovixFonts.body(11.5))
              .foregroundColor(MovixColors.muted)
          }

          if let overview = ep.overview, !overview.isEmpty {
            Text(overview)
              .font(MovixFonts.body(12))
              .foregroundColor(MovixColors.muted)
              .lineLimit(2)
          }
        }
      }
      .padding(10)
      .background(MovixColors.panel)
      .clipShape(RoundedRectangle(cornerRadius: 12, style: .continuous))
    }
    .buttonStyle(.plain)
  }

  private func castSection(_ cast: [TmdbCast]) -> some View {
    VStack(alignment: .leading, spacing: 10) {
      Text("Distribution")
        .font(MovixFonts.display(18, extraBold: false))
        .foregroundColor(MovixColors.text)
        .padding(.horizontal, 16)

      ScrollView(.horizontal, showsIndicators: false) {
        LazyHStack(spacing: 12) {
          ForEach(cast) { member in
            Button {
              selectedPerson = member
            } label: {
              VStack(spacing: 6) {
                AsyncCachedImage(url: member.profileURL()) {
                  ZStack {
                    MovixColors.panel
                    Image(systemName: "person.fill")
                      .foregroundColor(MovixColors.dim)
                  }
                }
                .frame(width: 74, height: 74)
                .clipShape(Circle())

                Text(member.name)
                  .font(MovixFonts.body(11.5, weight: .semibold))
                  .foregroundColor(MovixColors.text)
                  .lineLimit(1)
                  .frame(width: 82)

                if let role = member.character, !role.isEmpty {
                  Text(role)
                    .font(MovixFonts.body(10.5))
                    .foregroundColor(MovixColors.muted)
                    .lineLimit(1)
                    .frame(width: 82)
                }
              }
            }
            .buttonStyle(.plain)
          }
        }
        .padding(.horizontal, 16)
      }
    }
  }

  private func relatedSection(_ items: [MediaItem]) -> some View {
    VStack(alignment: .leading, spacing: 10) {
      Text("Titres similaires")
        .font(MovixFonts.display(18, extraBold: false))
        .foregroundColor(MovixColors.text)
        .padding(.horizontal, 16)

      ScrollView(.horizontal, showsIndicators: false) {
        LazyHStack(spacing: 12) {
          ForEach(items, id: \.key) { related in
            Button {
              nextItem = related
            } label: {
              PosterCard(item: related)
            }
            .buttonStyle(.plain)
          }
        }
        .padding(.horizontal, 16)
      }
    }
  }

  private func primaryPlayLabel(_ progress: WatchProgress?) -> String {
    guard let progress, progress.position > 5 else {
      return item.type == .tv ? "Lire S1 E1" : "Lire"
    }
    if let s = progress.season, let e = progress.episode {
      return "Reprendre S\(s) E\(e)"
    }
    return "Reprendre"
  }

  private func isAnimationTitle() -> Bool {
    details?.genres?.contains(where: { $0.id == 16 }) ?? false
  }

  private func playPrimary(savedProgress: WatchProgress?) {
    if item.type == .tv {
      let s = savedProgress?.season ?? selectedSeason
      let e = savedProgress?.episode ?? 1
      container.play(
        PlayRequest(
          type: .tv,
          tmdbId: item.id,
          title: details?.displayTitle.isEmpty == false ? details!.displayTitle : item.title,
          posterPath: item.posterPath,
          backdropPath: item.backdropPath,
          season: s,
          episode: e,
          episodeTitle: savedProgress?.episodeTitle,
          imdbId: details?.externalIds?.imdbId,
          isAnimation: isAnimationTitle()
        )
      )
    } else {
      container.play(
        PlayRequest(
          type: .movie,
          tmdbId: item.id,
          title: details?.displayTitle.isEmpty == false ? details!.displayTitle : item.title,
          posterPath: item.posterPath,
          backdropPath: item.backdropPath,
          season: nil,
          episode: nil,
          episodeTitle: nil,
          imdbId: details?.externalIds?.imdbId,
          isAnimation: isAnimationTitle()
        )
      )
    }
  }

  private func playEpisode(season: Int, episode: TmdbEpisode) {
    container.play(
      PlayRequest(
        type: .tv,
        tmdbId: item.id,
        title: details?.displayTitle.isEmpty == false ? details!.displayTitle : item.title,
        posterPath: item.posterPath,
        backdropPath: item.backdropPath,
        season: season,
        episode: episode.episodeNumber,
        episodeTitle: episode.name,
        imdbId: details?.externalIds?.imdbId,
        isAnimation: isAnimationTitle()
      )
    )
  }

  private func loadDetails() async {
    isLoading = true
    errorMessage = nil
    do {
      let loaded = try await container.tmdb.details(type: item.type, id: item.id)
      details = loaded
      if item.type == .tv {
        let initialSeason = library.latestProgress(for: item)?.season
          ?? loaded.seasons?.first(where: { $0.seasonNumber > 0 })?.seasonNumber
          ?? 1
        selectedSeason = initialSeason
        await loadSeason(initialSeason)
      }
    } catch {
      errorMessage = error.localizedDescription
    }
    isLoading = false
  }

  private func loadSeason(_ season: Int) async {
    seasonData = try? await container.tmdb.season(tvId: item.id, season: season)
  }
}
