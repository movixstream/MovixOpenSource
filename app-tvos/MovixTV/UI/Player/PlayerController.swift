import AVFoundation
import AVKit
import Combine
import Observation
import os
import UIKit

/// Un lecteur par écran : sources, AVPlayer, progression, passages, suite.
/// Port de `PlayerController.kt`, avec l'interface du lecteur du système.
@Observable
final class PlayerController {
    enum Phase: Equatable {
        case loading
        case playing
        /// Aucune source lisible sur l'Apple TV.
        case noSource(NoSource)
        /// Toutes les sources ont échoué.
        case failed
        /// Titre hors de la restriction d'âge du profil.
        case blocked(age: Int?, limit: Int)
        /// Restriction d'âge invérifiable (réseau coupé) : rien n'est lancé.
        case unchecked
    }

    /// Pourquoi il n'y a rien à lire.
    enum NoSource: Equatable {
        /// Sortie prévue, déjà écrite (« Sortie prévue le 12 mars »).
        case upcoming(String)
        case season, episode
        /// Des lecteurs existaient, mais aucun ne s'est extrait.
        case embeds
        case none
    }

    let player = AVPlayer()
    private(set) var target: PlayTarget
    private(set) var phase: Phase = .loading
    /// Sources jouables, dans l'ordre des essais.
    var sources: [PlaybackSource] = []
    private(set) var current: PlaybackSource?
    /// La source en cours a commencé à défiler : jusque-là, AVPlayer prêt
    /// ne montre qu'un écran noir et l'attente reste affichée.
    private(set) var started = false
    private(set) var segments: [MediaSegment] = []
    private(set) var position: Double = 0
    private(set) var duration: Double = 0
    private(set) var next: (season: Int, episode: Int)?
    private(set) var nextUp = NextUp()
    /// Carte de l'épisode suivant sans décompte.
    private(set) var nextOffered = false
    /// Lecteurs embed à extraire sur la télé, hébergeur reconnu par le userscript.
    private(set) var deviceSources: [PlaybackSource] = []
    /// Extraction sur la télé en cours pour démarrer (écran d'attente).
    var extracting = false
    /// Lecteur extrait à la demande depuis le menu Source.
    var extractingId: String?
    /// Épisodes de la série par saison, pour le menu Épisodes (gardés d'un épisode à l'autre).
    private(set) var seasonEpisodes: [Int: [Episode]] = [:]
    /// Saisons montrées dont le premier épisode n'est pas sorti.
    private(set) var upcomingSeasons: Set<Int> = []
    /// Définitions du flux lu ; vide quand il n'y en a qu'une.
    var imageLevels: [ImageLevel] = []
    @ObservationIgnored var imageLimit: Int?
    /// Notes des sources lues avant le lancement, pour les bascules en cas de panne.
    @ObservationIgnored private var ratings: [String: SourceSelector.Rating] = [:]
    /// Message bref par-dessus la vidéo (extraction ratée).
    private(set) var notice: String?
    /// Barre de lecture de tvOS à l'écran : elle cache les boutons posés sur la vidéo.
    var barVisible = false

    @ObservationIgnored let model: AppModel
    @ObservationIgnored private let onFinish: () -> Void
    @ObservationIgnored private let menus = PlayerMenus()
    @ObservationIgnored private let saver: PlaybackSaver
    @ObservationIgnored private let watched: WatchedTime
    @ObservationIgnored let quality = QualityChecker()
    @ObservationIgnored var failedIds: Set<String> = []
    @ObservationIgnored private var itemObservers: Set<AnyCancellable> = []
    @ObservationIgnored private var timeObserver: Any?
    @ObservationIgnored private var subtitleObserver: Any?
    @ObservationIgnored private var subtitleSearch: Task<Void, Never>?
    let subtitles: SubtitleController
    @ObservationIgnored private var ticks = 0
    @ObservationIgnored private var segmentsRequested = false
    /// Choix du compte pour les passages, lus au lancement de chaque titre.
    private(set) var skipSettings = SkipSettings()
    /// Début des passages déjà sautés tout seuls : revenir en arrière permet de les revoir.
    @ObservationIgnored private var autoSkipped: Set<Double> = []
    @ObservationIgnored private var pendingStart: Double = 0
    /// Salon conduit par quelqu'un d'autre : la suite vient de lui, pas de la fin de la vidéo.
    var guided = false
    /// Salon en cours : la fin de la vidéo ne ferme pas le lecteur.
    var inParty = false
    /// Salon en cours d'ouverture : un second appui n'en ouvre pas un autre.
    @ObservationIgnored var openingParty = false
    /// Appli en veille ou en arrière-plan : la pause n'est pas un geste.
    var suspended: Bool { suspendedAt != nil }
    /// Position où une URL à usage unique (`onDemand`) a été redemandée.
    @ObservationIgnored private var renewedAt: Double?
    /// Lancement de la source en cours (journal : délai avant la première image).
    @ObservationIgnored private var launchedAt = Date.distantPast
    /// Délai de démarrage de la source en cours (règle des 45 s).
    @ObservationIgnored private var startWatch: Task<Void, Never>?
    /// Appli en arrière-plan (veille, bouton TV) : position à reprendre au retour.
    @ObservationIgnored private var suspendedAt: Double?
    /// Adresse de la source perdue pendant la veille : à redemander au retour.
    @ObservationIgnored private var lostInBackground = false
    /// Début de la pause en cours ; `nil` en lecture.
    @ObservationIgnored private var pausedSince: Date?
    @ObservationIgnored private var rateObserver: AnyCancellable?
    private static let speedKey = "movix_tv_playback_speed"
    /// Dernière vitesse choisie hors d'un salon.
    static var savedSpeed: Float {
        let speed = UserDefaults.standard.float(forKey: speedKey)
        return PlayerMenuRules.speeds.contains(speed) ? speed : 1
    }
    @ObservationIgnored private var speedObserver: AnyCancellable?
    /// Une seconde d'horloge : le décompte ne suit pas la vitesse de lecture.
    @ObservationIgnored private var secondTimer: AnyCancellable?
    /// Film déjà en pause quand l'appli a perdu la main.
    @ObservationIgnored private var pausedByUser = false
    /// Au retour, la source se recharge sans se lancer : le film était en pause.
    @ObservationIgnored private var staysPaused = false
    @ObservationIgnored private var playTask: Task<Void, Never>?
    /// La source en cours passe par le relais local.
    @ObservationIgnored private var relayed = false
    /// Sources qu'AVPlayer n'a pas jointes seul : reprises par le relais, qui suit le DNS de l'appli.
    @ObservationIgnored private var viaRelay: Set<String> = []
    @ObservationIgnored let extractions = DeviceExtractions()
    /// Préférences de lecture du profil, lues à chaque titre.
    @ObservationIgnored var prefs = PlaybackPrefs()
    /// Langue audio en place : une autre choisie dans le menu du système devient la préférée.
    @ObservationIgnored private var audioLanguage: String?
    /// Pistes de sous-titres de la vidéo ouverte, et celle allumée.
    @ObservationIgnored private var legible: AVMediaSelectionGroup?
    @ObservationIgnored private var legibleIndex: Int?
    /// Réponses des routes de sources pour le titre en cours.
    @ObservationIgnored private var arrived: [SourceRepository.Part] = []
    @ObservationIgnored private var arriving: Task<Void, Never>?
    /// Toutes les routes ont répondu.
    @ObservationIgnored private var gathered = false
    /// La liste des sources est faite : les suivantes s'ajoutent à la fin.
    @ObservationIgnored private var listed = false
    /// Vérifie qu'une source lancée montre bien une image.
    @ObservationIgnored private var imageWatch: Task<Void, Never>?
    @ObservationIgnored private var deviceTask: Task<Void, Never>?
    @ObservationIgnored var backgroundExtract: Task<Void, Never>?
    @ObservationIgnored private var episodesTask: Task<Void, Never>?
    @ObservationIgnored private var noticeTask: Task<Void, Never>?
    @ObservationIgnored let probe = StreamProbe()
    @ObservationIgnored let log = Logger(subsystem: "com.movix.tvos", category: "player")

