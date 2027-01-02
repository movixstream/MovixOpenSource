import AVKit
import SwiftUI

/// Bande-annonce plein écran, dans l'appli : flux YouTube direct
/// (`YouTubeClient`) lu par le lecteur du système (pause, ±10 s, sous-titres
/// de la vidéo). Menu, ou la fin de la vidéo, ramène à la fiche.
struct TrailerScreen: View {
    let clip: VideoClip
    /// Titre du film ou de la série, affiché dans le lecteur.
    let title: String
    let onClose: () -> Void

    @State private var player: AVPlayer?
    @State private var failed = false
    private static let patience: Duration = .seconds(20)

    var body: some View {
        ZStack {
            Color.black.ignoresSafeArea()
            if let player, !failed {
                TrailerPlayer(player: player)
                    .ignoresSafeArea()
            } else {
                TrailerMessage(failed: failed, onClose: onClose)
            }
        }
        .task { await load() }
        .onDisappear {
            player?.pause()
            player?.replaceCurrentItem(with: nil)
        }
    }

    private func load() async {
        guard let streams = await YouTubeClient.shared.streams(videoId: clip.key) else {
            if !Task.isCancelled { failed = true }
            return
        }
        guard !Task.isCancelled else { return }
        let item = streams.playerItem()
        item.externalMetadata = Self.metadata(title: title, subtitle: clip.name)
        let made = AVPlayer(playerItem: item)
        player = made
        made.play()
        await watch(item)
    }

    /// Ferme à la fin, montre l'erreur si le flux ne se lit pas.
    private func watch(_ item: AVPlayerItem) async {
        let ended = EndFlag()
        let token = NotificationCenter.default.addObserver(forName: AVPlayerItem.didPlayToEndTimeNotification, object: item, queue: .main) { _ in
            MainActor.assumeIsolated { ended.value = true }
        }
        defer { NotificationCenter.default.removeObserver(token) }
        let limit = ContinuousClock.now + Self.patience
        var started = false
        while !Task.isCancelled {
            if item.status == .failed { failed = true; return }
            started = started || item.currentTime().seconds > 0
            // Ni image ni erreur : le dire, comme sur LG.
            if !started, ContinuousClock.now > limit {
                player?.pause()
                failed = true
                return
            }
            if ended.value { onClose(); return }
            try? await Task.sleep(for: .milliseconds(300))
        }
    }

    private final class EndFlag {
        var value = false
    }

    private static func metadata(title: String, subtitle: String) -> [AVMetadataItem] {
        func item(_ id: AVMetadataIdentifier, _ value: String) -> AVMetadataItem {
            let m = AVMutableMetadataItem()
            m.identifier = id
            m.value = value as NSString
            m.extendedLanguageTag = "und"
            return m.copy() as! AVMetadataItem
        }
        var items = [item(.commonIdentifierTitle, title)]
        if !subtitle.isEmpty { items.append(item(.iTunesMetadataTrackSubTitle, subtitle)) }
        return items
    }
}

/// Le lecteur du système.
private struct TrailerPlayer: UIViewControllerRepresentable {
    let player: AVPlayer

    func makeUIViewController(context: Context) -> AVPlayerViewController {
        let vc = AVPlayerViewController()
        vc.player = player
        return vc
    }

    func updateUIViewController(_ vc: AVPlayerViewController, context: Context) {}
}

/// Chargement, ou vidéo illisible.
private struct TrailerMessage: View {
    let failed: Bool
    let onClose: () -> Void

    var body: some View {
        VStack(spacing: 12) {
            if failed {
                Text("Cette vidéo ne peut pas être lue ici.")
                    .font(Theme.body(27))
                    .foregroundStyle(Theme.textSoft)
                Text("Menu pour revenir à la fiche")
                    .font(Theme.body(24))
                    .foregroundStyle(Theme.textMuted)
            } else {
                ProgressView().accessibilityLabel(Text("Chargement de la vidéo…"))
            }
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity)
        .focusable()
        .onExitCommand(perform: onClose)
    }
}
