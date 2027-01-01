import AVFoundation
import Combine
import Observation
import os

/// Chaîne ouverte, et la liste d'où elle vient (pour zapper).
struct LiveTarget: Hashable {
    var channels: [LiveChannel]
    var channel: LiveChannel
}

/// Lecture d'une chaîne : ses serveurs essayés l'un après l'autre, et le zapping.
@Observable
final class LiveController {
    enum Phase: Equatable { case loading, playing, failed }

    /// Serveur proposé dans le menu : une variante de la chaîne, ou un flux de la rencontre.
    struct Server: Identifiable, Hashable {
        var id: String
        var label: String
        /// Flux déjà connu (rencontre) ; sinon il est demandé au lancement.
        var stream: LiveStream?
    }

    let player = AVPlayer()
    let channels: [LiveChannel]
    private(set) var channel: LiveChannel
    private(set) var phase = Phase.loading
    private(set) var servers: [Server] = []
    private(set) var server: Server?
    /// Un serveur a répondu, sans image lisible.
    private(set) var unreadable = false

    @ObservationIgnored var onChange: (() -> Void)?
    @ObservationIgnored private let movix: MovixApi
    @ObservationIgnored private let vipKey: String?
    @ObservationIgnored private var task: Task<Void, Never>?
    @ObservationIgnored private var observers: Set<AnyCancellable> = []
    @ObservationIgnored private var tried: Set<String> = []
    /// Serveurs dont le son ne suit pas l'image : seulement faute de mieux.
    @ObservationIgnored private var outOfSync: [Server] = []
    /// En retard sur le direct, après une pause ou un retour en arrière.
    private(set) var isLate = false
    @ObservationIgnored private var edgeTask: Task<Void, Never>?
    /// Écart habituel de cette lecture avec la fin de la liste.
    @ObservationIgnored private var usualGap: Double?
    @ObservationIgnored private let log = Logger(subsystem: "com.movix.tvos", category: "live")

    /// Une image est à l'écran. Certains flux donnent le son sans l'image : les croire lancés laisserait un écran noir.
    @ObservationIgnored var showsImage: () -> Bool = { true }
    @ObservationIgnored var watched: WatchedTime?

    /// Sans image au bout de ce délai, le serveur laisse la place au suivant.
    private static let patience = Duration.seconds(12)
    /// Plus rien d'autre à essayer : un serveur endormi met parfois ce temps à envoyer son premier morceau.
    private static let lastPatience = Duration.seconds(25)
    /// Le son joue depuis ce temps sans image : elle ne viendra pas d'elle-même.
    private static let blindness = Duration.seconds(4)
    /// Le début de la chaîne est là depuis ce temps, et la lecture ne démarre pas.
    private static let stall = Duration.seconds(7)

    init(target: LiveTarget, movix: MovixApi, vipKey: String?) {
        channels = target.channels
        channel = target.channel
        self.movix = movix
        self.vipKey = vipKey
        player.allowsExternalPlayback = false
    }

    /// Relances du serveur en cours, comme sur Android TV et LG.
    @ObservationIgnored private var repairs = 0
    private static let maxRepairs = 2

    func start() { open(channel) }

    func open(_ next: LiveChannel) {
        channel = next
        watched?.watch(.of(next))
        tried = []
        outOfSync = []
        unreadable = false
        servers = next.variants.map { Server(id: $0.id, label: $0.label) }
        server = nil
        phase = .loading
        player.replaceCurrentItem(with: nil)
        observers = []
        onChange?()
        task?.cancel()
        task = Task { await self.playNext() }
    }

    func choose(_ server: Server) {
        tried = []
        unreadable = false
        phase = .loading
        task?.cancel()
        task = Task { await self.play(server, anySound: true) }
    }

    // MARK: Décalage du son

    /// Pas proposés, ajoutés au réglage en cours : le menu du lecteur se ferme après chaque choix.
    static let soundSteps: [Double] = [0.1, 0.5, 1, 5, 10, 30]
    private static let soundLimit = 60.0

    var soundDelay: Double { server.map { Settings.liveSoundDelay($0.id) } ?? 0 }

    /// Le flux est rouvert : le décalage se fait dans ses segments.
    func setSoundDelay(_ seconds: Double) {
        guard let server else { return }
        let value = (min(max(seconds, -Self.soundLimit), Self.soundLimit) * 10).rounded() / 10
        Settings.setLiveSoundDelay(value, server.id)
        choose(server)
    }

    /// Chaîne d'avant (-1) ou d'après (+1) dans la liste, en boucle.
    func neighbor(_ offset: Int) -> LiveChannel? {
        guard channels.count > 1, let index = channels.firstIndex(where: { $0.id == channel.id }) else { return nil }
        return channels[(index + offset + channels.count) % channels.count]
    }

    /// Chaînes montrées dans le menu : celles d'autour, dans l'ordre de la liste.
    var nearby: [LiveChannel] {
        guard let index = channels.firstIndex(where: { $0.id == channel.id }) else { return [] }
        return Array(channels[max(0, index - 5)..<min(channels.count, index + 26)])
    }

