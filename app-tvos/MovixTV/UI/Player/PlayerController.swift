import AVFoundation
import AVKit
import Combine
import Observation
import os
import UIKit

/// Ce qu'on lance : la requête et de quoi remplir l'écran et « Reprendre ».
nonisolated struct PlayTarget: Hashable, Sendable {
    var request: PlayRequest
    var title: String
    var backdropPath: String?
    var episodeTitle: String?
    /// Saisons réelles de la série, pour trouver l'épisode suivant.
    var seasons: [Int] = []

    var progressKey: String {
        request.isTv
            ? Library.episodeProgressKey(request.tmdbId, season: request.season ?? 1, episode: request.episode ?? 1)
            : Library.movieProgressKey(request.tmdbId)
    }
}

/// Un lecteur par écran : sources, AVPlayer, progression, passages, suite.
/// Port de `PlayerController.kt`, avec l'interface du lecteur du système.
@Observable
final class PlayerController {
    enum Phase: Equatable {
        case loading
        case playing
        /// Aucune source lisible sur l'Apple TV (`withEmbeds` : il en existe à extraire, phase 3).
        case noSource(withEmbeds: Bool)
        /// Toutes les sources ont échoué.
        case failed
        /// Titre hors de la restriction d'âge du profil.
        case blocked
    }

    let player = AVPlayer()
    private(set) var target: PlayTarget
    private(set) var phase: Phase = .loading
    /// Sources jouables, dans l'ordre des essais.
    private(set) var sources: [PlaybackSource] = []
    private(set) var current: PlaybackSource?
    private(set) var segments: [MediaSegment] = []
    private(set) var position: Double = 0
    private(set) var duration: Double = 0
    private(set) var next: (season: Int, episode: Int)?

    @ObservationIgnored private let model: AppModel
    @ObservationIgnored private let onFinish: () -> Void
    @ObservationIgnored private weak var viewController: AVPlayerViewController?
    @ObservationIgnored private var failedIds: Set<String> = []
    @ObservationIgnored private var itemObservers: Set<AnyCancellable> = []
    @ObservationIgnored private var timeObserver: Any?
    @ObservationIgnored private var subtitleObserver: Any?
    @ObservationIgnored private var subtitleSearch: Task<Void, Never>?
    let subtitles: SubtitleController
    @ObservationIgnored private var ticks = 0
    @ObservationIgnored private var metaWritten = false
    @ObservationIgnored private var segmentsRequested = false
    @ObservationIgnored private var pendingStart: Double = 0
    @ObservationIgnored private var playTask: Task<Void, Never>?
    @ObservationIgnored private let log = Logger(subsystem: "com.movix.tvos", category: "player")

    init(target: PlayTarget, model: AppModel, onFinish: @escaping () -> Void) {
        self.target = target
        self.model = model
        self.onFinish = onFinish
        subtitles = SubtitleController(session: model.session)
        player.allowsExternalPlayback = false
        timeObserver = player.addPeriodicTimeObserver(forInterval: CMTime(value: 1, timescale: 1), queue: .main) { [weak self] time in
            MainActor.assumeIsolated { self?.tick(time) }
        }
        // Les répliques demandent plus fin que la seconde.
        subtitleObserver = player.addPeriodicTimeObserver(forInterval: CMTime(value: 1, timescale: 5), queue: .main) { [weak self] time in
            MainActor.assumeIsolated { self?.subtitles.update(position: time.seconds) }
        }
        subtitles.onChange = { [weak self] in self?.refreshControls() }
    }

    func attach(_ controller: AVPlayerViewController) {
        viewController = controller
        refreshControls()
    }

    // MARK: Démarrage