    init(target: PlayTarget, model: AppModel, onFinish: @escaping () -> Void) {
        self.target = target
        self.model = model
        self.onFinish = onFinish
        subtitles = SubtitleController(session: model.session)
        saver = PlaybackSaver(store: model.store)
        watched = WatchedTime(player: player, store: model.store, accounts: model.accounts)
        menus.controller = self
        player.allowsExternalPlayback = false
        // Vitesse gardée d'une vidéo à l'autre, comme sur le site ; un salon impose la sienne.
        if model.party == nil { player.defaultRate = Self.savedSpeed }
        speedObserver = player.publisher(for: \.defaultRate).dropFirst()
            .receive(on: DispatchQueue.main)
            .sink { [weak self] rate in
                guard let self, !self.inParty, !self.guided, PlayerMenuRules.speeds.contains(rate) else { return }
                UserDefaults.standard.set(rate, forKey: Self.speedKey)
            }
        timeObserver = player.addPeriodicTimeObserver(forInterval: CMTime(value: 1, timescale: 1), queue: .main) { [weak self] time in
            MainActor.assumeIsolated { self?.tick(time) }
        }
        // Les répliques demandent plus fin que la seconde.
        subtitleObserver = player.addPeriodicTimeObserver(forInterval: CMTime(value: 1, timescale: 5), queue: .main) { [weak self] time in
            MainActor.assumeIsolated { self?.subtitles.update(position: time.seconds) }
        }
        rateObserver = player.publisher(for: \.rate)
            .map { (rate: $0, at: Date.now) }
            .receive(on: DispatchQueue.main)
            .sink { [weak self] change in
                guard let self else { return }
                self.pausedSince = change.rate == 0 ? self.pausedSince ?? change.at : nil
            }
        secondTimer = Timer.publish(every: 1, on: .main, in: .common).autoconnect()
            .sink { [weak self] _ in self?.updateNextUp() }
        subtitles.onChange = { [weak self] in self?.refreshControls() }
        subtitles.onEmbedded = { [weak self] in self?.selectEmbedded($0) }
        subtitles.onStyle = { [weak self] in self?.model.settings.save(FollowedSettings(subtitles: $0)) }
        subtitles.onNotice = { [weak self] in self?.show($0) }
        subtitles.onRemember = { [weak self] version, lang in
            self?.remember { $0.withSubtitles(version, lang) }
        }
    }

    func attach(_ controller: AVPlayerViewController) {
        menus.attach(controller)
    }

    func refreshControls() { menus.refresh() }

    /// Lignes « Extraction sur la télé » du menu Source.
    func deviceRows() -> [PlaybackSource] {
        PlayerMenuRules.deviceRows(device: deviceSources, sources: sources)
    }

    /// Bibliothèque de la télé, pour les épisodes vus du menu.
    var libraryValues: [String: String] { model.store.values }

    // MARK: Démarrage

