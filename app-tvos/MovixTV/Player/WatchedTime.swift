import AVFoundation
import Combine

/// Temps regardé dans un lecteur : seulement quand l'image avance, ni pause ni chargement.
final class WatchedTime {
    private let player: AVPlayer
    private let tracker: WrappedTracker<WrappedView>
    private var observer: AnyCancellable?
    private var sending: Task<Void, Never>?

    init(player: AVPlayer, store: LocalStore, accounts: AccountManager) {
        self.player = player
        tracker = WrappedTracker(
            now: { ProcessInfo.processInfo.systemUptime },
            collects: { Library.collectsData(store.values) },
            send: { view, seconds in
                guard let account = accounts.account else { return true }
                return await BackgroundTask.hold("movix-watched") { await accounts.api.track(account, view, seconds: seconds) }
            })
        observer = player.publisher(for: \.timeControlStatus)
            .receive(on: DispatchQueue.main)
            .sink { [weak self] _ in self?.update() }
        sending = Task { [tracker] in await tracker.run() }
    }

    private func update() {
        tracker.setActive(player.timeControlStatus == .playing)
    }

    /// `nil` : titre pas encore connu, rien ne compte.
    func watch(_ view: WrappedView?) { tracker.setTarget(view) }

    func setVisible(_ visible: Bool) { tracker.setVisible(visible) }

    /// Lecteur fermé : le reste part tout de suite.
    func stop() {
        tracker.setTarget(nil)
        sending?.cancel()
        observer = nil
    }
}