    /// Cherche les sources de la cible et lance la première qui marche.
    func start() async {
        phase = .loading
        failedIds = []
        segments = []
        segmentsRequested = false
        metaWritten = false
        next = nil
        let request = target.request
        subtitles.reset()
        subtitleSearch?.cancel()
        subtitleSearch = Task { [model, subtitles] in
            // Numéros d'anime-sama : les sous-titres de l'épisode TMDB seraient ceux d'un autre.
            guard !request.isAnimeMode else { return }
            let imdb = try? await model.catalog.details(type: request.type, id: request.tmdbId).imdbId
            await subtitles.search(request, imdbId: imdb, language: L10n.language == .en ? "en" : "fr")
        }
        // Même vérification que la fiche : une reprise lancée de l'accueil n'y passe pas.
        guard (try? await model.catalog.access(type: request.type, id: request.tmdbId)) == .allowed else {
            if request == target.request { phase = .blocked }
            return
        }
        // Reprise lancée de l'accueil : saisons et titre viennent de la fiche.
        if (request.isTv && target.seasons.isEmpty) || target.title.isEmpty,
           let details = try? await model.catalog.details(type: request.type, id: request.tmdbId) {
            if target.seasons.isEmpty { target.seasons = details.seasonNumbers }
            if target.title.isEmpty { target.title = details.item.title }
            if target.backdropPath == nil { target.backdropPath = details.item.backdropPath }
        }
        // SwiftFlux : route ouverte aux télés, sans compte.
        let client = model.swiftflux
        let season = request.isTv ? request.season ?? 1 : nil
        let episode = request.isTv ? request.episode ?? 1 : nil
        let all = await model.sources.load(request, vipKey: model.vip.activeKey) { index in
            await client.resolve(tmdbId: request.tmdbId, season: season, episode: episode, index: index)
                .map { (url: $0.url, quality: $0.quality) }
        }
        guard !Task.isCancelled, request == target.request else { return }
        sources = SourceSelector.deferringUHD(SourceSelector.playable(all), hdr: AVPlayer.eligibleForHDRPlayback)
        #if DEBUG
        // Développement : `SIMCTL_CHILD_MOVIX_SOURCE=swiftflux` essaie d'abord ce fournisseur.
        if let raw = ProcessInfo.processInfo.environment["MOVIX_SOURCE"], let wanted = Provider(rawValue: raw) {
            sources = sources.filter { $0.provider == wanted } + sources.filter { $0.provider != wanted }
        }
        #endif
        log.info("\(all.count) source(s), \(self.sources.count) jouable(s)")
        guard let first = sources.first else {
            phase = .noSource(withEmbeds: all.contains { $0.embedUrl != nil })
            refreshControls()
            return
        }
        await play(first, at: resumePosition())
        await findNext()
    }

    /// Position enregistrée, sauf si le titre était fini.
    private func resumePosition() -> Double {
        #if DEBUG
        // Développement : `MOVIX_START=5000` démarre à cette position (secondes).
        if let start = ProcessInfo.processInfo.environment["MOVIX_START"].flatMap(Double.init) { return start }
        #endif
        guard let p = Library.progress(model.store.values, target.progressKey), !Library.isFinished(p) else { return 0 }
        return p.position
    }

    private func findNext() async {
        let request = target.request
        guard request.isTv, let season = request.season, let episode = request.episode else { return }
        let catalog = model.catalog
        let found = await PlaybackRules.nextEpisode(season: season, episode: episode, seasons: target.seasons) { s in
            ((try? await catalog.episodes(tvId: request.tmdbId, season: s)) ?? []).map(\.number)
        }
        guard request == target.request else { return }
        next = found
        refreshControls()
    }

    // MARK: Lecture d'une source

    func select(_ source: PlaybackSource) {
        guard source.id != current?.id else { return }
        failedIds.remove(source.id)
        let at = phase == .playing ? player.currentTime().seconds : pendingStart
        playTask?.cancel()
        playTask = Task { await play(source, at: at.isFinite ? at : 0) }
    }

    private func play(_ source: PlaybackSource, at start: Double) async {
        current = source
        pendingStart = start
        subtitles.sourceChanged(source)
        refreshControls()
        guard let url = await streamURL(for: source), !Task.isCancelled else {
            if !Task.isCancelled { await fail(source, reason: "pas d'adresse") }
            return
        }
        let item = AVPlayerItem(asset: AVURLAsset(url: url))
        item.externalMetadata = metadata()
        observe(item, source: source, start: start)
        player.replaceCurrentItem(with: item)
        player.play()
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
        guard source.provider == .vodix || !source.headers.isEmpty else { return url }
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
        item.publisher(for: \.status)
            .receive(on: DispatchQueue.main)
            .sink { [weak self, weak item] status in
                guard let self, let item, self.player.currentItem === item else { return }
                switch status {
                case .readyToPlay:
                    guard self.phase != .playing || self.current?.id == source.id else { return }
                    if start > 1 { item.seek(to: CMTime(seconds: start, preferredTimescale: 600), completionHandler: nil) }
                    self.phase = .playing
                    self.refreshControls()
                case .failed:
                    // Le journal d'AVPlayer dit souvent mieux que l'erreur ce qui a cassé.
                    let event = item.errorLog()?.events.last
                    let detail = event.map { "\($0.errorStatusCode) \($0.errorComment ?? "")" } ?? ""
                    let underlying = (item.error as NSError?)?.userInfo[NSUnderlyingErrorKey].map { "\($0)" } ?? ""
                    let reason = [item.error?.localizedDescription ?? "?", detail, underlying]
                        .filter { !$0.isEmpty }.joined(separator: " | ")
                    Task { await self.fail(source, reason: reason) }
                default:
                    break
                }
            }
            .store(in: &itemObservers)
        NotificationCenter.default.publisher(for: AVPlayerItem.didPlayToEndTimeNotification, object: item)
            .receive(on: DispatchQueue.main)
            .sink { [weak self] _ in self?.didReachEnd() }
            .store(in: &itemObservers)
    }