    /// Cherche les sources de la cible et lance la première qui marche.
    func start() async {
        phase = .loading
        failedIds = []
        ratings = [:]
        renewedAt = nil
        segments = []
        segmentsRequested = false
        skipSettings = SkipSettings(libraryValues[SkipSettings.key])
        autoSkipped = []
        saver.titleStarted()
        next = nil
        deviceSources = []
        backgroundExtract?.cancel()
        deviceTask?.cancel()
        quality.reset()
        extractingId = nil
        extractions.reset()
        // Le moteur démarre pendant que les routes répondent.
        extractions.warmUp()
        // Reprise lancée de l'accueil : même mode que la fiche. Dans un salon, c'est lui qui donne les numéros.
        let asked = target.request
        if asked.isTv, asked.anime == nil, model.party == nil {
            let anime = await model.anime.startsInAnimeMode(asked)
            guard !Task.isCancelled, asked == target.request else { return }
            target.request.anime = anime
        }
        let request = target.request
        // Série ou animé : su seulement maintenant, et le temps regardé ne se range pas pareil.
        watched.watch(.of(request))
        // Nouvel épisode : les préférences décident à nouveau (un choix manuel ne vaut que pour l'épisode).
        prefs = PlaybackSettings.prefs(scope: PlaybackSettings.scope(model.accounts.account))
        audioLanguage = nil
        player.setMediaSelectionCriteria(
            AVPlayerMediaSelectionCriteria(preferredLanguages: PlaybackPrefs.audioLanguages(prefs.audio), preferredMediaCharacteristics: nil),
            forMediaCharacteristic: .audible)
        let prefer = prefs.preferredVersion
        subtitles.reset(for: "\(request.type.rawValue):\(request.tmdbId):\(request.season ?? 0):\(request.episode ?? 0)")
        subtitles.prefs = prefs
        subtitleSearch?.cancel()
        subtitleSearch = Task { [model, subtitles] in
            // Numéros d'anime-sama : les sous-titres de l'épisode TMDB seraient ceux d'un autre.
            guard !request.isAnimeMode else { return }
            let imdb = try? await model.catalog.details(type: request.type, id: request.tmdbId).imdbId
            await subtitles.search(request, imdbId: imdb, language: L10n.language == .en ? "en" : "fr")
        }
        // Même vérification que la fiche : une reprise lancée de l'accueil n'y passe pas.
        let access = try? await model.catalog.access(type: request.type, id: request.tmdbId)
        guard access == .allowed else {
            guard request == target.request, !Task.isCancelled else { return }
            phase = Self.refusal(access)
            return
        }
        if request.isAnimeMode, let work = await model.anime.series(request.tmdbId), request == target.request {
            let season = request.season ?? 1
            target.seasons = AnimeMode.ranks(work)
            target.seasonNames = AntiSpoiler.read(libraryValues).hidesSeasonNames ? [:] : AnimeMode.names(work)
            seasonEpisodes = Dictionary(uniqueKeysWithValues: target.seasons.map { ($0, AnimeMode.episodes(work, season: $0)) })
            target.episodeTitle = seasonEpisodes[season]?.first { $0.number == request.episode }?.title
        }
        // Reprise lancée de l'accueil : saisons et titre viennent de la fiche.
        if (request.isTv && target.seasons.isEmpty) || target.title.isEmpty,
           let details = try? await model.catalog.details(type: request.type, id: request.tmdbId) {
            if target.seasons.isEmpty { target.seasons = details.seasonNumbers }
            if target.title.isEmpty { target.title = details.item.title }
            if target.backdropPath == nil { target.backdropPath = details.item.backdropPath }
        }
        loadEpisodes()
        // SwiftFlux : route ouverte aux télés, sans compte.
        let client = model.swiftflux
        let season = request.isTv ? request.season ?? 1 : nil
        let episode = request.isTv ? request.episode ?? 1 : nil
        // Omega ne se demande que par identifiant IMDb. `request` reste intact : il sert à reconnaître le titre en cours.
        var lookup = request
        if !request.isTv, request.imdbId == nil {
            lookup.imdbId = await SourceRepository.withTimeout(.seconds(4)) { [catalog = model.catalog] in
                try? await catalog.details(type: request.type, id: request.tmdbId).imdbId
            } ?? nil
        }
        let limit = PlaybackSettings.maxQuality()
        let byQuality = prefs.quality != .auto || limit != 0
        let parts = model.sources.parts(lookup, vipKey: model.vip.activeKey) { index in
            await client.resolve(tmdbId: request.tmdbId, season: season, episode: episode, index: index)
                .map { (url: $0.url, quality: $0.quality) }
        }
        await gather(parts, for: request, prefer: prefer, byQuality: byQuality)
        guard !Task.isCancelled, request == target.request else { return }
        let taken = arrived.count
        let all = SourceRepository.joined(arrived)
        // Le serveur n'annonce souvent que « HD » : les playlists disent la vraie
        // qualité et les codecs. L'ordre obtenu sert aussi aux bascules en cas de panne.
        let ranked = SourceSelector.playable(all, prefer: prefer)
        let outcomes = await probe.outcomes(SourceSelector.probeCandidates(ranked, isTv: request.isTv))
        guard !Task.isCancelled, request == target.request else { return }
        ratings = outcomes.compactMapValues { outcome in
            switch outcome {
            case .found(let variants): SourceSelector.rate(variants, limit: limit, supports: CodecSupport.supports)
            // Quand la qualité décide, un lien muet passe en dernier au lieu de rester inconnu.
            case .unreachable: byQuality ? SourceSelector.Rating(dead: true) : nil
            case .unknown: nil
            }
        }
        sources = SourceSelector.deferringUHD(SourceSelector.byQuality(ranked, ratings: ratings, prefer: prefer,
                                                                       quality: prefs.quality, limit: limit),
                                              hdr: AVPlayer.eligibleForHDRPlayback, prefer: prefer)
        let device = await recognized(SourceSelector.deviceOnly(all, prefer: prefer))
        guard !Task.isCancelled, request == target.request else { return }
        deviceSources = device
        listed = true
        // Arrivées pendant les mesures de qualité.
        let missed = arrived.dropFirst(taken).flatMap(\.sources)
        if !missed.isEmpty { Task { await addLate(missed, for: request) } }
        #if DEBUG
        // Développement : `MOVIX_SOURCE=swiftflux` essaie d'abord ce fournisseur ;
        // `MOVIX_SOURCE=device` ignore les flux du serveur (extraction sur la télé).
        if let raw = ProcessInfo.processInfo.environment["MOVIX_SOURCE"] {
            if raw == "device" {
                sources = []
            } else if let wanted = Provider(rawValue: raw) {
                sources = sources.filter { $0.provider == wanted } + sources.filter { $0.provider != wanted }
            }
        }
        #endif
        log.info("\(all.count) source(s), \(self.sources.count) jouable(s), \(self.deviceSources.count) à extraire")
        let first = SourceSelector.pick(sources, isTv: request.isTv)
        let start = resumePosition()
        // Langue préférée absente du serveur, ou seulement au-dessus de la qualité
        // maximale, mais à extraire sur la télé : une série d'extractions d'abord,
        // sans attendre les lentes, sinon le serveur.
        let onDevice = Set(SourceSelector.deviceCandidates(deviceSources, prefer: prefer).map(\.language))
        let wanted = first.flatMap { first in
            SourceSelector.extractFirst(first.language, over: SourceSelector.overLimit(first, ratings: ratings, limit: limit),
                                        prefer: prefer, device: onDevice)
        }
        if let wanted,
           await playFromDevice(at: start, only: wanted, maxBatches: 1, waitSlow: false) {
            // Lancée depuis la télé.
        } else if let first {
            await play(first, at: start)
        } else if !(await playFromDevice(at: start)) {
            guard request == target.request else { return }
            let why = await whyNothing(request, embeds: all.contains { $0.embedUrl != nil })
            guard request == target.request, !Task.isCancelled else { return }
            phase = .noSource(why)
            refreshControls()
            return
        }
        announceLanguage(wanted: prefer)
        extractAllInBackground()
        await findNext()
    }

