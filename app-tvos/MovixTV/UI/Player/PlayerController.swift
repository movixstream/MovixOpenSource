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
        /// Aucune source lisible sur l'Apple TV (`withEmbeds` : des lecteurs existaient, mais aucun ne s'est extrait).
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
    /// Lecteurs embed à extraire sur la télé, hébergeur reconnu par le userscript.
    private(set) var deviceSources: [PlaybackSource] = []
    /// Extraction sur la télé en cours pour démarrer (écran d'attente).
    private(set) var extracting = false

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
    @ObservationIgnored private let extractions = DeviceExtractions()
    /// Préférences de lecture du profil, lues à chaque titre.
    @ObservationIgnored private var prefs = PlaybackPrefs()
    /// Langue audio en place : une autre choisie dans le menu du système devient la préférée.
    @ObservationIgnored private var audioLanguage: String?
    @ObservationIgnored private var deviceTask: Task<Void, Never>?
    @ObservationIgnored private var backgroundExtract: Task<Void, Never>?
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
        subtitles.onRemember = { [weak self] version, lang in
            self?.remember { $0.withSubtitles(version, lang) }
        }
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
        deviceSources = []
        backgroundExtract?.cancel()
        deviceTask?.cancel()
        extractions.reset()
        // Le moteur démarre pendant que les routes répondent.
        extractions.warmUp()
        let request = target.request
        // Nouvel épisode : les préférences décident à nouveau (un choix manuel ne vaut que pour l'épisode).
        prefs = PlaybackSettings.prefs(scope: PlaybackSettings.scope(model.accounts.account))
        audioLanguage = nil
        player.setMediaSelectionCriteria(
            AVPlayerMediaSelectionCriteria(preferredLanguages: PlaybackPrefs.audioLanguages(prefs.audio), preferredMediaCharacteristics: nil),
            forMediaCharacteristic: .audible)
        let prefer = prefs.preferredVersion
        subtitles.reset()
        subtitles.prefs = prefs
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
        sources = SourceSelector.deferringUHD(SourceSelector.playable(all, prefer: prefer), hdr: AVPlayer.eligibleForHDRPlayback)
        // Seuls les liens que le userscript sait extraire sont gardés, sous
        // l'hébergeur qu'il reconnaît ; sans moteur, la liste telle quelle.
        let device = SourceSelector.deviceOnly(all, prefer: prefer)
        let types = await extractions.embedTypes(device.compactMap(\.embedUrl)) ?? [:]
        guard !Task.isCancelled, request == target.request else { return }
        deviceSources = types.isEmpty ? device : device.compactMap { s in
            guard let embed = s.embedUrl, let type = types[embed] else { return nil }
            var known = s
            known.host = type
            known.label = SourceParsers.extractedLabel(host: type, lang: s.language, tag: s.langTag)
            return known
        }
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
        let start = resumePosition()
        // Version préférée (VOSTFR, VO) absente du serveur mais à extraire sur la
        // télé : une série d'extractions d'abord, sans attendre les lentes, sinon le serveur.
        if let first = sources.first, prefer != .vf, first.language != prefer,
           SourceSelector.deviceCandidates(deviceSources, prefer: prefer).contains(where: { $0.language == prefer }),
           await playFromDevice(at: start, only: prefer, maxBatches: 1, waitSlow: false) {
            // Lancée depuis la télé.
        } else if let first = sources.first {
            await play(first, at: start)
        } else if !(await playFromDevice(at: start)) {
            guard request == target.request else { return }
            phase = .noSource(withEmbeds: all.contains { $0.embedUrl != nil })
            refreshControls()
            return
        }
        extractAllInBackground()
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
        // Choisie à la main : sa version devient la préférée pour la suite.
        if source.language != .unknown { remember { $0.with(version: source.language) } }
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
                    Task { await self.audioSelectionChanged(item, byUser: false) }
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
        // Piste audio changée dans le menu du système.
        NotificationCenter.default.publisher(for: AVPlayerItem.mediaSelectionDidChangeNotification, object: item)
            .receive(on: DispatchQueue.main)
            .sink { [weak self, weak item] _ in
                guard let self, let item, self.player.currentItem === item, self.phase == .playing else { return }
                Task { await self.audioSelectionChanged(item, byUser: true) }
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
        let position = at.isFinite ? at : 0
        if let next = sources.first(where: { !failedIds.contains($0.id) }) {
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
            guard !(await playFromDevice(at: position)), request == target.request, !Task.isCancelled else { return }
            phase = .failed
            refreshControls()
        }
    }

    // MARK: Extraction sur la télé

    /// Extrait les lecteurs trois à la fois, dans l'ordre de
    /// `SourceSelector.deviceCandidates`, et lance le premier qui marche.
    /// Une série a 3 s pour donner un flux avant que la suivante parte ; ses
    /// lecteurs lents continuent et comptent dès qu'ils finissent. Après la
    /// dernière série, on attend ceux qui restent. `false` si aucun n'a donné
    /// de flux. Repris de `playFromDevice` d'Android TV.
    private func playFromDevice(at start: Double, only: Lang? = nil, maxBatches: Int = .max, waitSlow: Bool = true) async -> Bool {
        let candidates = SourceSelector.deviceCandidates(deviceSources, prefer: prefs.preferredVersion)
            .filter { !failedIds.contains($0.id) && (only == nil || $0.language == only) }
        guard !candidates.isEmpty else { return false }
        let request = target.request
        extracting = true
        defer { extracting = false }
        let batches = stride(from: 0, to: candidates.count, by: 3).map { Array(candidates[$0..<min($0 + 3, candidates.count)]) }
            .prefix(maxBatches)
        var tried: [PlaybackSource] = []
        var entries: [ExtractionRace.Entry<Extraction>] = []
        for (n, batch) in batches.enumerated() {
            let from = entries.count
            for s in batch {
                tried.append(s)
                entries.append(extractions.entry(s))
            }
            let wait: Duration? = waitSlow && n == batches.count - 1 ? nil : .seconds(3)
            let index = await ExtractionRace.firstGood(entries, ok: { $0.ok }, wait: wait, graceFrom: from)
            // Autre épisode ou écran fermé : celui d'après s'en occupe.
            guard !Task.isCancelled, request == target.request else { return true }
            for (i, s) in tried.enumerated() where entries[i].done?.ok == false { failedIds.insert(s.id) }
            if let index, let e = entries[index].done {
                let playable = DeviceExtractions.playable(tried[index], e)
                sources = sources.filter { $0.id != playable.id } + [playable]
                // Les autres extractions continuent : leur résultat servira aux bascules.
                await play(playable, at: start)
                return true
            }
        }
        return false
    }

    /// Extrait pendant la lecture les lecteurs pas encore essayés, deux à la
    /// fois, 3 s chacun avant de laisser partir les suivants : ceux qui
    /// marchent rejoignent le menu « Source ».
    private func extractAllInBackground() {
        backgroundExtract?.cancel()
        let todo = SourceSelector.deviceCandidates(deviceSources, prefer: prefs.preferredVersion)
            .filter { s in !sources.contains { $0.id == s.id } }
        guard !todo.isEmpty else { return }
        let request = target.request
        backgroundExtract = Task { [weak self] in
            for pairStart in stride(from: 0, to: todo.count, by: 2) {
                guard let self, !Task.isCancelled, request == self.target.request else { return }
                let pair = Array(todo[pairStart..<min(pairStart + 2, todo.count)])
                let entries = pair.map { self.extractions.entry($0) }
                for (s, entry) in zip(pair, entries) {
                    Task { [weak self] in
                        guard let e = await entry.value() else { return }
                        self?.adopt(s, e, for: request)
                    }
                }
                let clock = ContinuousClock()
                let deadline = clock.now + .seconds(3)
                while !entries.allSatisfy(\.isFinished), clock.now < deadline {
                    try? await Task.sleep(for: .milliseconds(100))
                }
            }
        }
    }

    /// Extraction de fond finie : la source rejoint la liste si elle a marché.
    private func adopt(_ source: PlaybackSource, _ e: Extraction, for request: PlayRequest) {
        guard request == target.request else { return }
        guard e.ok else {
            failedIds.insert(source.id)
            return
        }
        guard !sources.contains(where: { $0.id == source.id }) else { return }
        sources.append(DeviceExtractions.playable(source, e))
        refreshControls()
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
        if next != nil, PlaybackSettings.autoplayNext() { playNext() } else { onFinish() }
    }

    // MARK: Préférences de lecture

    /// Langue du son lu : donnée aux sous-titres (leur préférence dépend de la
    /// version), et retenue si l'utilisateur l'a changée.
    private func audioSelectionChanged(_ item: AVPlayerItem, byUser: Bool) async {
        guard let group = try? await item.asset.loadMediaSelectionGroup(for: .audible),
              player.currentItem === item else { return }
        let option = item.currentMediaSelection.selectedMediaOption(in: group)
        let lang = SubtitleAuto.langOf(option?.extendedLanguageTag ?? option?.locale?.language.languageCode?.identifier)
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
        PlaybackSettings.save(next, scope: PlaybackSettings.scope(model.accounts.account))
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
        deviceTask?.cancel()
        backgroundExtract?.cancel()
        extractions.reset()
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
        // Lecteur extrait : son hébergeur et sa version, puis le fournisseur qui l'a trouvé.
        if source.extracted { return [source.label, source.provider.label, source.quality].compactMap { $0 }.joined(separator: " · ") }
        return [source.provider.label, source.langLabel, source.quality].compactMap { $0 }.joined(separator: " · ")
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
