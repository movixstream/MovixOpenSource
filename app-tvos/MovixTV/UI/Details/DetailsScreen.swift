import SwiftUI

/// Fiche d'un film ou d'une série (maquette 2).
struct DetailsScreen: View {
    let item: MediaItem

    @Environment(AppModel.self) private var model
    @Environment(Router.self) private var router

    @State private var details: Details?
    @State private var failed = false
    /// Titre hors de la restriction d'âge du profil : la fiche n'est pas montrée.
    @State private var blocked: Access?
    @State private var season: Int?
    @State private var episodes: [Episode] = []
    /// Saison d'où viennent `episodes`.
    @State private var episodesSeason: Int?
    /// Vidéos YouTube de la fiche (TMDB), bande-annonce d'abord.
    @State private var clips: [VideoClip] = []
    @State private var trailer: VideoClip?
    @FocusState private var focusedPlay: Bool

    var body: some View {
        ZStack(alignment: .topLeading) {
            Theme.background.ignoresSafeArea()
            if blocked == nil {
                HeroBackdrop(path: details?.item.backdropPath ?? item.backdropPath)
            }

            if case .blocked(let age, let limit)? = blocked {
                MessageView(title: "Pas pour ce profil", message: blockedMessage(age: age, limit: limit), action: "Retour") {
                    if !router.path.isEmpty { router.path.removeLast() }
                }
                .padding(.leading, 120)
            } else if let details {
                content(details)
            } else if failed {
                MessageView(title: "Fiche injoignable", message: "Vérifie la connexion de l'Apple TV, puis réessaie.",
                            action: "Réessayer") { Task { await load() } }
                    .padding(.leading, 120)
            } else {
                ProgressView().frame(maxWidth: .infinity, maxHeight: .infinity)
            }
        }
        .ignoresSafeArea()
        .toolbar(.hidden, for: .navigationBar)
        // Autre profil pendant que la fiche est ouverte : la restriction est revérifiée.
        .task(id: model.catalogRevision) { await load() }
        .task(id: season) { await loadEpisodes() }
        .task(id: item.key) {
            clips = (try? await model.api.videos(type: item.type, id: item.id, language: Settings.language.tmdbCode)) ?? []
        }
        .fullScreenCover(item: $trailer) { clip in
            TrailerScreen(clip: clip, title: details?.item.title ?? item.title) { trailer = nil }
                .environment(\.locale, model.language.locale)
        }
    }

    /// Bande-annonce de la langue de l'appli si TMDB en a une, sinon celle de la fiche.
    private func trailerClip(_ details: Details) -> VideoClip? {
        VideoClips.trailer(in: clips) ?? details.trailerKey.map { VideoClip(key: $0, name: "", type: "Trailer") }
    }

    private func content(_ details: Details) -> some View {
        ScrollView(.vertical) {
            VStack(alignment: .leading, spacing: 40) {
                header(details)
                    .padding(.top, 100)
                buttons(details)
                if item.type == .tv, details.seasonNumbers.count > 0 {
                    seasonPicker(details)
                    episodeRow(details)
                }
                if let saga = details.saga {
                    SagaRow(saga: saga)
                }
                if !details.cast.isEmpty {
                    CastRow(cast: details.cast)
                }
                if !details.similar.isEmpty {
                    VStack(alignment: .leading, spacing: 24) {
                        RowTitle(text: Text("Titres similaires"))
                            .padding(.leading, -Theme.Layout.contentLeading)
                        ScrollView(.horizontal) {
                            LazyHStack(spacing: Theme.Layout.rowSpacing) {
                                ForEach(details.similar, id: \.key) { similar in
                                    Button { router.open(similar) } label: { PosterCard(item: similar) }
                                        .buttonStyle(CardButtonStyle())
                                        .titleMenu(similar)
                                }
                            }
                            .padding(.vertical, 20)
                        }
                        .scrollClipDisabled()
                    }
                    .focusSection()
                }
                CommentsRow(item: details.item, accounts: model.accounts)
            }
            .padding(.leading, 168)
            .padding(.trailing, 80)
            .padding(.bottom, 100)
        }
        .scrollClipDisabled()
    }

    // MARK: En-tête

    private func header(_ details: Details) -> some View {
        VStack(alignment: .leading, spacing: 22) {
            HStack(spacing: 20) {
                Badge(text: item.type == .tv ? "Série" : "Film")
                if let studio = details.studio {
                    Text(verbatim: studio)
                        .font(Theme.body(27, weight: .medium))
                        .foregroundStyle(Theme.textMuted)
                }
            }
            Text(verbatim: details.item.title)
                .font(Theme.display(84, extraBold: true))
                .tracking(-84 * 0.02)
                .foregroundStyle(Theme.text)
                .lineLimit(2)
                .minimumScaleFactor(0.6)
                .frame(maxWidth: 1300, alignment: .leading)
            HStack(spacing: 40) {
                MetaLine(item: details.item, details: details, showCertification: true)
                VotesLine(item: details.item)
            }
            if !details.item.overview.isEmpty {
                Text(verbatim: details.item.overview)
                    .font(Theme.body(27))
                    .foregroundStyle(Theme.text.opacity(0.85))
                    .lineLimit(3)
                    .frame(maxWidth: 900, alignment: .leading)
            }
        }
    }

    // MARK: Boutons

    private var resume: (season: Int, episode: Int)? {
        item.type == .tv ? Library.resumeEpisode(model.store.values, tvId: item.id) : nil
    }

    private var movieProgress: Progress? {
        item.type == .movie ? Library.progress(model.store.values, Library.movieProgressKey(item.id)) : nil
    }