    private func whyNothing(_ request: PlayRequest, embeds: Bool) async -> NoSource {
        if let day = await model.unreleased(request) { return .upcoming(day) }
        if request.isTv {
            let season = request.season ?? 1, episode = request.episode ?? 1
            if !target.seasons.isEmpty, !target.seasons.contains(season) { return .season }
            var list = seasonEpisodes[season] ?? []
            if list.isEmpty, !request.isAnimeMode { list = (try? await model.catalog.episodes(tvId: request.tmdbId, season: season)) ?? [] }
            if !list.isEmpty, !list.contains(where: { $0.number == episode }) { return .episode }
        }
        return embeds ? .embeds : .none
    }

    /// Reçoit les sources, et rend la main dès qu'une bonne source est là après
    /// `SourceSelector.launchDelay`, ou quand toutes les routes ont répondu.
    private func gather(_ parts: AsyncStream<SourceRepository.Part>, for request: PlayRequest, prefer: Lang, byQuality: Bool) async {
        arriving?.cancel()
        (arrived, gathered, listed) = ([], false, false)
        arriving = Task { [weak self] in
            for await part in parts {
                guard let self, !Task.isCancelled, request == self.target.request else { return }
                self.arrived.append(part)
                if self.listed { await self.addLate(part.sources, for: request) }
            }
            guard let self, !Task.isCancelled, request == self.target.request else { return }
            self.gathered = true
            // Lecteurs arrivés après le lancement : extraits à leur tour.
            if self.listed, self.phase == .playing { self.extractAllInBackground() }
        }
        let clock = ContinuousClock()
        let earliest = clock.now + SourceSelector.launchDelay(byQuality: byQuality)
        while !gathered, !Task.isCancelled, request == target.request {
            if clock.now >= earliest, SourceSelector.ready(arrived.flatMap(\.sources), prefer: prefer, isTv: request.isTv) { return }
            try? await Task.sleep(for: .milliseconds(100))
        }
    }

    /// Sources arrivées après le lancement : à la fin de la liste, sans toucher à celle qui joue.
    private func addLate(_ list: [PlaybackSource], for request: PlayRequest) async {
        let prefer = prefs.preferredVersion
        sources += SourceSelector.playable(list, prefer: prefer).filter { s in !sources.contains { $0.id == s.id } }
        let device = await recognized(SourceSelector.deviceOnly(list, prefer: prefer))
        guard !Task.isCancelled, request == target.request else { return }
        let resolved = Set(sources.compactMap(\.embedUrl))
        deviceSources += device.filter { s in !resolved.contains(s.embedUrl ?? "") && !deviceSources.contains { $0.id == s.id } }
        refreshControls()
    }

    /// Lecteurs que le userscript sait extraire, sous l'hébergeur qu'il reconnaît ; sans moteur, la liste telle quelle.
    private func recognized(_ device: [PlaybackSource]) async -> [PlaybackSource] {
        guard !device.isEmpty else { return [] }
        let types = await extractions.embedTypes(device.compactMap(\.embedUrl)) ?? [:]
        return types.isEmpty ? device : device.compactMap { s in
            guard let embed = s.embedUrl, let type = types[embed] else { return nil }
            var known = s
            known.host = type
            known.label = SourceParsers.extractedLabel(host: type, lang: s.language, tag: s.langTag)
            return known
        }
    }

    /// Rien n'existe dans la langue voulue : la suivante est lancée, et c'est dit. Une source en panne ne compte pas.
    private func announceLanguage(wanted: Lang) {
        guard let playing = current?.language,
              Lang.missing(wanted, launched: playing, known: (sources + deviceSources).map(\.language)) else { return }
        show(String(localized: "Pas de \(wanted.rawValue), lecture en \(playing.rawValue).", bundle: L10n.bundle))
    }

    /// Position enregistrée, sauf si le titre était fini.
    private func resumePosition() -> Double {
        #if DEBUG
        // Développement : `MOVIX_START=5000` démarre à cette position (secondes).
        if let start = ProcessInfo.processInfo.environment["MOVIX_START"].flatMap(Double.init) { return start }
        #endif
        return saver.resumePosition(target)
    }

    private func findNext() async {
        let request = target.request
        guard request.isTv, let season = request.season, let episode = request.episode else { return }
        if request.isAnimeMode {
            guard let work = await model.anime.series(request.tmdbId), request == target.request else { return }
            next = AnimeMode.resume(work, season: season, episode: episode + 1)
            return refreshControls()
        }
        if let show = try? await model.catalog.details(type: .tv, id: request.tmdbId) {
            guard request == target.request else { return }
            upcomingSeasons = show.upcomingSeasons
            next = Library.nextEpisode(show.episodeCounts, lastAired: show.lastAired, season: season, episode: episode)
        } else {
            let list = (try? await model.catalog.episodes(tvId: request.tmdbId, season: season)) ?? []
            guard request == target.request else { return }
            next = Library.nextUnread(list, season: season, episode: episode)
        }
        refreshControls()
    }

    // MARK: Lecture d'une source

    func select(_ source: PlaybackSource) {
        guard source.id != current?.id else { return }
        // Lecteur encore à extraire : la vidéo en cours continue tant qu'il n'a pas abouti.
        guard source.playable else {
            extractAndPlay(source)
            return
        }
        // Choisie à la main : sa version devient la préférée pour la suite.
        if source.language != .unknown { remember { $0.with(version: source.language) } }
        failedIds.remove(source.id)
        staysPaused = false
        let at = reachedPosition
        playTask?.cancel()
        playTask = Task { await play(source, at: at) }
    }

    /// Position de la vidéo, ou celle demandée tant que la source n'a rien lu.
    private var reachedPosition: Double {
        let at = player.currentTime().seconds
        return at.isFinite && at > 0 ? at : pendingStart
    }

