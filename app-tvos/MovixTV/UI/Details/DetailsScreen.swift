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
    @State private var episodesSeason: SeasonKey?
    /// Œuvre d'anime-sama d'une série d'animation : ses saisons et épisodes remplacent ceux de TMDB.
    @State private var anime: AnimeWork?
    /// Œuvre encore demandée : ni saisons TMDB ni saisons anime, pour ne pas les voir basculer.
    @State private var animePending = false
    /// Choix fait avec le bouton « Mode animés » ; `nil` : celui du site par défaut.
    @State private var animeChoice: Bool?
    /// Vidéos YouTube de la fiche (TMDB), bande-annonce d'abord.
    @State private var clips: [VideoClip] = []
    @State private var votes = TitleVotes()
    @State private var trailer: VideoClip?
    /// « En cours » d'après le compte ; `nil` : inconnu, la télé décide.
    @State private var inProgress: Bool?
    @FocusState private var focusedPlay: Bool

    var body: some View {
        ZStack(alignment: .topLeading) {
            Theme.background.ignoresSafeArea()
            if case .blocked(let age, let limit)? = blocked {
                MessageView(title: "Contenu restreint", message: .blocked(age: age, limit: limit), action: "Retour") {
                    if !router.path.isEmpty { router.path.removeLast() }
                }
                .padding(.leading, 120)
            } else if failed {
                MessageView(title: "Catalogue injoignable", message: "Vérifie la connexion de la télé, puis réessaie.",
                            action: "Réessayer") { Task { await load() } }
                    .padding(.leading, 120)
            } else if details != nil || model.accounts.ageLimit == 0 {
                // En attendant la suite, ce que la carte savait déjà.
                content
            } else {
                // Sous une limite d'âge, rien du titre avant sa vérification.
                Waiting()
            }
        }
        .ignoresSafeArea()
        .toolbar(.hidden, for: .navigationBar)
        // Autre profil pendant que la fiche est ouverte : la restriction est revérifiée.
        .task(id: model.catalogRevision) { await load() }
        .task(id: SeasonKey(season: season, anime: animeMode)) { await loadEpisodes() }
        .task(id: item.key) {
            clips = (try? await model.api.videos(type: item.type, id: item.id, language: Settings.language.tmdbCode)) ?? []
        }
        .task(id: model.accounts.account?.profileId) {
            inProgress = nil
            inProgress = await model.isInProgress(item)
        }
        // Autre compte : son propre vote.
        .task(id: model.accounts.account?.token) { await votes.load(item, accounts: model.accounts) }
        .overlay(alignment: .top) {
            if let problem = votes.problem {
                Text(problem == .signedOut ? "Connecte-toi pour voter." : "Ton vote n'est pas passé. Réessaie.")
                    .topNotice()
            }
        }
        .animation(.default, value: votes.problem)
        .fullScreenCover(item: $trailer) { clip in
            TrailerScreen(clip: clip, title: details?.item.title ?? item.title) { trailer = nil }
                .environment(\.locale, model.language.locale)
                .followsReducedMotion()
        }
    }

    /// Bande-annonce de la langue de l'appli si TMDB en a une, sinon celle de la fiche.
    private func trailerClip(_ details: Details) -> VideoClip? {
        VideoClips.trailer(in: clips) ?? details.trailerKey.map { VideoClip(key: $0, name: "", type: "Trailer") }
    }

    private var content: some View {
        ScrollView(.vertical) {
            VStack(alignment: .leading, spacing: 32) {
                header(details?.item ?? item)
                    .padding(.top, 100)
                if let details { sections(details) }
            }
            .padding(.leading, Theme.Layout.pageLeading)
            .padding(.trailing, Theme.Layout.pageTrailing)
            .padding(.bottom, 100)
            .cornerBackdrop(details?.item.backdropPath ?? item.backdropPath)
        }
        .scrollClipDisabled()
    }

    @ViewBuilder
    private func sections(_ details: Details) -> some View {
        buttons(details)
        if item.type == .tv, !animePending, !seasonNumbers(details).isEmpty {
            VStack(alignment: .leading, spacing: 12) {
                seasonPicker(details)
                // L'appui long ne se devine pas. En mode animés, les épisodes n'ont pas de menu.
                if !animeMode {
                    Text("Maintenir OK pour les options")
                        .font(Theme.body(24))
                        .foregroundStyle(Theme.textMuted)
                }
            }
            episodeRow(details)
        }
        if let saga = details.saga {
            SagaRow(saga: saga, current: item.id)
        }
        if !details.cast.isEmpty {
            CastRow(cast: details.cast)
        }
        if !clips.isEmpty {
            ClipsRow(clips: clips) { trailer = $0 }
        }
        if !details.similar.isEmpty {
            VStack(alignment: .leading, spacing: Theme.Layout.rowTitleSpacing) {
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
    }

    // MARK: En-tête

    private func header(_ shown: MediaItem) -> some View {
        VStack(alignment: .leading, spacing: 22) {
            HStack(spacing: 20) {
                Badge(text: item.type == .tv ? "Série" : "Film")
                if let studio = details?.studio {
                    Text(verbatim: studio)
                        .font(Theme.body(27, weight: .medium))
                        .foregroundStyle(Theme.textMuted)
                }
            }
            Text(verbatim: shown.title)
                .font(Theme.display(84, extraBold: true))
                .tracking(-84 * 0.02)
                .foregroundStyle(Theme.text)
                .lineLimit(2)
                .frame(maxWidth: 1300, alignment: .leading)
            MetaLine(item: shown, details: details, full: true,
                     episodes: animeMode ? anime?.seasons.reduce(0) { $0 + $1.episodes.count } : nil,
                     movixRating: votes.votes?.rating, watched: model.isIn(.watched, item))
            if !shown.overview.isEmpty {
                (item.type == .tv && AntiSpoiler.read(model.store.values).hidesShowOverview ? Text("Résumé caché") : Text(verbatim: shown.overview))
                    .font(Theme.body(27))
                    .foregroundStyle(Theme.text.opacity(0.85))
                    .lineLimit(3)
                    .frame(maxWidth: 920, alignment: .leading)
            }
        }
    }

    // MARK: Boutons

    private var resume: (season: Int, episode: Int)? {
        guard item.type == .tv else { return nil }
        if animeMode, let anime {
            return Library.resumeEpisode(model.store.values, tvId: item.id)
                .flatMap { AnimeMode.resume(anime, season: $0.season, episode: $0.episode) }
        }
        return Library.resumeEpisode(model.store.values, tvId: item.id, counts: details?.episodeCounts ?? [:], lastAired: details?.lastAired)
    }

    private var movieProgress: Progress? {
        item.type == .movie ? Library.progress(model.store.values, Library.movieProgressKey(item.id)) : nil
    }

    private func buttons(_ details: Details) -> some View {
        let inList = model.isInWatchlist(details.item)
        return ScrollViewReader { row in
            ScrollView(.horizontal) {
                HStack(spacing: Theme.Layout.buttonSpacing) {
                    Button { playMain(details) } label: {
                        Label { playLabel } icon: { Image(systemName: "play.fill") }
                    }
                    .buttonStyle(PillButtonStyle())
                    .focused($focusedPlay)

                    if let clip = trailerClip(details) {
                        Button { trailer = clip } label: {
                            Label("Bande-annonce", systemImage: "film")
                        }
                        .buttonStyle(PillButtonStyle())
                    }

                    Button { model.toggleWatchlist(details.item) } label: {
                        Label(inList ? "Retirer de « À voir »" : "À voir", systemImage: inList ? "checkmark" : "plus")
                    }
                    .buttonStyle(PillButtonStyle())
                    .disabled(!model.canWatchlist(details.item, inProgress: inProgress))

                    MovieAlertButton(item: details.item, releases: details.releases)
                    ShowAlertButton(details: details)

                    TitleActions(item: details.item)
                    CineGraphButton(entity: CineEntity(details.item))
                    VoteButtons(item: details.item, votes: votes) { vote in
                        withAnimation(.easeOut(duration: 0.2)) { row.scrollTo(vote) }
                    }

                    // Comme le site : revenir aux saisons TMDB si des épisodes manquent.
                    if anime != nil {
                        Button { switchAnimeMode(details) } label: {
                            Label("Mode animés", systemImage: animeMode ? "checkmark" : "sparkles")
                        }
                        .buttonStyle(PillButtonStyle(selected: animeMode))
                    }
                }
            }
            .scrollClipDisabled()
        }
        .focusSection()
        .defaultFocus($focusedPlay, true)
    }

    /// Lire : l'épisode à reprendre, sinon le premier de la première saison ; le film sinon.
    private func playMain(_ details: Details) {
        guard item.type == .tv else {
            router.launch(PlayTarget(request: PlayRequest(type: .movie, tmdbId: item.id), title: details.item.title,
                                     backdropPath: details.item.backdropPath), model: model)
            return
        }
        let season = resume?.season ?? seasonNumbers(details).first ?? 1
        let first = animeMode ? anime.flatMap { AnimeMode.episodes($0, season: season).first?.number } : nil
        let episode = resume?.episode ?? first ?? 1
        launch(details, season: season, episode: episode)
    }

    private func launch(_ details: Details, season: Int, episode: Int) {
        let shown = season == self.season ? episodes.first { $0.number == episode } : nil
        router.launch(target(details, season: season, episode: episode, title: shown?.title), model: model)
    }

    private func target(_ details: Details, season: Int, episode: Int, title: String?) -> PlayTarget {
        // Œuvre pas encore reçue : le lecteur décidera du mode.
        PlayTarget(request: PlayRequest(type: .tv, tmdbId: item.id, season: season, episode: episode, anime: animePending ? nil : animeMode),
                   title: details.item.title, backdropPath: details.item.backdropPath,
                   episodeTitle: title?.isEmpty == false ? title : nil, seasons: seasonNumbers(details))
    }

    private var playLabel: Text {
        if let resume {
            return Text("Reprendre S\(resume.season) É\(resume.episode)")
        }
        if let p = movieProgress, p.position > 0, !Library.isFinished(p) {
            return Text("Reprendre")
        }
        return Text("Regarder")
    }

    // MARK: Saisons et épisodes

    private var animeMode: Bool {
        anime.map { animeChoice ?? opensInAnimeMode($0) } ?? false
    }

    /// Pas d'office si l'épisode à reprendre n'existe pas dans anime-sama : la fiche ne saurait plus où reprendre.
    private func opensInAnimeMode(_ work: AnimeWork) -> Bool {
        AnimeMode.onByDefault(item.id) && (Library.resumeEpisode(model.store.values, tvId: item.id).map {
            AnimeMode.resume(work, season: $0.season, episode: $0.episode) != nil
        } ?? true)
    }

    private func seasonNumbers(_ details: Details) -> [Int] {
        if animeMode, let anime { AnimeMode.ranks(anime) } else { details.seasonNumbers }
    }

    private func seasonLabel(_ number: Int, _ details: Details) -> Text {
        if animeMode, !AntiSpoiler.read(model.store.values).hidesSeasonNames, let name = anime.flatMap({ AnimeMode.season($0, number)?.name }), !name.isEmpty { return Text(verbatim: name) }
        return !animeMode && details.upcomingSeasons.contains(number) ? Text("Saison \(number) · À venir") : Text("Saison \(number)")
    }

    private func switchAnimeMode(_ details: Details) {
        animeChoice = !animeMode
        season = firstSeason(details)
    }

    /// Saison de l'épisode à reprendre, sinon la première (la 0 de TMDB est masquée).
    private func firstSeason(_ details: Details) -> Int? {
        let numbers = seasonNumbers(details)
        return resume.map(\.season).flatMap { numbers.contains($0) ? $0 : nil } ?? numbers.first
    }

    private func seasonPicker(_ details: Details) -> some View {
        ScrollView(.horizontal) {
            HStack(spacing: Theme.Layout.choiceSpacing) {
                ForEach(seasonNumbers(details), id: \.self) { number in
                    Button { season = number } label: { seasonLabel(number, details) }
                        .buttonStyle(PillButtonStyle(selected: number == season, compact: true))
                        .focused($focusedSeason, equals: number)
                        // Depuis une autre rangée, on n'arrive que sur la saison ouverte : passer ne la change pas.
                        .disabled(focusedSeason == nil && number != season)
                }
            }
            .padding(.vertical, 12)
        }
        .scrollClipDisabled()
        .focusSection()
        .onChange(of: focusedSeason) { if let focusedSeason { season = focusedSeason } }
    }

    /// La saison s'ouvre dès que sa pastille est choisie, comme sur Android TV et LG.
    @FocusState private var focusedSeason: Int?

    private func episodeRow(_ details: Details) -> some View {
        let watched = Library.watchedEpisodes(model.store.values, item.id)
        let spoiler = AntiSpoiler.read(model.store.values)
        let show = TmdbImage.landscape(details.item.backdropPath)
        return ScrollView(.horizontal) {
            LazyHStack(alignment: .top, spacing: 36) {
                ForEach(episodes) { episode in
                    let s = season ?? 1
                    let progress = Library.progress(model.store.values, Library.episodeProgressKey(item.id, season: s, episode: episode.number))
                    let seen = watched.contains("S\(s)E\(episode.number)")
                    let ratio = progress.map { $0.duration > 0 ? $0.position / $0.duration : 0 }
                    let button = Button { launch(details, season: s, episode: episode.number) } label: {
                        if animeMode {
                            EpisodeCard(episode: episode, watched: seen, ratio: ratio, show: show, anime: true)
                        } else {
                            EpisodeCard(episode: spoiler.masked(episode, watched: seen), watched: seen, ratio: ratio, show: show,
                                        hidesImage: spoiler.hidesImage(watched: seen), hidesOverview: spoiler.hidesOverview(watched: seen))
                        }
                    }
                    .buttonStyle(CardButtonStyle())
                    // Numéros d'anime-sama : les marques « Vu » et les alertes suivent ceux de TMDB.
                    if animeMode {
                        button
                    } else {
                        button.episodeMenu(show: details.item, season: s, episode: episode, watched: seen, episodes: episodes, ended: details.ended)
                    }
                }
            }
            .padding(.vertical, 20)
        }
        .scrollClipDisabled()
        .frame(minHeight: Theme.Layout.still.height + 150, alignment: .top)
        .focusSection()
    }

    // MARK: Chargement

    private func load() async {
        failed = false
        do {
            let access = try await model.catalog.access(type: item.type, id: item.id)
            blocked = access == .allowed ? nil : access
            guard blocked == nil else { return }
            let loaded = try await model.catalog.details(type: item.type, id: item.id)
            let asksAnime = item.type == .tv && loaded.animation && AnimeMode.allowed(item.id) && anime == nil
            animePending = asksAnime
            let first = details == nil
            details = loaded
            // Les boutons arrivent sur une page déjà affichée : la sélection leur est donnée.
            if first { Task { @MainActor in focusedPlay = true } }
            // Série cochée avant la sortie d'un épisode : la marque est revue.
            if model.isIn(.watched, item) { model.settle(loaded.item) }
            if asksAnime {
                let found = await model.anime.series(item.id)
                // Fiche quittée pendant l'attente : redemandée au retour.
                guard !Task.isCancelled else { return }
                anime = found
                animePending = false
            }
            if item.type == .tv, season == nil { season = firstSeason(loaded) }
        } catch {
            failed = details == nil
        }
    }

    private func loadEpisodes() async {
        guard item.type == .tv, let season else { return }
        let key = SeasonKey(season: season, anime: animeMode)
        // Jamais les épisodes d'une autre saison sous le numéro choisi : ils lanceraient le mauvais.
        if episodesSeason != key { episodes = [] }
        if key.anime, let anime {
            episodes = AnimeMode.episodes(anime, season: season)
            episodesSeason = key
            return
        }
        // Passer vite d'une saison à l'autre ne lit que la dernière.
        try? await Task.sleep(for: .milliseconds(250))
        guard !Task.isCancelled, let found = try? await model.catalog.episodes(tvId: item.id, season: season), !Task.isCancelled else { return }
        episodes = found
        episodesSeason = key
    }

    private struct SeasonKey: Hashable {
        var season: Int?
        var anime: Bool
    }
}
