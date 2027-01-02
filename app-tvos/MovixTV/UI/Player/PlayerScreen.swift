import AVKit
import SwiftUI

/// Lecteur plein écran : l'interface du lecteur du système (barre de lecture,
/// ±10 s, audio et sous-titres, « À l'écran »), avec le menu Source, « Passer
/// l'intro » et « Épisode suivant ». Menu ferme et enregistre la position.
struct PlayerScreen: View {
    let target: PlayTarget
    let onClose: () -> Void

    @Environment(AppModel.self) private var model
    @Environment(\.scenePhase) private var scenePhase
    @State private var controller: PlayerController?

    var body: some View {
        ZStack {
            Color.black.ignoresSafeArea()
            if let controller {
                SystemPlayer(controller: controller)
                    .ignoresSafeArea()
                overlay(controller)
                if controller.phase == .playing { PartyOverlay(controller: controller) }
                if controller.phase == .playing, let notice = controller.notice {
                    PlayerNotice(text: notice)
                }
            }
        }
        .animation(.easeInOut(duration: 0.25), value: controller?.notice)
        // `scenePhase` arrive trop tard pour distinguer la pause de l'utilisateur de celle de tvOS.
        .onReceive(NotificationCenter.default.publisher(for: UIApplication.willResignActiveNotification)) { _ in
            controller?.resignActive()
        }
        // Veille de l'Apple TV ou bouton TV : reprise au retour, sans changer de source.
        .onChange(of: scenePhase) { _, phase in
            switch phase {
            case .background: controller?.enterBackground()
            case .active: controller?.enterForeground()
            default: break
            }
        }
        .task {
            let made = PlayerController(target: target, model: model, onFinish: close)
            controller = made
            if let party = model.party {
                party.attach(made)
                party.start()
            }
            await made.start()
        }
        .onDisappear {
            controller?.stop()
            model.leaveParty()
        }
    }

    private func close() {
        controller?.stop()
        onClose()
    }

    @ViewBuilder
    private func overlay(_ controller: PlayerController) -> some View {
        switch controller.phase {
        case .playing where !controller.started:
            // Prête, mais encore sans image : l'attente plutôt qu'un écran noir.
            PlayerWaiting(target: controller.target, source: controller.current, extracting: false, onClose: close)
        case .playing:
            EmptyView()
        case .loading:
            PlayerWaiting(target: controller.target, source: controller.current, extracting: controller.extracting, onClose: close)
        case .noSource(let withEmbeds):
            PlayerMessage(
                title: "Aucune source lisible sur Apple TV",
                message: withEmbeds
                    ? "Aucun des lecteurs trouvés pour ce titre n'a pu être extrait sur la télé. Réessaie plus tard, ou regarde-le sur le site."
                    : "Aucune source n'est disponible pour ce titre pour l'instant. Réessaie plus tard, ou regarde-le sur le site.",
                siteURL: siteURL(controller.target.request),
                onClose: close
            )
        case .blocked:
            PlayerMessage(
                title: "Pas pour ce profil",
                message: "Ce titre est au-delà de la restriction d'âge du profil qui regarde.",
                siteURL: nil,
                onClose: close
            )
        case .unchecked:
            PlayerMessage(
                title: "Catalogue injoignable",
                message: "Vérifie la connexion de l'Apple TV, puis réessaie.",
                siteURL: nil,
                onClose: close
            )
        case .failed:
            PlayerMessage(
                title: "Lecture impossible",
                message: "Toutes les sources ont échoué sur l'Apple TV. Réessaie plus tard, ou regarde ce titre sur le site.",
                siteURL: siteURL(controller.target.request),
                onClose: close
            )
        }
    }

    /// Page de lecture du site, sur son domaine actuel.
    private func siteURL(_ r: PlayRequest) -> String? {
        guard let host = model.accounts.siteHost else { return nil }
        if r.isTv { return "https://\(host)/watch/tv/\(r.tmdbId)/s/\(r.season ?? 1)/e/\(r.episode ?? 1)" }
        return "https://\(host)/watch/movie/\(r.tmdbId)"
    }
}

/// Le lecteur du système, relié au contrôleur.
private struct SystemPlayer: UIViewControllerRepresentable {
    let controller: PlayerController