    func play(_ source: PlaybackSource, at start: Double) async {
        current = source
        pendingStart = start
        legible = nil
        legibleIndex = nil
        subtitles.sourceChanged(source)
        refreshControls()
        guard let url = await streamURL(for: source), !Task.isCancelled else {
            if !Task.isCancelled { await fail(source, reason: "pas d'adresse", renew: false) }
            return
        }
        let item = AVPlayerItem(asset: AVURLAsset(url: url))
        item.externalMetadata = target.metadata(libraryValues)
        imageLevels = []
        limitImage(item)
        started = false
        launchedAt = .now
        // Sinon la lecture de l'ancienne source ferait croire que celle-ci a démarré.
        player.pause()
        observe(item, source: source, start: start)
        player.replaceCurrentItem(with: item)
        if !staysPaused { player.play() }
        // 45 s sans démarrer : source suivante (même règle que le lecteur du site).
        // Prête mais sans image compte aussi : sur un réseau lent, AVPlayer attend sans fin.
        startWatch?.cancel()
        startWatch = Task { [weak self, weak item] in
            try? await Task.sleep(for: .seconds(45))
            guard !Task.isCancelled, let self, let item, self.player.currentItem === item, !self.started else { return }
            await self.fail(source, item: item, reason: "pas démarrée en 45 s")
        }
    }

    /// Adresse à donner à AVPlayer : le flux tel quel, ou par le relais local
    /// quand l'hôte exige des en-têtes ou un déballage (Vodix).
    private func streamURL(for source: PlaybackSource) async -> URL? {
        var raw = source.streamUrl
        if source.onDemand {
            let r = target.request
            let stream = await model.voltaflux.resolve(tmdbId: r.tmdbId, season: r.isTv ? r.season ?? 1 : nil,
                                                       episode: r.isTv ? r.episode ?? 1 : nil,
                                                       deviceId: model.accounts.clientId())
            raw = stream?.url
        }
        guard let raw, let url = URL(string: raw) else { return nil }
        relayed = source.provider == .vodix || !source.headers.isEmpty || viaRelay.contains(source.id)
        guard relayed else { return url }
        do {
            let local = try await LocalProxy.shared.url(for: url, headers: source.headers)
            #if DEBUG
            log.notice("relais : \(local.absoluteString, privacy: .public)")
            #endif
            return local
        } catch {
            log.warning("relais local indisponible : \(error.localizedDescription, privacy: .public)")
            return nil
        }
    }

    private func observe(_ item: AVPlayerItem, source: PlaybackSource, start: Double) {
        itemObservers = []
        player.publisher(for: \.timeControlStatus)
            .receive(on: DispatchQueue.main)
            .sink { [weak self, weak item] status in
                guard let self, let item, self.player.currentItem === item else { return }
                switch status {
                case .playing where !self.started:
                    self.started = true
                    self.staysPaused = false
                    let delay = Date.now.timeIntervalSince(self.launchedAt)
                    self.log.info("\(source.provider.label, privacy: .public) démarrée en \(delay, format: .fixed(precision: 1)) s")
                    self.watchImage(item, source: source)
                case .waitingToPlayAtSpecifiedRate where self.started:
                    let reason = self.player.reasonForWaitingToPlay?.rawValue ?? "?"
                    self.log.info("lecture en attente : \(reason, privacy: .public)")
                default:
                    break
                }
            }
            .store(in: &itemObservers)
        item.publisher(for: \.status)
            .receive(on: DispatchQueue.main)
            .sink { [weak self, weak item] status in
                guard let self, let item, self.player.currentItem === item else { return }
                switch status {
                case .readyToPlay:
                    guard self.phase != .playing || self.current?.id == source.id else { return }
                    if start > 1 { item.seek(to: CMTime(seconds: start, preferredTimescale: 600), completionHandler: nil) }
                    self.phase = .playing
                    // En pause, rien ne défilera : prête suffit pour retirer l'attente.
                    if self.staysPaused {
                        self.staysPaused = false
                        self.started = true
                    }
                    self.refreshControls()
                    Task {
                        await self.autoAudio(item, source: source)
                        await self.loadEmbedded(item)
                    }
                    Task { await self.loadImageLevels(item) }
                case .failed:
                    // Le journal d'AVPlayer dit souvent mieux que l'erreur ce qui a cassé.
                    let event = item.errorLog()?.events.last
                    let detail = event.map { "\($0.errorStatusCode) \($0.errorComment ?? "")" } ?? ""
                    let underlying = (item.error as NSError?)?.userInfo[NSUnderlyingErrorKey].map { "\($0)" } ?? ""
                    let reason = [item.error?.localizedDescription ?? "?", detail, underlying]
                        .filter { !$0.isEmpty }.joined(separator: " | ")
                    Task { await self.fail(source, item: item, reason: reason) }
                default:
                    break
                }
            }
            .store(in: &itemObservers)
        // Piste audio changée dans le menu du système.
        NotificationCenter.default.publisher(for: AVPlayerItem.mediaSelectionDidChangeNotification, object: item)
            .receive(on: DispatchQueue.main)
            .sink { [weak self, weak item] _ in
                guard let self, let item, self.player.currentItem === item, self.phase == .playing else { return }
                Task {
                    await self.audioSelectionChanged(item, byUser: true)
                    self.legibleChanged(item)
                }
            }
            .store(in: &itemObservers)
        NotificationCenter.default.publisher(for: AVPlayerItem.didPlayToEndTimeNotification, object: item)
            .receive(on: DispatchQueue.main)
            .sink { [weak self] _ in self?.didReachEnd() }
            .store(in: &itemObservers)
        // Flux coupé en pleine lecture : `status` reste à `readyToPlay`.
        NotificationCenter.default.publisher(for: AVPlayerItem.failedToPlayToEndTimeNotification, object: item)
            .receive(on: DispatchQueue.main)
            .sink { [weak self, weak item] note in
                guard let self, let item, self.player.currentItem === item else { return }
                let error = note.userInfo?[AVPlayerItemFailedToPlayToEndTimeErrorKey] as? NSError
                let reason = error?.localizedDescription ?? "lecture interrompue"
                Task { await self.fail(source, item: item, reason: reason) }
            }
            .store(in: &itemObservers)
    }

    // MARK: Veille

    /// L'appli perd la main (bouton TV, veille, centre de contrôle). tvOS met
    /// la vidéo en pause juste avant : seule une pause plus ancienne vient de
    /// l'utilisateur.
    func resignActive() {
        pausedByUser = pausedSince.map { Date.now.timeIntervalSince($0) > 0.5 } ?? false
    }