    /// Source cassée : la suivante, une seule fois chacune, depuis la même position.
    private func fail(_ source: PlaybackSource, reason: String) async {
        log.warning("\(source.provider.label, privacy: .public) en échec : \(reason, privacy: .public)")
        failedIds.insert(source.id)
        let at = phase == .playing ? player.currentTime().seconds : pendingStart
        guard let next = sources.first(where: { !failedIds.contains($0.id) }) else {
            player.replaceCurrentItem(with: nil)
            phase = .failed
            refreshControls()
            return
        }
        await play(next, at: at.isFinite ? at : 0)
    }

    // MARK: Boucle : position, passages, sauvegarde

    private func tick(_ time: CMTime) {
        guard phase == .playing, let item = player.currentItem else { return }
        position = time.seconds.isFinite ? time.seconds : 0
        let d = item.duration.seconds
        if d.isFinite, d > 0 { duration = d }
        if duration > 0 {
            writeMetaOnce()
            if !segmentsRequested {
                segmentsRequested = true
                Task { await loadSegments() }
            }
        }
        ticks += 1
        if ticks % 10 == 0, player.rate > 0 { saveProgress() }
        refreshContextualActions()
    }

    private func loadSegments() async {
        let r = target.request
        guard !r.isAnimeMode, duration > 0 else { return }
        guard let body = await model.movix.segments(type: r.isTv ? "tv" : "movie", tmdbId: r.tmdbId, durationSec: Int(duration),
                                                    season: r.season, episode: r.episode),
              r == target.request else { return }
        segments = PlaybackRules.segments(from: Data(body.utf8), duration: duration)
    }

    /// Progression au format du site ; titre fini : épisode marqué vu.
    func saveProgress(ended: Bool = false) {
        guard phase == .playing, duration > 0 else { return }
        let pos = ended ? duration : player.currentTime().seconds
        guard pos.isFinite else { return }
        let store = model.store
        let r = target.request
        if let value = Library.progressOnStop(position: pos, duration: duration) {
            store.set(target.progressKey, value)
        }
        if r.isTv, pos / duration >= Library.finishedRatio {
            store.set(Library.watchedEpisodesKey(r.tmdbId),
                      Library.markWatched(store.values, tvId: r.tmdbId, season: r.season ?? 1, episode: r.episode ?? 1))
        }
    }

    /// Carte « Reprendre » (titre, image, épisode) et liste « Reprendre » du site.
    private func writeMetaOnce() {
        guard !metaWritten else { return }
        metaWritten = true
        let store = model.store
        let key = target.progressKey
        let known = Library.watchMeta(store.values)[key]
        var meta = known ?? WatchMeta(title: target.title)
        meta.title = target.title.isEmpty ? meta.title : target.title
        meta.backdropPath = target.backdropPath ?? known?.backdropPath
        meta.episodeName = target.episodeTitle ?? known?.episodeName
        store.set(TvKeys.watchMeta, Library.putWatchMeta(store.values, key: key, meta: meta))
        let r = target.request
        store.set(Library.continueKey, Library.touchContinue(store.values, type: r.type, id: r.tmdbId, season: r.season, episode: r.episode))
    }

    // MARK: Fin, suite, arrêt

    private func didReachEnd() {
        saveProgress(ended: true)
        if next != nil { playNext() } else { onFinish() }
    }

