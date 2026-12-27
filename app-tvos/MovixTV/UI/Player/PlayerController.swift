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
        /// Restriction d'âge invérifiable (réseau coupé) : rien n'est lancé.
        case unchecked
    }

    let player = AVPlayer()
    private(set) var target: PlayTarget
    private(set) var phase: Phase = .loading
    /// Sources jouables, dans l'ordre des essais.
    private(set) var sources: [PlaybackSource] = []
    private(set) var current: PlaybackSource?
    /// La source en cours a commencé à défiler : jusque-là, AVPlayer prêt
    /// ne montre qu'un écran noir et l'attente reste affichée.
    private(set) var started = false
    private(set) var segments: [MediaSegment] = []
    private(set) var position: Double = 0
    private(set) var duration: Double = 0
    private(set) var next: (season: Int, episode: Int)?
    /// Lecteurs embed à extraire sur la télé, hébergeur reconnu par le userscript.
    private(set) var deviceSources: [PlaybackSource] = []
    /// Extraction sur la télé en cours pour démarrer (écran d'attente).
    private(set) var extracting = false
    /// Lecteur extrait à la demande depuis le menu Source.
    private(set) var extractingId: String?
    /// Épisodes de la série par saison, pour le menu Épisodes (gardés d'un épisode à l'autre).
    private(set) var seasonEpisodes: [Int: [Episode]] = [:]
    /// « Vérifier la qualité » : résultat par source (`PlaybackSource.id`), gardé jusqu'au changement d'épisode.
    private(set) var quality: [String: QualityResult] = [:]
    /// Avancement de la vérification, `nil` tant qu'elle n'a pas été lancée sur cet épisode.
    private(set) var qualityProgress: QualityProgress?
    /// Message bref par-dessus la vidéo (extraction ratée).
    private(set) var notice: String?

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
    /// Titre enregistré comme fini (générique sauté) : la fermeture ou la suite n'y remet pas la position réelle.
    @ObservationIgnored private var finished = false
    @ObservationIgnored private var segmentsRequested = false
    @ObservationIgnored private var pendingStart: Double = 0
    /// Position où une URL à usage unique (`onDemand`) a été redemandée.
    @ObservationIgnored private var renewedAt: Double?
    /// Lancement de la source en cours (journal : délai avant la première image).
    @ObservationIgnored private var launchedAt = Date.distantPast
    /// Délai de démarrage de la source en cours (règle des 45 s).
    @ObservationIgnored private var startWatch: Task<Void, Never>?
    /// Appli en arrière-plan (veille, bouton TV) : position à reprendre au retour.
    @ObservationIgnored private var suspendedAt: Double?
    @ObservationIgnored private var playTask: Task<Void, Never>?
    @ObservationIgnored private let extractions = DeviceExtractions()
    /// Préférences de lecture du profil, lues à chaque titre.
    @ObservationIgnored private var prefs = PlaybackPrefs()
    /// Langue audio en place : une autre choisie dans le menu du système devient la préférée.
    @ObservationIgnored private var audioLanguage: String?
    @ObservationIgnored private var deviceTask: Task<Void, Never>?
    @ObservationIgnored private var backgroundExtract: Task<Void, Never>?
    @ObservationIgnored private var qualityTask: Task<Void, Never>?
    @ObservationIgnored private var episodesTask: Task<Void, Never>?
    @ObservationIgnored private var noticeTask: Task<Void, Never>?
    @ObservationIgnored private let probe = StreamProbe()
    /// Contenu des menus en place : un menu ouvert n'est reconstruit que s'il change.
    @ObservationIgnored private var menuSignature: String?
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
        // Vitesse : réglage du système, gardé d'une source et d'un épisode à l'autre (`defaultRate`).
        controller.speeds = PlayerMenuRules.speeds.map {
            AVPlaybackSpeed(rate: $0, localizedName: PlayerMenuRules.speedLabel($0, locale: L10n.locale))
        }
        menuSignature = nil
        refreshControls()
    }

    // MARK: Démarrage

    /// Cherche les sources de la cible et lance la première qui marche.
    func start() async {
        phase = .loading
        failedIds = []
        renewedAt = nil
        segments = []
        segmentsRequested = false
        metaWritten = false
        next = nil
        deviceSources = []
        backgroundExtract?.cancel()
        deviceTask?.cancel()
        qualityTask?.cancel()
        qualityTask = nil
        quality = [:]
        qualityProgress = nil
        extractingId = nil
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
        let access = try? await model.catalog.access(type: request.type, id: request.tmdbId)
        guard access == .allowed else {
            if request == target.request, !Task.isCancelled { phase = access == nil ? .unchecked : .blocked }
            return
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
        let all = await model.sources.load(lookup, vipKey: model.vip.activeKey) { index in
            await client.resolve(tmdbId: request.tmdbId, season: season, episode: episode, index: index)
                .map { (url: $0.url, quality: $0.quality) }
        }
        guard !Task.isCancelled, request == target.request else { return }
        // Le serveur n'annonce souvent que « HD » : les playlists disent la vraie
        // qualité et les codecs. L'ordre obtenu sert aussi aux bascules en cas de panne.
        let ranked = SourceSelector.playable(all, prefer: prefer)
        let ratings = await probe.variants(SourceSelector.probeCandidates(ranked, isTv: request.isTv))
            .compactMapValues { SourceSelector.rate($0, supports: CodecSupport.supports) }
        guard !Task.isCancelled, request == target.request else { return }
        sources = SourceSelector.deferringUHD(SourceSelector.byQuality(ranked, ratings: ratings, prefer: prefer),
                                              hdr: AVPlayer.eligibleForHDRPlayback, prefer: prefer)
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
        let first = SourceSelector.pick(sources, isTv: request.isTv)
        let start = resumePosition()
        // Version préférée (VOSTFR, VO) absente du serveur mais à extraire sur la
        // télé : une série d'extractions d'abord, sans attendre les lentes, sinon le serveur.
        if let first, prefer != .vf, first.language != prefer,
           SourceSelector.deviceCandidates(deviceSources, prefer: prefer).contains(where: { $0.language == prefer }),
           await playFromDevice(at: start, only: prefer, maxBatches: 1, waitSlow: false) {
            // Lancée depuis la télé.
        } else if let first {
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
        // Lecteur encore à extraire : la vidéo en cours continue tant qu'il n'a pas abouti.
        guard source.playable else {
            extractAndPlay(source)
            return
        }
        // Choisie à la main : sa version devient la préférée pour la suite.
        if source.language != .unknown { remember { $0.with(version: source.language) } }
        failedIds.remove(source.id)
        let at = reachedPosition
        playTask?.cancel()
        playTask = Task { await play(source, at: at) }
    }

    /// Position de la vidéo, ou celle demandée tant que la source n'a rien lu.
    private var reachedPosition: Double {
        let at = player.currentTime().seconds
        return at.isFinite && at > 0 ? at : pendingStart
    }

    private func play(_ source: PlaybackSource, at start: Double) async {
        current = source
        pendingStart = start
        subtitles.sourceChanged(source)
        refreshControls()
        guard let url = await streamURL(for: source), !Task.isCancelled else {
            if !Task.isCancelled { await fail(source, reason: "pas d'adresse", renew: false) }
            return
        }
        let item = AVPlayerItem(asset: AVURLAsset(url: url))
        item.externalMetadata = metadata()
        started = false
        launchedAt = .now
        observe(item, source: source, start: start)
        player.replaceCurrentItem(with: item)
        player.play()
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
        player.publisher(for: \.timeControlStatus)
            .receive(on: DispatchQueue.main)
            .sink { [weak self, weak item] status in
                guard let self, let item, self.player.currentItem === item else { return }
                switch status {
                case .playing where !self.started:
                    self.started = true
                    let delay = Date.now.timeIntervalSince(self.launchedAt)
                    self.log.info("\(source.provider.label, privacy: .public) démarrée en \(delay, format: .fixed(precision: 1)) s")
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
                    self.refreshControls()
                    Task { await self.audioSelectionChanged(item, byUser: false) }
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
                Task { await self.audioSelectionChanged(item, byUser: true) }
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

    /// Veille ou bouton TV : la position est gardée, et rien ne change de
    /// source pendant l'absence (tvOS coupe les connexions de l'appli).
    func enterBackground() {
        guard suspendedAt == nil else { return }
        saveProgress()
        suspendedAt = reachedPosition
        startWatch?.cancel()
        player.pause()
    }

    /// Retour : le relais local et les connexions n'ont pas survécu à la
    /// suspension. La même source repart de la même position, relais relancé.
    func enterForeground() {
        guard let at = suspendedAt else { return }
        suspendedAt = nil
        guard phase == .playing || phase == .loading, let source = current, player.currentItem != nil else { return }
        log.info("retour au premier plan : \(source.provider.label, privacy: .public) reprise à \(Int(at)) s")
        LocalProxy.shared.stop()
        player.replaceCurrentItem(with: nil)
        playTask?.cancel()
        playTask = Task { await play(source, at: at) }
    }

    /// Source cassée : la suivante, une seule fois chacune, depuis la même position.
    private func fail(_ source: PlaybackSource, item: AVPlayerItem? = nil, reason: String, renew: Bool = true) async {
        // En arrière-plan, la panne vient de la suspension : la source repartira au retour.
        guard suspendedAt == nil else {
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
        failedIds.insert(source.id)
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
            refreshControls()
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
                self.refreshControls()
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
            refreshControls()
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
        guard phase == .playing, duration > 0, ended || !finished else { return }
        finished = ended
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
        guard let next else { return }
        playEpisode(season: next.season, episode: next.episode)
    }

    /// Lance un autre épisode de la série (suite, ou choix du menu Épisodes).
    func playEpisode(season: Int, episode: Int) {
        guard target.request.isTv, season != target.request.season || episode != target.request.episode else { return }
        saveProgress()
        var request = target.request
        request.season = season
        request.episode = episode
        target.request = request
        target.episodeTitle = seasonEpisodes[season]?.first { $0.number == episode }?.title
        player.replaceCurrentItem(with: nil)
        // Plus rien à enregistrer tant que le nouvel épisode n'est pas lancé.
        phase = .loading
        finished = false
        playTask?.cancel()
        playTask = Task {
            if target.episodeTitle == nil {
                let episodes = (try? await model.catalog.episodes(tvId: request.tmdbId, season: season)) ?? []
                if target.request == request { target.episodeTitle = episodes.first { $0.number == episode }?.title }
            }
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
        startWatch?.cancel()
        deviceTask?.cancel()
        backgroundExtract?.cancel()
        qualityTask?.cancel()
        episodesTask?.cancel()
        noticeTask?.cancel()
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

    /// Menus de la barre de lecture : Épisodes, Sous-titres, Source.
    private func refreshControls() {
        guard let vc = viewController else { return }
        var menus: [UIMenuElement] = []
        if let episodes = episodesMenu() { menus.append(episodes) }
        if let subtitleMenu = subtitles.menu() { menus.append(subtitleMenu) }
        if let source = sourceMenu() { menus.append(source) }
        // Même contenu : un menu ouvert n'est pas refait sous le focus.
        let signature = Self.signature(menus)
        if signature != menuSignature {
            menuSignature = signature
            vc.transportBarCustomMenuItems = menus
        }
        refreshContextualActions()
    }

    /// Menu Source : « Vérifier la qualité », sources du serveur, puis
    /// lecteurs à extraire sur la télé (ceux qui ne répondent pas restent,
    /// marqués ; les choisir refait un essai).
    private func sourceMenu() -> UIMenu? {
        let server = sources.filter { !$0.extracted }
        let device = deviceRows()
        guard server.count + device.count > 0 else { return nil }
        let best = QualityCheck.best(quality)
        let bestBadge = String(localized: "Meilleure qualité", bundle: L10n.bundle)
        let check = PlayerMenuRules.checkRow(progress: qualityProgress, results: quality)
        var children: [UIMenuElement] = [
            UIAction(title: check.title, subtitle: check.subtitle, image: UIImage(systemName: "sparkle.magnifyingglass")) { [weak self] _ in
                self?.checkQuality()
            },
        ]
        func row(_ s: PlaybackSource, device: Bool) -> UIAction {
            let extraction: ExtractionState? = extractingId == s.id ? .running : device ? extractions.state(s) : nil
            // Pendant une extraction, la mesure d'avant ne vaut plus.
            let result = extraction == .running && !s.playable ? nil : quality[s.id]
            let note = PlayerMenuRules.note(result: result, extraction: extraction, playable: s.playable)
            let isBest = best.contains(s.id)
            let subtitle = [device ? s.provider.label : nil, isBest ? bestBadge : nil].compactMap { $0 }.joined(separator: ", ")
            return UIAction(title: PlayerMenuRules.title(s, device: device, result: result, note: note),
                            subtitle: subtitle.isEmpty ? nil : subtitle,
                            image: isBest ? UIImage(systemName: "star.fill") : nil,
                            state: s.id == current?.id ? .on : .off) { [weak self] _ in
                self?.select(s)
            }
        }
        if !server.isEmpty {
            children.append(UIMenu(title: String(localized: "Serveur Movix", bundle: L10n.bundle), options: .displayInline,
                                   children: server.map { row($0, device: false) }))
        }
        if !device.isEmpty {
            children.append(UIMenu(title: String(localized: "Extraction sur la télé", bundle: L10n.bundle), options: .displayInline,
                                   children: device.map { row($0, device: true) }))
        }
        return UIMenu(title: String(localized: "Source", bundle: L10n.bundle), image: UIImage(systemName: "server.rack"), children: children)
    }

    /// Menu Épisodes : la saison en cours, puis les autres en sous-menus.
    private func episodesMenu() -> UIMenu? {
        let r = target.request
        guard r.isTv, !r.isAnimeMode, let season = r.season, let current = seasonEpisodes[season], !current.isEmpty else { return nil }
        let watched = Library.watchedEpisodes(model.store.values, r.tmdbId)
        let seen = String(localized: "Vu", bundle: L10n.bundle)
        func actions(_ s: Int) -> [UIMenuElement] {
            (seasonEpisodes[s] ?? []).map { e in
                UIAction(title: PlayerMenuRules.episodeTitle(e),
                         subtitle: watched.contains("S\(s)E\(e.number)") ? seen : nil,
                         state: s == season && e.number == r.episode ? .on : .off) { [weak self] _ in
                    self?.playEpisode(season: s, episode: e.number)
                }
            }
        }
        var children: [UIMenuElement] = [
            UIMenu(title: String(localized: "Saison \(season)", bundle: L10n.bundle), options: .displayInline, children: actions(season)),
        ]
        let others = target.seasons.filter { $0 != season && seasonEpisodes[$0]?.isEmpty == false }
        if !others.isEmpty {
            children.append(UIMenu(options: .displayInline, children: others.map {
                UIMenu(title: String(localized: "Saison \($0)", bundle: L10n.bundle), children: actions($0))
            }))
        }
        return UIMenu(title: String(localized: "Épisodes", bundle: L10n.bundle), image: UIImage(systemName: "list.bullet.rectangle"), children: children)
    }

    /// Texte de menus déjà construits : titres, sous-titres, coches, images.
    private static func signature(_ elements: [UIMenuElement]) -> String {
        elements.map { element in
            if let menu = element as? UIMenu { return "[\(menu.title)|\(signature(menu.children))]" }
            let action = element as? UIAction
            return "\(element.title)|\(element.subtitle ?? "")|\(action?.state.rawValue ?? -1)|\(element.image == nil ? 0 : 1)"
        }.joined(separator: ";")
    }

    /// Lignes « Extraction sur la télé » du menu Source.
    func deviceRows() -> [PlaybackSource] {
        PlayerMenuRules.deviceRows(device: deviceSources, sources: sources)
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

    // MARK: Lecteurs à extraire, à la demande

    /// Lecteur choisi dans le menu Source sans flux : extrait (un nouvel essai
    /// s'il avait échoué), puis lancé à la même position. Échec : la ligne
    /// reste, marquée, et un message le dit.
    private func extractAndPlay(_ source: PlaybackSource) {
        guard extractingId == nil, source.embedUrl != nil else { return }
        extractingId = source.id
        failedIds.remove(source.id)
        let entry = extractions.retry(source)
        let request = target.request
        refreshControls()
        Task { [weak self] in
            let e = await entry.value()
            guard let self, request == self.target.request else { return }
            self.extractingId = nil
            guard let e, e.ok else {
                self.failedIds.insert(source.id)
                self.show(String(localized: "Ce lecteur n'a pas pu être extrait. Choisis-en un autre.", bundle: L10n.bundle))
                self.refreshControls()
                return
            }
            let playable = DeviceExtractions.playable(source, e)
            if !self.sources.contains(where: { $0.id == playable.id }) { self.sources.append(playable) }
            self.select(playable)
        }
    }

    private func show(_ text: String) {
        notice = text
        noticeTask?.cancel()
        noticeTask = Task { [weak self] in
            try? await Task.sleep(for: .seconds(4))
            guard !Task.isCancelled else { return }
            self?.notice = nil
        }
    }

    // MARK: Vérifier la qualité

    /// Sondes à la fois, et attente d'une extraction avant de la compter « ne répond pas ».
    private static let qualityProbes = 3
    private static let qualityExtractWait: Duration = .seconds(15)

    /// Mesure la qualité d'image réelle de toutes les sources du menu :
    /// celles du serveur, celles extraites sur la télé et celles à extraire
    /// (extraites d'abord). Rien n'est lancé ni coupé : playlist maîtresse ou
    /// en-tête MP4 seulement. Chaque résultat s'affiche dès qu'il arrive ;
    /// tous restent jusqu'au changement d'épisode. Sans effet si une
    /// vérification tourne déjà. Repris de `checkQuality` d'Android TV.
    func checkQuality() {
        guard qualityTask == nil else { return }
        let targets = PlayerMenuRules.qualityTargets(sources: sources, deviceRows: deviceRows())
        quality = [:]
        for s in targets { quality[s.id] = .checking }
        qualityProgress = QualityProgress(done: 0, total: targets.count)
        refreshControls()
        guard !targets.isEmpty else { return }
        let request = target.request
        qualityTask = Task { [weak self] in
            guard let self else { return }
            await withTaskGroup(of: (String, QualityResult).self) { group in
                var pending = targets[...]
                func launchNext() {
                    guard let s = pending.popFirst() else { return }
                    group.addTask { await (s.id, self.measure(s)) }
                }
                for _ in 0..<Self.qualityProbes { launchNext() }
                while let (id, result) = await group.next() {
                    guard !Task.isCancelled, request == self.target.request else {
                        group.cancelAll()
                        return
                    }
                    self.quality[id] = result
                    self.qualityProgress?.done += 1
                    self.refreshControls()
                    launchNext()
                }
            }
            guard !Task.isCancelled, request == self.target.request else { return }
            self.qualityTask = nil
            self.log.info("vérification de la qualité finie : \(self.quality.count) source(s)")
        }
    }

    /// Qualité d'une source : extraite d'abord si besoin, puis sondée.
    private func measure(_ s: PlaybackSource) async -> QualityResult {
        // À la demande (VoltaFlux) : rien à sonder sans brûler son URL à usage unique.
        if s.onDemand { return .unknown }
        let request = target.request
        var stream = s
        if !s.playable {
            let entry = extractions.entry(s)
            refreshControls()
            let e = await Self.value(of: entry, within: Self.qualityExtractWait)
            guard request == target.request else { return .unavailable }
            refreshControls()
            guard let e, e.ok else { return .unavailable }
            // Extraite : lançable tout de suite, à sa place dans le menu.
            stream = DeviceExtractions.playable(s, e)
            if !sources.contains(where: { $0.id == stream.id }) { sources.append(stream) }
        }
        switch await probe.probe(stream) {
        case .unreachable:
            return .unavailable
        case .unknown:
            return .unknown
        case .found(let variants):
            return SourceSelector.rate(variants, supports: CodecSupport.supports).map { .measured($0) } ?? .unknown
        }
    }

    /// Résultat d'une extraction attendue au plus `limit` (elle continue au-delà).
    private static func value(of entry: ExtractionRace.Entry<Extraction>, within limit: Duration) async -> Extraction? {
        let clock = ContinuousClock()
        let deadline = clock.now + limit
        while !entry.isFinished, clock.now < deadline, !Task.isCancelled {
            try? await Task.sleep(for: .milliseconds(100))
        }
        return entry.done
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