    /// Veille ou bouton TV : la position est gardée, et rien ne change de
    /// source pendant l'absence (tvOS coupe les connexions de l'appli).
    func enterBackground() {
        guard suspendedAt == nil else { return }
        saveProgress()
        suspendedAt = reachedPosition
        watched.setVisible(false)
        lostInBackground = false
        startWatch?.cancel()
        player.pause()
    }

    /// Retour : le relais local et les connexions n'ont pas survécu à la
    /// suspension. La même source repart de la même position, relais relancé.
    func enterForeground() {
        guard let at = suspendedAt else { return }
        suspendedAt = nil
        watched.setVisible(true)
        guard phase == .playing || phase == .loading, let source = current, player.currentItem != nil || lostInBackground else { return }
        // La vidéo reste en pause, comme sur les autres télés ; un salon, lui, continue.
        if started { staysPaused = !inParty || pausedByUser && player.rate == 0 }
        log.info("retour au premier plan : \(source.provider.label, privacy: .public) reprise à \(Int(at)) s\(self.staysPaused ? ", en pause" : "", privacy: .public)")
        LocalProxy.shared.stop()
        player.replaceCurrentItem(with: nil)
        playTask?.cancel()
        playTask = Task { await play(source, at: at) }
    }

    /// Le son joue mais aucune image n'arrive en 4 s, comme sur le site : l'Apple TV ne sait pas lire ce format.
    private func watchImage(_ item: AVPlayerItem, source: PlaybackSource) {
        imageWatch?.cancel()
        imageWatch = Task { [weak self, weak item] in
            try? await Task.sleep(for: .seconds(4))
            guard !Task.isCancelled, let self, let item, self.player.currentItem === item, self.player.timeControlStatus == .playing,
                  !self.player.isExternalPlaybackActive, item.presentationSize == .zero else { return }
            await self.fail(source, item: item, reason: "aucune image", renew: false, unreadable: true)
        }
    }

    /// Erreurs d'AVFoundation pour un format illisible : décodeur absent, format inconnu, vidéo incompatible.
    private static let unreadableCodes: Set<Int> = [-11833, -11828, -11848]

    private static func isUnreadable(_ error: (any Error)?) -> Bool {
        guard let error = error as NSError? else { return false }
        return error.domain == AVFoundationErrorDomain && unreadableCodes.contains(error.code)
    }

    /// Source cassée : la suivante, une seule fois chacune, depuis la même position.
    private func fail(_ source: PlaybackSource, item: AVPlayerItem? = nil, reason: String, renew: Bool = true, unreadable: Bool = false) async {
        // En arrière-plan, la panne vient de la suspension : la source repartira au retour.
        guard suspendedAt == nil else {
            lostInBackground = source.id == current?.id
            log.info("\(source.provider.label, privacy: .public) interrompue en arrière-plan : \(reason, privacy: .public)")
            return
        }
        log.warning("\(source.provider.label, privacy: .public) en échec : \(reason, privacy: .public)")
        // Déjà remplacée (deux signaux pour la même panne).
        guard source.id == current?.id, !failedIds.contains(source.id), item == nil || player.currentItem === item else { return }
        let position = reachedPosition
        // URL à usage unique refusée ou expirée : une neuve. Deux erreurs au même endroit : source suivante.
        if renew, source.onDemand, renewedAt.map({ abs(position - $0) >= 10 }) ?? true {
            renewedAt = position
            player.replaceCurrentItem(with: nil)
            await play(source, at: position)
            return
        }
        // AVPlayer résout lui-même les adresses, sans le DNS de l'appli : le relais, lui, le suit.
        if !relayed, !started, item?.status == .failed, EncryptedDns.shared.state == .on, viaRelay.insert(source.id).inserted {
            await play(source, at: position)
            return
        }
        failedIds.insert(source.id)
        let left = sources.filter { !failedIds.contains($0.id) }
        // Les lecteurs extraits pendant la lecture sont en fin de liste : ils passent avant une image trop grande.
        let fitting = left.first {
            $0.language == left[0].language && !SourceSelector.overLimit($0, ratings: ratings, limit: PlaybackSettings.maxQuality())
        }
        if let next = fitting ?? left.first {
            show(unreadable || Self.isUnreadable(item?.error)
                ? String(localized: "Cet appareil ne sait pas lire cette source, essai de la suivante…", bundle: L10n.bundle)
                : String(localized: "Cette source ne marche pas, essai de la suivante…", bundle: L10n.bundle))
            await play(next, at: position)
            return
        }
        // Sources du serveur épuisées : les lecteurs à extraire sur la télé.
        guard deviceTask == nil else { return }
        player.replaceCurrentItem(with: nil)
        phase = .loading
        let request = target.request
        deviceTask = Task {
            defer { deviceTask = nil }
            guard !(await playFromDevice(at: position)) else { return }
            // Des routes lentes peuvent encore donner une source.
            await arriving?.value
            guard request == target.request, !Task.isCancelled else { return }
            if let late = sources.first(where: { !failedIds.contains($0.id) }) {
                playTask?.cancel()
                playTask = Task { await play(late, at: position) }
                return
            }
            guard !(await playFromDevice(at: position)), request == target.request, !Task.isCancelled else { return }
            phase = .failed
            refreshControls()
        }
    }

    // MARK: Boucle : position, passages, sauvegarde

    private func tick(_ time: CMTime) {
        guard phase == .playing, let item = player.currentItem else { return }
        position = time.seconds.isFinite ? time.seconds : 0
        let d = item.duration.seconds
        if d.isFinite, d > 0 { duration = d }
        if duration > 0 {
            saver.writeMetaOnce(target)
            if !segmentsRequested {
                segmentsRequested = true
                Task { await loadSegments() }
            }
        }
        ticks += 1
        if ticks % 10 == 0, player.rate > 0 { saveProgress() }
        autoSkip()
        menus.refreshContextualActions()
    }

    private func loadSegments() async {
        let r = target.request
        guard !r.isAnimeMode, duration > 0, !skipSettings.allOff else { return }
        guard let body = await model.movix.segments(type: r.isTv ? "tv" : "movie", tmdbId: r.tmdbId, durationSec: Int(duration),
                                                    season: r.season, episode: r.episode),
              r == target.request else { return }
        segments = SkipRules.segments(from: Data(body.utf8), duration: duration, settings: skipSettings)
    }