    func makeUIViewController(context: Context) -> AVPlayerViewController {
        let vc = AVPlayerViewController()
        vc.player = controller.player
        vc.appliesPreferredDisplayCriteriaAutomatically = true
        // Sous-titres externes : sous les commandes du lecteur, au-dessus de l'image.
        let overlay = UIHostingController(rootView: SubtitleOverlay(controller: controller.subtitles))
        overlay.view.backgroundColor = .clear
        overlay.view.frame = vc.contentOverlayView?.bounds ?? .zero
        overlay.view.autoresizingMask = [.flexibleWidth, .flexibleHeight]
        vc.addChild(overlay)
        vc.contentOverlayView?.addSubview(overlay.view)
        overlay.didMove(toParent: vc)
        controller.attach(vc)
        return vc
    }

    func updateUIViewController(_ vc: AVPlayerViewController, context: Context) {}
}

/// Message bref en haut de la vidéo (lecteur qui n'a pas pu être extrait).
private struct PlayerNotice: View {
    let text: String

    var body: some View {
        Text(verbatim: text)
            .font(Theme.body(26))
            .foregroundStyle(Theme.text)
            .padding(.horizontal, 32)
            .padding(.vertical, 18)
            .background(.black.opacity(0.75), in: Capsule())
            .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .top)
            .padding(.top, 60)
            .allowsHitTesting(false)
            .transition(.opacity)
    }
}

/// Attente des sources : image du titre, nom, source essayée.
private struct PlayerWaiting: View {
    let target: PlayTarget
    let source: PlaybackSource?
    let extracting: Bool
    let onClose: () -> Void

    var body: some View {
        ZStack(alignment: .bottomLeading) {
            Color.black
            if let path = target.backdropPath {
                RemoteImage(url: TmdbImage.backdrop(path), maxPixel: 1920, placeholder: .clear)
                    .opacity(0.35)
            }
            VStack(alignment: .leading, spacing: 20) {
                ProgressView()
                Text(verbatim: target.title)
                    .font(Theme.display(64))
                    .foregroundStyle(Theme.text)
                if extracting {
                    Text("Extraction des lecteurs sur la télé…")
                        .font(Theme.body(28))
                        .foregroundStyle(Theme.textMuted)
                } else if let source {
                    Text("Lancement de \(PlayerController.label(of: source))…")
                        .font(Theme.body(28))
                        .foregroundStyle(Theme.textMuted)
                } else {
                    Text("Recherche des sources…")
                        .font(Theme.body(28))
                        .foregroundStyle(Theme.textMuted)
                }
            }
            .padding(120)
        }
        .ignoresSafeArea()
        .focusable()
        .onExitCommand(perform: onClose)
    }
}

/// Aucune source ou toutes en échec : explication, QR vers le site, Fermer.
private struct PlayerMessage: View {
    let title: LocalizedStringKey
    let message: LocalizedStringKey
    let siteURL: String?
    let onClose: () -> Void
    @FocusState private var focused: Bool

    var body: some View {
        HStack(alignment: .center, spacing: 120) {
            VStack(alignment: .leading, spacing: 28) {
                Text(title)
                    .font(Theme.display(64))
                    .foregroundStyle(Theme.text)
                Text(message)
                    .font(Theme.body(30))
                    .foregroundStyle(Theme.textMuted)
                    .frame(maxWidth: 900, alignment: .leading)
                Button(action: onClose) { Text("Fermer") }
                    .buttonStyle(PillButtonStyle())
                    .focused($focused)
                    .padding(.top, 12)
            }
            if let siteURL {
                VStack(spacing: 24) {
                    QRCodeView(text: siteURL)
                        .padding(28)
                        .frame(width: 380, height: 380)
                        .background(Theme.text, in: RoundedRectangle(cornerRadius: 28))
                    Text("Regarder sur le site")
                        .font(Theme.body(26))
                        .foregroundStyle(Theme.textMuted)
                }
            }
        }
        .padding(120)
        .frame(maxWidth: .infinity, maxHeight: .infinity)
        .background(Theme.background)
        .ignoresSafeArea()
        .onExitCommand(perform: onClose)
        .task {
            await Task.yield()
            focused = true
        }
    }
}
