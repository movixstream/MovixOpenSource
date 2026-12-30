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

    @ObservationIgnored var onChange: (() -> Void)?
    @ObservationIgnored private let movix: MovixApi
    @ObservationIgnored private let vipKey: String?
    @ObservationIgnored private var task: Task<Void, Never>?
    @ObservationIgnored private var observers: Set<AnyCancellable> = []
    @ObservationIgnored private var tried: Set<String> = []
    @ObservationIgnored private let log = Logger(subsystem: "com.movix.tvos", category: "live")

    /// Une image est à l'écran. Certains flux donnent le son sans l'image : les croire lancés laisserait un écran noir.
    @ObservationIgnored var showsImage: () -> Bool = { true }

    /// Sans image au bout de ce délai, le serveur laisse la place au suivant.
    private static let patience = Duration.seconds(12)

    init(target: LiveTarget, movix: MovixApi, vipKey: String?) {
        channels = target.channels
        channel = target.channel
        self.movix = movix
        self.vipKey = vipKey
        player.allowsExternalPlayback = false
    }

    func start() { open(channel) }

    func open(_ next: LiveChannel) {
        channel = next
        tried = []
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
        phase = .loading
        task?.cancel()
        task = Task { await self.play(server) }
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
        task?.cancel()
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
            phase = .failed
            return
        }
        await play(next)
    }

    private func play(_ next: Server) async {
        server = next
        tried.insert(next.id)
        onChange?()
        var stream = next.stream
        if stream == nil { stream = try? await movix.liveStreams(next.id, vipKey: vipKey).first }
        guard !Task.isCancelled else { return }
        guard let stream, let url = await address(stream) else { return await playNext() }
        guard !Task.isCancelled else { return }
        // Vidé d'abord : l'image du serveur précédent ne compte pas.
        player.replaceCurrentItem(with: nil)
        let item = AVPlayerItem(url: url)
        item.externalMetadata = metadata()
        observe(item)
        player.replaceCurrentItem(with: item)
        player.play()
        let limit = ContinuousClock.now + Self.patience
        while ContinuousClock.now < limit {
            try? await Task.sleep(for: .milliseconds(250))
            guard !Task.isCancelled, player.currentItem === item else { return }
            if player.timeControlStatus == .playing, showsImage() {
                phase = .playing
                log.info("chaîne lancée")
                return
            }
        }
        log.info("chaîne sans image, serveur suivant")
        await playNext()
    }

    private func address(_ stream: LiveStream) async -> URL? {
        guard let url = URL(string: stream.url) else { return nil }
        return stream.headers.isEmpty ? url : try? await LocalProxy.shared.url(for: url, headers: stream.headers)
    }

    private func observe(_ item: AVPlayerItem) {
        observers = []
        item.publisher(for: \.status)
            .receive(on: DispatchQueue.main)
            .sink { [weak self, weak item] status in
                guard status == .failed, let item else { return }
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
        // Coupée après avoir marché : les serveurs déjà essayés ont droit à un nouvel essai.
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