    /// Progression au format du site ; titre fini : épisode marqué vu.
    func saveProgress(ended: Bool = false) {
        guard phase == .playing else { return }
        saver.save(target, position: player.currentTime().seconds, duration: duration, ended: ended,
                   creditsStart: PlaybackRules.creditsStart(segments, duration: duration))
    }

    // MARK: Fin, suite, arrêt

    private func didReachEnd() {
        saveProgress(ended: true)
        guard !guided else { return }
        switch VideoEnd(hasNext: next != nil, autoplay: PlaybackSettings.autoplayNext() && !inParty) {
        case .advance: autoAdvance()
        case .card: break
        case .close: if !inParty { onFinish() }
        }
    }

    private func updateNextUp() {
        let hasNext = phase == .playing && !guided && next != nil
        let ending = hasNext && PlaybackRules.nearEnd(segments, at: position, duration: duration)
        // Dans un salon, l'hôte choisit : rien ne se lance seul pour les autres.
        let autoplay = PlaybackSettings.autoplayNext() && !inParty
        // Suite automatique coupée : la carte seule, du générique au bout de la vidéo compris.
        let stays = hasNext && !autoplay
        let offered = stays && (ending || duration > 0 && duration - position <= 1)
        if offered != nextOffered {
            nextOffered = offered
            // Vidéo déjà au bout : plus aucun passage de `tick` ne montrerait le bouton.
            menus.refreshContextualActions()
        }
        // Juste avant la fin : tvOS ne cache pas une barre déjà montrée, et la sienne revient au bout de la vidéo.
        menus.setTransportBar(!nextUp.stillWatching && !(stays && duration > 0 && duration - position <= 3))
        var state = nextUp
        let over = state.second(ending: ending, playing: player.timeControlStatus == .playing, autoplay: autoplay,
                                choosing: barVisible)
        // Écrit seulement s'il change : l'écran l'observe.
        guard state != nextUp else { return }
        nextUp = state
        if over { autoAdvance() } else { menus.refreshContextualActions() }
    }

    /// Épisode suivant lancé sans toucher la télécommande.
    private func autoAdvance() {
        guard !nextUp.stillWatching, !suspended else { return }
        if nextUp.advance() {
            playNext()
        } else {
            // Avant la pause, qui ferait revenir la barre sous la question.
            menus.setTransportBar(false)
            player.pause()
        }
        menus.refreshContextualActions()
    }

    /// Télécommande touchée : le compte des épisodes enchaînés repart à zéro.
    func userActivity() { nextUp.touched() }

    /// « Regarder le générique ».
    func keepCredits() {
        nextUp.keepCredits()
        menus.refreshContextualActions()
    }

    /// Réponse « Continuer » à « Tu regardes toujours ? », ou bouton « Épisode suivant ».
    func continueToNext() {
        userActivity()
        playNext()
    }

    // MARK: Préférences de lecture

    /// Source prête : le lecteur a déjà pris la langue réglée, reste le son
    /// d'origine d'une version originale sous-titrée.
    private func autoAudio(_ item: AVPlayerItem, source: PlaybackSource) async {
        if let group = try? await item.asset.loadMediaSelectionGroup(for: .audible), player.currentItem === item {
            let languages = group.options.map(Self.language)
            let original = prefs.preferredVersion != .vf || source.language == .vostfr
            let playing = Self.language(item.currentMediaSelection.selectedMediaOption(in: group))
            // Bonne langue déjà lue : l'audiodescription choisie par le système reste.
            if let index = SubtitleAuto.audio(languages, wanted: prefs.audio, original: original), languages[index] != playing {
                item.select(group.options[index], in: group)
                // Retenue tout de suite : le changement annoncé ensuite par le lecteur ne passe pas pour un choix de l'utilisateur.
                audioLanguage = languages[index]
                subtitles.audioChanged(audioLanguage)
            }
        }
        await audioSelectionChanged(item, byUser: false)
    }

    private static func language(_ option: AVMediaSelectionOption?) -> String? {
        SubtitleAuto.langOf(option?.extendedLanguageTag ?? option?.locale?.language.languageCode?.identifier)
    }

    // MARK: Sous-titres de la vidéo

    private func loadEmbedded(_ item: AVPlayerItem) async {
        guard let group = try? await item.asset.loadMediaSelectionGroup(for: .legible), player.currentItem === item else { return }
        legible = group
        legibleIndex = selectedLegible(item)
        subtitles.embeddedFound(group.options.enumerated().map { index, option in
            SubtitleTrack(url: "", label: option.displayName, lang: Self.language(option) ?? "und",
                          format: "embedded", isDefault: option == group.defaultOption,
                          forced: option.hasMediaCharacteristic(.containsOnlyForcedSubtitles), embeddedIndex: index)
        })
    }

    private func selectedLegible(_ item: AVPlayerItem) -> Int? {
        guard let legible, let option = item.currentMediaSelection.selectedMediaOption(in: legible) else { return nil }
        return legible.options.firstIndex(of: option)
    }

    private func selectEmbedded(_ index: Int?) {
        guard let legible, let item = player.currentItem, index.map(legible.options.indices.contains) ?? true else { return }
        // Retenu avant : ce changement n'est pas un choix de l'utilisateur.
        legibleIndex = index
        item.select(index.map { legible.options[$0] }, in: legible)
    }

    private func legibleChanged(_ item: AVPlayerItem) {
        guard player.currentItem === item, legible != nil else { return }
        let index = selectedLegible(item)
        guard index != legibleIndex else { return }
        legibleIndex = index
        subtitles.embeddedChanged(index)
    }

    /// Langue du son lu : donnée aux sous-titres (leur préférence dépend de la
    /// version), et retenue si l'utilisateur l'a changée.
    private func audioSelectionChanged(_ item: AVPlayerItem, byUser: Bool) async {
        guard let group = try? await item.asset.loadMediaSelectionGroup(for: .audible),
              player.currentItem === item else { return }
        let lang = Self.language(item.currentMediaSelection.selectedMediaOption(in: group))
        guard lang != audioLanguage else { return }
        let known = audioLanguage
        audioLanguage = lang
        subtitles.audioChanged(lang)
        if byUser, known != nil, let lang { remember { $0.with(audio: lang) } }
    }