    private func buttons(_ details: Details) -> some View {
        let inList = model.isInWatchlist(details.item)
        return HStack(spacing: 24) {
            Button { playMain(details) } label: {
                Label { playLabel } icon: { Image(systemName: "play.fill") }
            }
            .buttonStyle(PillButtonStyle())
            .focused($focusedPlay)

            Button { model.toggleWatchlist(details.item) } label: {
                Label(inList ? "Dans ma liste" : "Ma liste", systemImage: inList ? "checkmark" : "plus")
            }
            .buttonStyle(PillButtonStyle())

            TitleActions(item: details.item)
            CineGraphButton(entity: CineEntity(details.item))

            if let clip = trailerClip(details) {
                Button { trailer = clip } label: {
                    Label("Bande-annonce", systemImage: "film")
                }
                .buttonStyle(PillButtonStyle())
            }
        }
        .focusSection()
        .defaultFocus($focusedPlay, true)
    }

    /// Lire : l'épisode à reprendre, sinon le premier de la première saison ; le film sinon.
    private func playMain(_ details: Details) {
        guard item.type == .tv else {
            router.play(PlayTarget(request: PlayRequest(type: .movie, tmdbId: item.id), title: details.item.title,
                                   backdropPath: details.item.backdropPath))
            return
        }
        let season = resume?.season ?? details.seasonNumbers.first ?? 1
        let episode = resume?.episode ?? 1
        router.play(target(details, season: season, episode: episode,
                           title: season == self.season ? episodes.first { $0.number == episode }?.title : nil))
    }

    private func play(_ details: Details, season: Int, episode: Episode) {
        router.play(target(details, season: season, episode: episode.number, title: episode.title))
    }

    private func target(_ details: Details, season: Int, episode: Int, title: String?) -> PlayTarget {
        PlayTarget(request: PlayRequest(type: .tv, tmdbId: item.id, season: season, episode: episode),
                   title: details.item.title, backdropPath: details.item.backdropPath,
                   episodeTitle: title?.isEmpty == false ? title : nil, seasons: details.seasonNumbers)
    }

    private var playLabel: Text {
        if let resume {
            return Text("Reprendre S\(resume.season) É\(resume.episode)")
        }
        if let p = movieProgress, p.position > 0, !Library.isFinished(p) {
            return Text("Reprendre")
        }
        return Text("Lire")
    }

    // MARK: Saisons et épisodes

    private func seasonPicker(_ details: Details) -> some View {
        ScrollView(.horizontal) {
            HStack(spacing: 16) {
                ForEach(details.seasonNumbers, id: \.self) { number in
                    Button { season = number } label: { Text("Saison \(number)") }
                        .buttonStyle(PillButtonStyle(selected: number == season))
                }
            }
            .padding(.vertical, 12)
        }
        .scrollClipDisabled()
        .focusSection()
    }

    private func episodeRow(_ details: Details) -> some View {
        let watched = Library.watchedEpisodes(model.store.values, item.id)
        return ScrollView(.horizontal) {
            LazyHStack(alignment: .top, spacing: 36) {
                ForEach(episodes) { episode in
                    let s = season ?? 1
                    let progress = Library.progress(model.store.values, Library.episodeProgressKey(item.id, season: s, episode: episode.number))
                    let seen = watched.contains("S\(s)E\(episode.number)") || progress.map(Library.isFinished) == true
                    Button { play(details, season: s, episode: episode) } label: {
                        EpisodeCard(
                            episode: AntiSpoiler.read(model.store.values).masked(episode, watched: seen),
                            watched: seen,
                            ratio: progress.map { $0.duration > 0 ? $0.position / $0.duration : 0 }
                        )
                    }
                    .buttonStyle(CardButtonStyle())
                    .episodeMenu(show: details.item, season: s, episode: episode, watched: seen, episodes: episodes)
                }
            }
            .padding(.vertical, 20)
        }
        .scrollClipDisabled()
        .frame(minHeight: Theme.Layout.still.height + 150, alignment: .top)
        .focusSection()
    }

    // MARK: Chargement

    private func blockedMessage(age: Int?, limit: Int) -> LocalizedStringKey {
        if let age {
            "Ce titre est classé \(age)+ : au-delà de la limite de ce profil (\(limit) ans)."
        } else {
            "Ce titre n'a pas de classification vérifiée : il est masqué pour les profils limités aux \(limit) ans."
        }
    }

    private func load() async {
        failed = false
        do {
            let access = try await model.catalog.access(type: item.type, id: item.id)
            blocked = access == .allowed ? nil : access
            guard blocked == nil else { return }
            let loaded = try await model.catalog.details(type: item.type, id: item.id)
            details = loaded
            // Série cochée avant la sortie d'un épisode : la marque est revue.
            if model.isIn(.watched, item) { model.settle(loaded.item) }
            if item.type == .tv, season == nil {
                // Saison de l'épisode à reprendre, sinon la première saison réelle (la 0 est masquée).
                let wanted = resume?.season
                season = loaded.seasonNumbers.contains(wanted ?? -1) ? wanted : loaded.seasonNumbers.first
            }
        } catch {
            failed = details == nil
        }
    }

    private func loadEpisodes() async {
        guard item.type == .tv, let season else { return }
        // Jamais les épisodes d'une autre saison sous le numéro choisi : ils lanceraient le mauvais.
        if episodesSeason != season { episodes = [] }
        guard let found = try? await model.catalog.episodes(tvId: item.id, season: season), !Task.isCancelled else { return }
        episodes = found
        episodesSeason = season
    }
}
