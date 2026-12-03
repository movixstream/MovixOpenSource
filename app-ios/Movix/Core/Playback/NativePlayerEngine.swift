import AVFAudio
import AVFoundation
import Foundation

/// Moteur de lecture natif basé sur `AVPlayer` + `MediaProxyServer` local.
@MainActor
final class NativePlayerEngine: ObservableObject {
  enum State: Equatable {
    case idle
    case loading
    case ready
    case failed(String)
  }

  @Published private(set) var state: State = .idle
  @Published private(set) var isPlaying = false
  @Published private(set) var currentTime: TimeInterval = 0
  @Published private(set) var duration: TimeInterval = 0
  @Published private(set) var playbackRate: Float = 1.0

  let player = AVPlayer()

  private let proxyServer: MediaProxyServer
  private var activeLease: MediaProxyAccessLease?
  private var timeObserver: Any?
  private var statusObservation: NSKeyValueObservation?
  private var rateObservation: NSKeyValueObservation?
  private var endObserver: NSObjectProtocol?
  private var pendingSeekTime: TimeInterval?

  var onPlaybackEnded: (() -> Void)?

  init(proxyServer: MediaProxyServer = .shared) {
    self.proxyServer = proxyServer
    player.allowsExternalPlayback = true
    player.usesExternalPlaybackWhileExternalScreenIsActive = true
  }

  func load(source: PlaybackSource, resumeAt position: TimeInterval) async {
    cleanupObservers()
    activeLease?.release()
    activeLease = nil
    player.replaceCurrentItem(with: nil)

    guard let rawURL = source.streamUrl,
          let remoteURL = URL(string: rawURL) else {
      state = .failed("URL de flux invalide.")
      return
    }

    state = .loading
    currentTime = position
    duration = 0
    pendingSeekTime = position > 3 ? position : nil

    do {
      try activateAudioSession()
      let mergedHeaders = MediaHeaders.apply(url: rawURL, input: source.headers)
      let playbackURL: URL
      if remoteURL.scheme?.lowercased() == "https" {
        let target = MediaProxyTarget(
          upstreamURL: remoteURL,
          method: "GET",
          headers: MediaProxyPolicy.sanitizeRequestHeaders(mergedHeaders)
        )
        let localURL = try await proxyServer.open(target: target)
        activeLease = await proxyServer.retainForNativePlayback(localURL)
        playbackURL = localURL
      } else {
        playbackURL = remoteURL
      }

      let asset = AVURLAsset(url: playbackURL)
      let item = AVPlayerItem(asset: asset)
      item.preferredForwardBufferDuration = 12
      installObservers(for: item)
      player.replaceCurrentItem(with: item)
      player.playImmediately(atRate: playbackRate)
    } catch {
      state = .failed(error.localizedDescription)
    }
  }

  func togglePlayPause() {
    if isPlaying {
      player.pause()
    } else {
      player.playImmediately(atRate: playbackRate)
    }
  }

  func seek(by delta: TimeInterval) {
    seek(to: max(0, currentTime + delta))
  }

  func seek(to target: TimeInterval) {
    let clamped = duration > 0 ? min(max(target, 0), duration) : max(target, 0)
    let cm = CMTime(seconds: clamped, preferredTimescale: 600)
    player.seek(to: cm, toleranceBefore: .zero, toleranceAfter: .zero)
    currentTime = clamped
  }

  func setRate(_ rate: Float) {
    playbackRate = rate
    if isPlaying {
      player.rate = rate
    }
  }

  func stop() {
    player.pause()
    cleanupObservers()
    player.replaceCurrentItem(with: nil)
    activeLease?.release()
    activeLease = nil
    try? AVAudioSession.sharedInstance().setActive(false, options: .notifyOthersOnDeactivation)
    state = .idle
  }

  private func activateAudioSession() throws {
    let session = AVAudioSession.sharedInstance()
    try session.setCategory(.playback, mode: .moviePlayback)
    try session.setActive(true)
  }

  private func installObservers(for item: AVPlayerItem) {
    statusObservation = item.observe(\.status, options: [.new]) { [weak self] item, _ in
      Task { @MainActor [weak self] in
        guard let self else { return }
        switch item.status {
        case .readyToPlay:
          let itemDuration = item.duration.seconds
          if itemDuration.isFinite, itemDuration > 0 {
            self.duration = itemDuration
          }
          if let seekTarget = self.pendingSeekTime {
            self.pendingSeekTime = nil
            self.seek(to: seekTarget)
          }
          self.state = .ready
        case .failed:
          let message = item.error?.localizedDescription ?? "Impossible de lire cette source."
          self.state = .failed(message)
        default:
          break
        }
      }
    }

    rateObservation = player.observe(\.timeControlStatus, options: [.new]) { [weak self] player, _ in
      Task { @MainActor [weak self] in
        self?.isPlaying = player.timeControlStatus == .playing
      }
    }

    let interval = CMTime(seconds: 0.5, preferredTimescale: 600)
    timeObserver = player.addPeriodicTimeObserver(forInterval: interval, queue: .main) { [weak self] time in
      Task { @MainActor [weak self] in
        guard let self else { return }
        let sec = time.seconds
        if sec.isFinite, sec >= 0 {
          self.currentTime = sec
        }
        if let itemDur = self.player.currentItem?.duration.seconds, itemDur.isFinite, itemDur > 0 {
          self.duration = itemDur
        }
      }
    }

    endObserver = NotificationCenter.default.addObserver(
      forName: .AVPlayerItemDidPlayToEndTime,
      object: item,
      queue: .main
    ) { [weak self] _ in
      Task { @MainActor [weak self] in
        self?.onPlaybackEnded?()
      }
    }
  }

  private func cleanupObservers() {
    if let timeObserver {
      player.removeTimeObserver(timeObserver)
      self.timeObserver = nil
    }
    statusObservation?.invalidate()
    statusObservation = nil
    rateObservation?.invalidate()
    rateObservation = nil
    if let endObserver {
      NotificationCenter.default.removeObserver(endObserver)
      self.endObserver = nil
    }
  }
}