    /// Retient un choix fait pendant la lecture, si « Retenir mes derniers choix » est ouvert.
    private func remember(_ update: (PlaybackPrefs) -> PlaybackPrefs) {
        guard prefs.remember else { return }
        let next = update(prefs)
        guard next != prefs else { return }
        prefs = next
        subtitles.prefs = next
        model.settings.save(next)
    }

    func playNext() {
        guard let next else { return }
        playEpisode(season: next.season, episode: next.episode)
    }

    /// Lance un autre épisode de la série (suite, ou choix du menu Épisodes).
    func playEpisode(season: Int, episode: Int) {
        guard target.request.isTv, season != target.request.season || episode != target.request.episode else { return }
        var next = target
        next.request.season = season
        next.request.episode = episode
        next.episodeTitle = seasonEpisodes[season]?.first { $0.number == episode }?.title
        open(next)
    }

    /// Remplace le titre lu par un autre.
    func open(_ next: PlayTarget) {
        saveProgress()
        // La fin de l'épisode quitté ne doit pas passer pour celle du nouveau : la carte de la suite s'y montrerait.
        position = 0
        duration = 0
        staysPaused = false
        let request = next.request
        if request.type != target.request.type || request.tmdbId != target.request.tmdbId || request.isAnimeMode != target.request.isAnimeMode {
            episodesTask?.cancel()
            episodesTask = nil
            seasonEpisodes = [:]
        }
        target = next
        nextUp.episodeStarted()
        watched.watch(nil)
        player.replaceCurrentItem(with: nil)
        // Plus rien à enregistrer tant que le nouvel épisode n'est pas lancé.
        phase = .loading
        saver.episodeChanged()
        playTask?.cancel()
        playTask = Task {
            if target.episodeTitle == nil, request.isTv, !request.isAnimeMode {
                let episodes = (try? await model.catalog.episodes(tvId: request.tmdbId, season: request.season ?? 1)) ?? []
                if target.request == request { target.episodeTitle = episodes.first { $0.number == request.episode }?.title }
            }
            await start()
        }
    }

    /// Passage à sauter tout seul, une fois. Au générique qui mène à la fin, la suite automatique décide.
    private func autoSkip() {
        guard !guided, let s = PlaybackRules.activeSegment(segments, at: position), skipSettings.mode(of: s.kind) == .auto,
              autoSkipped.insert(s.start).inserted else { return }
        if s.kind.isEnd, duration - s.end < 5 { didReachEnd() } else { player.seek(to: CMTime(seconds: s.end, preferredTimescale: 600)) }
    }

    /// Saute le passage en cours ; un générique qui va jusqu'au bout lance la suite ou ferme.
    func skipSegment() {
        guard let s = PlaybackRules.activeSegment(segments, at: position) else { return }
        if s.kind.isEnd, duration > 0, duration - s.end < 5 {
            saveProgress(ended: true)
            if next != nil, !guided { return playNext() }
            if !inParty { return onFinish() }
        }
        player.seek(to: CMTime(seconds: s.end, preferredTimescale: 600))
    }

    private static func refusal(_ access: Access?) -> Phase {
        if case .blocked(let age, let limit)? = access { return .blocked(age: age, limit: limit) }
        return .unchecked
    }

    /// Limite d'âge changée pendant la lecture : la vidéo s'arrête et l'écran dit pourquoi.
    func refuse(_ access: Access?) {
        stop()
        phase = Self.refusal(access)
    }

    func stop() {
        saveProgress()
        watched.stop()
        playTask?.cancel()
        startWatch?.cancel()
        imageWatch?.cancel()
        arriving?.cancel()
        deviceTask?.cancel()
        backgroundExtract?.cancel()
        quality.cancel()
        episodesTask?.cancel()
        noticeTask?.cancel()
        extractions.reset()
        subtitleSearch?.cancel()
        player.pause()
        player.replaceCurrentItem(with: nil)
        itemObservers = []
        secondTimer = nil
        if let timeObserver { player.removeTimeObserver(timeObserver) }
        if let subtitleObserver { player.removeTimeObserver(subtitleObserver) }
        timeObserver = nil
        subtitleObserver = nil
        model.store.flush()
    }

    // MARK: Menu Épisodes

    /// Épisodes de la saison en cours d'abord, puis des autres saisons. Une
    /// fois par série : la liste sert aussi aux épisodes suivants.
    private func loadEpisodes() {
        let r = target.request
        guard r.isTv, !r.isAnimeMode, episodesTask == nil else { return }
        let first = r.season ?? 1
        let order = [first] + target.seasons.filter { $0 != first }
        let catalog = model.catalog
        episodesTask = Task { [weak self] in
            for s in order {
                let list = (try? await catalog.episodes(tvId: r.tmdbId, season: s)) ?? []
                guard let self, !Task.isCancelled else { return }
                guard !list.isEmpty else { continue }
                self.seasonEpisodes[s] = list
                self.refreshControls()
            }
        }
    }

    func show(_ text: String) {
        notice = text
        noticeTask?.cancel()
        noticeTask = Task { [weak self] in
            try? await Task.sleep(for: .seconds(4))
            guard !Task.isCancelled else { return }
            self?.notice = nil
        }
    }

    // MARK: Vérifier la qualité

    /// Mesure la qualité d'image réelle de toutes les sources du menu :
    /// celles du serveur, celles extraites sur la télé et celles à extraire
    /// (extraites d'abord). Rien n'est lancé ni coupé : playlist maîtresse ou
    /// en-tête MP4 seulement. Sans effet si une vérification tourne déjà.
    func checkQuality() {
        guard !quality.isRunning else { return }
        let request = target.request
        quality.run(
            PlayerMenuRules.qualityTargets(sources: sources, deviceRows: deviceRows()),
            isCurrent: { [weak self] in self?.target.request == request },
            measure: { [weak self] in await self?.measure($0) ?? .unavailable },
            onChange: { [weak self] in self?.refreshControls() },
            onEnd: { [weak self] in
                guard let self else { return }
                self.log.info("vérification de la qualité finie : \(self.quality.results.count) source(s)")
            }
        )
    }

}