    func stop() {
        watched?.stop()
        task?.cancel()
        stopPlayback()
    }

    // MARK: Retard sur le direct

    /// Suit l'écart avec le direct, chaque seconde.
    private func followEdge(_ item: AVPlayerItem) {
        edgeTask?.cancel()
        usualGap = nil
        setLate(false)
        edgeTask = Task { [weak self, weak item] in
            var lost = 0
            while (try? await Task.sleep(for: .seconds(1))) != nil {
                guard let self, let item, self.player.currentItem === item, self.phase == .playing else { return }
                let range = item.seekableTimeRanges.last?.timeRangeValue
                let now = item.currentTime().seconds
                let kept = range.map { LiveEdge.isKept(now, from: $0.start.seconds) } ?? false
                if kept, let end = range?.end.seconds, (end - now).isFinite {
                    let gap = end - now
                    self.usualGap = min(self.usualGap ?? gap, gap)
                    self.setLate(LiveEdge.isLate(gap: gap, usual: self.usualGap ?? gap))
                }
                // Après une longue pause, la chaîne n'a plus ce passage : retour au direct, sans erreur.
                lost = !kept && self.player.timeControlStatus == .waitingToPlayAtSpecifiedRate ? lost + 1 : 0
                if lost >= LiveEdge.patience, let server = self.server { return self.choose(server) }
            }
        }
    }

    private func setLate(_ late: Bool) {
        guard late != isLate else { return }
        isLate = late
        onChange?()
    }

    func backToLive() {
        guard let item = player.currentItem, let end = item.seekableTimeRanges.last?.timeRangeValue.end else { return resume() }
        setLate(false)
        player.seek(to: end - CMTime(seconds: usualGap ?? 0, preferredTimescale: 600))
        player.play()
    }

    private func stopPlayback() {
        edgeTask?.cancel()
        setLate(false)
        observers = []
        player.pause()
        player.replaceCurrentItem(with: nil)
    }

    /// Retour d'arrière-plan : le direct reprend au présent.
    func resume() {
        guard let server, phase != .failed else { return }
        choose(server)
    }

    // MARK: Lecture

    private func playNext() async {
        // Rencontre : ses serveurs viennent avec leurs flux.
        if servers.isEmpty {
            let found = (try? await movix.liveStreams(channel.id, vipKey: vipKey)) ?? []
            guard !Task.isCancelled else { return }
            servers = found.enumerated().map { Server(id: "\($0.offset)", label: $0.element.title, stream: $0.element) }
            onChange?()
        }
        guard let next = servers.first(where: { !tried.contains($0.id) }) else {
            if let fallback = outOfSync.first {
                outOfSync.removeFirst()
                return await play(fallback, anySound: true)
            }
            // Sans ça, le son du dernier serveur continuerait sous le message.
            stopPlayback()
            phase = .failed
            return
        }
        await play(next)
    }

    /// `anySound` : même si le son ne suit pas l'image.
    private func play(_ next: Server, anySound: Bool = false) async {
        if server?.id != next.id { repairs = 0 }
        server = next
        tried.insert(next.id)
        onChange?()
        var stream = next.stream
        if stream == nil { stream = try? await movix.liveStreams(next.id, vipKey: vipKey).first }
        guard !Task.isCancelled else { return }
        guard let stream else { return await playNext() }
        let delay = Settings.liveSoundDelay(next.id)
        // Le son sans l'image, un départ bloqué ou un format refusé : le même serveur, réparé par le relais.
        for repaired in delay == 0 ? [false, true] : [true] {
            guard let url = await address(stream, repaired: repaired, soundDelay: delay), !Task.isCancelled else { break }
            // Vidé d'abord : l'image du serveur précédent ne compte pas.
            player.replaceCurrentItem(with: nil)
            let item = AVPlayerItem(url: url)
            item.externalMetadata = metadata()
            observe(item)
            player.replaceCurrentItem(with: item)
            player.play()
            switch await watch(item, repaired: repaired,
                              isOutOfSync: { repaired && !anySound && delay == 0 && LocalProxy.shared.lostSync(url) }) {
            case .picture:
                phase = .playing
                followEdge(item)
                log.info("chaîne lancée\(repaired ? ", réparée" : "", privacy: .public)")
                return
            case .outOfSync:
                log.info("le son ne suit pas l'image, serveur gardé en dernier recours")
                outOfSync.append(next)
                return await playNext()
            case .soundOnly, .stuck: unreadable = true
            case .refused:
                log.warning("serveur en échec : \(Self.reason(item), privacy: .public)")
                // Le réseau, lui, ne se répare pas ; mais le relais suit le DNS de l'appli, pas AVPlayer.
                let relayed = repaired || !stream.headers.isEmpty
                if (item.error as NSError?)?.domain == NSURLErrorDomain, relayed || EncryptedDns.shared.state != .on { return await playNext() }
                unreadable = true
            case .nothing:
                log.info("serveur muet, au suivant")
                return await playNext()
            case .replaced: return
            }
        }
        guard !Task.isCancelled else { return }
        log.info("format illisible, serveur suivant")
        await playNext()
    }