    func playNext() {
        guard let next, target.request.isTv else { return }
        saveProgress()
        var request = target.request
        request.season = next.season
        request.episode = next.episode
        target.request = request
        target.episodeTitle = nil
        player.replaceCurrentItem(with: nil)
        playTask?.cancel()
        playTask = Task {
            let episodes = (try? await model.catalog.episodes(tvId: request.tmdbId, season: next.season)) ?? []
            if target.request == request { target.episodeTitle = episodes.first { $0.number == next.episode }?.title }
            await start()
        }
    }

    /// Saute le passage en cours ; un générique qui va jusqu'au bout lance la suite ou ferme.
    func skipSegment() {
        guard let s = PlaybackRules.activeSegment(segments, at: position) else { return }
        if s.kind.isEnd, duration > 0, duration - s.end < 5 {
            saveProgress(ended: true)
            if next != nil { playNext() } else { onFinish() }
            return
        }
        player.seek(to: CMTime(seconds: s.end, preferredTimescale: 600))
    }

    func stop() {
        saveProgress()
        playTask?.cancel()
        subtitleSearch?.cancel()
        player.pause()
        player.replaceCurrentItem(with: nil)
        itemObservers = []
        if let timeObserver { player.removeTimeObserver(timeObserver) }
        if let subtitleObserver { player.removeTimeObserver(subtitleObserver) }
        timeObserver = nil
        subtitleObserver = nil
        model.store.flush()
    }

    // MARK: Interface du lecteur du système

    /// Menu « Source » de la barre de lecture.
    private func refreshControls() {
        guard let vc = viewController else { return }
        let actions = sources.map { source in
            UIAction(title: Self.label(of: source),
                     state: source.id == current?.id ? .on : .off) { [weak self] _ in
                self?.select(source)
            }
        }
        var menus: [UIMenuElement] = []
        if let subtitleMenu = subtitles.menu() { menus.append(subtitleMenu) }
        if actions.count > 1 {
            menus.append(UIMenu(title: String(localized: "Source", bundle: L10n.bundle), image: UIImage(systemName: "server.rack"), children: actions))
        }
        vc.transportBarCustomMenuItems = menus
        refreshContextualActions()
    }

    @ObservationIgnored private var shownAction: String?

    /// « Passer l'intro » pendant un passage, « Épisode suivant » à la fin.
    private func refreshContextualActions() {
        guard let vc = viewController else { return }
        var id: String?
        var action: UIAction?
        if let s = PlaybackRules.activeSegment(segments, at: position), !(s.kind.isEnd && next != nil) {
            id = "skip-\(s.kind.rawValue)-\(s.start)"
            action = UIAction(title: Self.skipLabel(s.kind)) { [weak self] _ in self?.skipSegment() }
        } else if next != nil, PlaybackRules.nearEnd(segments, at: position, duration: duration) {
            id = "next"
            action = UIAction(title: String(localized: "Épisode suivant", bundle: L10n.bundle),
                              image: UIImage(systemName: "forward.end.fill")) { [weak self] _ in self?.playNext() }
        }
        guard id != shownAction else { return }
        shownAction = id
        vc.contextualActions = action.map { [$0] } ?? []
    }

    static func label(of source: PlaybackSource) -> String {
        [source.provider.label, source.langLabel, source.quality].compactMap { $0 }.joined(separator: " · ")
    }

    private static func skipLabel(_ kind: SegmentKind) -> String {
        switch kind {
        case .intro: String(localized: "Passer l'intro", bundle: L10n.bundle)
        case .recap: String(localized: "Passer le récap", bundle: L10n.bundle)
        case .preview: String(localized: "Passer l'aperçu", bundle: L10n.bundle)
        case .outro, .credits: String(localized: "Passer le générique", bundle: L10n.bundle)
        }
    }

    /// Titre et épisode dans « À l'écran » du système.
    private func metadata() -> [AVMetadataItem] {
        func item(_ id: AVMetadataIdentifier, _ value: String) -> AVMetadataItem {
            let m = AVMutableMetadataItem()
            m.identifier = id
            m.value = value as NSString
            m.extendedLanguageTag = "und"
            return m.copy() as! AVMetadataItem
        }
        var items = [item(.commonIdentifierTitle, target.title)]
        let r = target.request
        if r.isTv, let s = r.season, let e = r.episode {
            let episode = String(localized: "S\(s) É\(e)", bundle: L10n.bundle)
            items.append(item(.iTunesMetadataTrackSubTitle, [episode, target.episodeTitle].compactMap { $0 }.joined(separator: " · ")))
        }
        return items
    }
}
