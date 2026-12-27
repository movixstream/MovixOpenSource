import AVFoundation
import SwiftUI
import UIKit

/// Réglage « Bande-annonce dans le bandeau » (actif par défaut, comme sur Android TV).
nonisolated enum BannerTrailerSetting {
    static let key = "movix_tv_banner_video"

    static func enabled(_ defaults: UserDefaults = .standard) -> Bool {
        defaults.object(forKey: key) as? Bool ?? true
    }

    static func set(_ on: Bool, _ defaults: UserDefaults = .standard) {
        defaults.set(on, forKey: key)
    }
}

/// Réglage « Bande-annonce dans le bandeau » (section Rangées de l'accueil).
struct BannerTrailerToggle: View {
    @State private var on = BannerTrailerSetting.enabled()

    var body: some View {
        VStack(alignment: .leading, spacing: 16) {
            Text("Bande-annonce dans le bandeau")
                .font(Theme.body(30, weight: .semibold))
            Text("Lecture muette derrière le titre mis en avant.")
                .font(Theme.body(24))
                .foregroundStyle(Theme.textMuted)
            HStack(spacing: 16) {
                choice("Oui", true)
                choice("Non", false)
            }
        }
    }

    private func choice(_ label: LocalizedStringKey, _ value: Bool) -> some View {
        Button {
            on = value
            BannerTrailerSetting.set(value)
        } label: { Text(label) }
            .buttonStyle(PillButtonStyle(selected: on == value))
    }
}

/// Bande-annonce muette du bandeau, à poser entre l'image de fond et ses
/// dégradés. `videoKey` : vidéo YouTube du titre mis en avant, ou `nil`.
///
/// La vidéo part quand le même titre reste en avant `delay`, apparaît en fondu
/// à la première image, joue 30 s au plus puis rend la place à l'image. Tout
/// échec est silencieux : l'image reste. Jamais de son, ni de vidéo avec
/// « Réduire les animations ».
struct BannerTrailerVideo: View {
    let videoKey: String?
    var delay: Duration = BannerPlayback.startDelay

    @State private var playback = BannerPlayback()
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    var body: some View {
        let videoKey = reduceMotion ? nil : videoKey
        PlayerLayerView(player: playback.player)
            .opacity(playback.shownKey != nil && playback.shownKey == videoKey ? 1 : 0)
            .animation(.easeInOut(duration: BannerPlayback.fade.seconds), value: playback.shownKey)
            .task(id: videoKey) { await playback.play(videoKey, after: delay) }
            .onDisappear { playback.stop() }
            .allowsHitTesting(false)
            .accessibilityHidden(true)
    }
}

/// Lecteur unique du bandeau, gardé d'un titre à l'autre.
@Observable
final class BannerPlayback {
    static let startDelay: Duration = .seconds(2)
    static let fade: Duration = .milliseconds(600)
    static let firstFrameTimeout: Duration = .seconds(15)
    static let maxPlay: Duration = .seconds(30)
    /// Au-delà de cette durée, la vidéo démarre à `skipIntroTo` (logos des studios).
    static let skipIntroAbove: Double = 40
    static let skipIntroTo: Double = 10

    @ObservationIgnored let player: AVPlayer
    /// Vidéo visible (image effacée) ; `nil` : l'image seule.
    private(set) var shownKey: String?

    @ObservationIgnored private var generation = 0
    @ObservationIgnored private var itemGeneration = 0

    init() {
        player = AVPlayer()
        player.isMuted = true
        player.allowsExternalPlayback = false
        player.preventsDisplaySleepDuringVideoPlayback = false
        player.actionAtItemEnd = .pause
    }

    func play(_ key: String?, after delay: Duration) async {
        generation += 1
        let mine = generation
        fadeOut()
        // Fin, échec ou annulation (autre titre, écran quitté) : retour à l'image.
        defer { if generation == mine { fadeOut() } }
        guard let key else { return }
        guard (try? await Task.sleep(for: delay)) != nil else { return }
        guard let streams = await YouTubeClient.shared.streams(videoId: key), !Task.isCancelled else { return }

        let item = streams.playerItem()
        item.preferredMaximumResolution = CGSize(width: 1280, height: 720)
        item.preferredForwardBufferDuration = 6
        player.replaceCurrentItem(with: item)
        itemGeneration = mine
        let clock = ContinuousClock()
        let deadline = clock.now + Self.firstFrameTimeout

        // Prêt, durée connue : saut de l'intro, puis lecture.
        while item.status == .unknown, clock.now < deadline {
            guard (try? await Task.sleep(for: .milliseconds(150))) != nil else { return }
        }
        guard item.status == .readyToPlay else { return }
        await muteRenditions(item)
        let duration = item.duration.seconds
        if duration.isFinite, duration > Self.skipIntroAbove {
            await player.seek(to: CMTime(seconds: Self.skipIntroTo, preferredTimescale: 600))
        }
        guard !Task.isCancelled else { return }
        let start = player.currentTime().seconds
        player.play()

        // Première image : le temps avance.
        while player.currentTime().seconds <= start + 0.05, clock.now < deadline {
            guard item.status != .failed, (try? await Task.sleep(for: .milliseconds(100))) != nil else { return }
        }
        guard player.currentTime().seconds > start + 0.05 else { return }
        shownKey = key

        let end = clock.now + Self.maxPlay
        while clock.now < end, item.status != .failed, player.timeControlStatus != .paused {
            guard (try? await Task.sleep(for: .milliseconds(250))) != nil else { return }
        }
    }

    /// Arrêt immédiat (écran quitté).
    func stop() {
        generation += 1
        shownKey = nil
        itemGeneration = 0
        player.pause()
        player.replaceCurrentItem(with: nil)
    }

    /// Retour à l'image en fondu, puis arrêt du lecteur, sauf si une autre
    /// vidéo a pris la place entre-temps.
    private func fadeOut() {
        let wasShown = shownKey != nil
        shownKey = nil
        guard player.currentItem != nil else { return }
        let loaded = itemGeneration
        Task { [weak self] in
            if wasShown { try? await Task.sleep(for: Self.fade) }
            guard let self, self.itemGeneration == loaded else { return }
            self.player.pause()
            self.player.replaceCurrentItem(with: nil)
            self.itemGeneration = 0
        }
    }

    /// Sans piste audio quand le flux le permet : moins de données.
    private func muteRenditions(_ item: AVPlayerItem) async {
        guard let group = try? await item.asset.loadMediaSelectionGroup(for: .audible), group.allowsEmptySelection else { return }
        item.select(nil, in: group)
    }
}

private extension Duration {
    var seconds: Double { Double(components.seconds) + Double(components.attoseconds) / 1e18 }
}

/// Calque vidéo plein cadre, rempli (bords rognés).
struct PlayerLayerView: UIViewRepresentable {
    let player: AVPlayer

    final class LayerView: UIView {
        override class var layerClass: AnyClass { AVPlayerLayer.self }
        var playerLayer: AVPlayerLayer { layer as! AVPlayerLayer }
    }

    func makeUIView(context: Context) -> LayerView {
        let view = LayerView()
        view.backgroundColor = .clear
        view.playerLayer.videoGravity = .resizeAspectFill
        view.playerLayer.player = player
        return view
    }

    func updateUIView(_ view: LayerView, context: Context) {
        if view.playerLayer.player !== player { view.playerLayer.player = player }
    }
}