    private enum Outcome { case picture, outOfSync, soundOnly, stuck, refused, nothing, replaced }

    /// Attend l'image.
    private func watch(_ item: AVPlayerItem, repaired: Bool, isOutOfSync: () -> Bool) async -> Outcome {
        let giveUp = repaired ? Self.patience : Self.blindness
        // Réparée, la chaîne répond déjà : seul son débit la retarde.
        let isLast = repaired || !servers.contains { !tried.contains($0.id) }
        let limit = ContinuousClock.now + (isLast ? Self.lastPatience : Self.patience)
        var heard: ContinuousClock.Instant?, loaded: ContinuousClock.Instant?
        while true {
            try? await Task.sleep(for: .milliseconds(250))
            guard !Task.isCancelled, player.currentItem === item else { return .replaced }
            if isOutOfSync() { return .outOfSync }
            if item.status == .failed { return .refused }
            let now = ContinuousClock.now
            if player.timeControlStatus == .playing {
                if showsImage() { return .picture }
                if heard == nil { heard = now }
            }
            // Un segment entier est arrivé, ou l'image est reconnue.
            if loaded == nil, item.presentationSize != .zero || (item.accessLog()?.events.last?.numberOfMediaRequests ?? 0) > 1 { loaded = now }
            if let heard, now - heard > giveUp { return .soundOnly }
            // Aucune piste vidéo reconnue : inutile d'attendre davantage.
            if !repaired, let heard, now - heard > .seconds(1), !item.tracks.isEmpty,
               !item.tracks.contains(where: { $0.assetTrack?.mediaType == .video }) { return .soundOnly }
            // La chaîne envoie et rien ne part : ce n'est plus le serveur qu'on attend.
            if !repaired, heard == nil, let loaded, now - loaded > Self.stall { return .stuck }
            if now > limit { return heard != nil ? .soundOnly : loaded != nil ? .stuck : .nothing }
        }
    }

    private func address(_ stream: LiveStream, repaired: Bool, soundDelay: Double) async -> URL? {
        guard let url = URL(string: stream.url) else { return nil }
        if repaired { return try? await LocalProxy.shared.repairedURL(for: url, headers: stream.headers, soundDelay: soundDelay) }
        return stream.headers.isEmpty ? url : try? await LocalProxy.shared.url(for: url, headers: stream.headers)
    }

    private func observe(_ item: AVPlayerItem) {
        observers = []
        item.publisher(for: \.status)
            .receive(on: DispatchQueue.main)
            .sink { [weak self, weak item] status in
                // Au lancement, `watch` s'en charge.
                guard status == .failed, let item, self?.phase == .playing else { return }
                self?.failed(item, reason: Self.reason(item))
            }
            .store(in: &observers)
        // Flux coupé en pleine lecture : `status` reste à `readyToPlay`.
        NotificationCenter.default.publisher(for: AVPlayerItem.failedToPlayToEndTimeNotification, object: item)
            .receive(on: DispatchQueue.main)
            .sink { [weak self, weak item] _ in
                guard let item else { return }
                self?.failed(item, reason: "flux coupé")
            }
            .store(in: &observers)
    }

    /// Le journal d'AVPlayer dit souvent mieux que l'erreur ce qui a cassé.
    private static func reason(_ item: AVPlayerItem) -> String {
        let event = item.errorLog()?.events.last
        return [item.error.map { "\($0 as NSError)" }, event.map { "\($0.errorStatusCode) \($0.errorComment ?? "")" }].compactMap { $0 }.joined(separator: " | ")
    }

    private func failed(_ item: AVPlayerItem, reason: String) {
        guard player.currentItem === item else { return }
        log.warning("serveur en échec : \(reason, privacy: .public)")
        // Coupée après avoir marché : le même serveur est relancé deux fois avant de passer au suivant.
        if phase == .playing, repairs < Self.maxRepairs, let server {
            repairs += 1
            phase = .loading
            task?.cancel()
            task = Task { await self.play(server) }
            return
        }
        // Les serveurs déjà essayés ont droit à un nouvel essai.
        if phase == .playing { tried = Set([server?.id].compactMap { $0 }) }
        phase = .loading
        task?.cancel()
        task = Task { await self.playNext() }
    }

    private func metadata() -> [AVMetadataItem] {
        func item(_ id: AVMetadataIdentifier, _ value: String) -> AVMetadataItem {
            let m = AVMutableMetadataItem()
            m.identifier = id
            m.value = value as NSString
            m.extendedLanguageTag = "und"
            return m.copy() as! AVMetadataItem
        }
        var items = [item(.commonIdentifierTitle, channel.name)]
        if let competition = channel.event?.competition { items.append(item(.iTunesMetadataTrackSubTitle, competition)) }
        return items
    }
}
