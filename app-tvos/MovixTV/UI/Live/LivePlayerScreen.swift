import AVKit
import SwiftUI

/// Chaîne en plein écran dans le lecteur du système. On zappe par le menu
/// Chaînes, ou par les touches chaîne + et − des télécommandes qui en ont.
struct LivePlayerScreen: View {
    let target: LiveTarget
    let onClose: () -> Void

    @Environment(AppModel.self) private var model
    @Environment(\.scenePhase) private var scenePhase
    @State private var controller: LiveController?
    @State private var wasInBackground = false

    var body: some View {
        ZStack {
            Color.black.ignoresSafeArea()
            if let controller {
                // Sans image, le lecteur n'a pas à prendre la télécommande : l'attente et le message l'ont.
                if controller.phase != .failed {
                    LiveSystemPlayer(controller: controller, model: model).ignoresSafeArea().disabled(controller.phase != .playing)
                }
                if controller.phase != .playing {
                    LiveWaiting(controller: controller, onClose: onClose)
                }
            }
        }
        .task {
            let made = LiveController(target: target, movix: model.movix, vipKey: model.vip.activeKey)
            made.watched = WatchedTime(player: made.player, store: model.store, accounts: model.accounts)
            controller = made
            made.start()
        }
        .onChange(of: scenePhase) { _, phase in
            switch phase {
            case .background:
                wasInBackground = true
                controller?.player.pause()
                controller?.watched?.setVisible(false)
            case .active where wasInBackground:
                wasInBackground = false
                controller?.watched?.setVisible(true)
                controller?.resume()
            default: break
            }
        }
        .onDisappear { controller?.stop() }
    }
}

private struct LiveSystemPlayer: UIViewControllerRepresentable {
    let controller: LiveController
    let model: AppModel

    func makeCoordinator() -> Coordinator { Coordinator(controller: controller, model: model) }

    func makeUIViewController(context: Context) -> AVPlayerViewController {
        let vc = AVPlayerViewController()
        vc.player = controller.player
        vc.delegate = context.coordinator
        vc.appliesPreferredDisplayCriteriaAutomatically = true
        context.coordinator.attach(vc)
        return vc
    }

    func updateUIViewController(_ vc: AVPlayerViewController, context: Context) {}

    final class Coordinator: NSObject, AVPlayerViewControllerDelegate {
        private let controller: LiveController
        private let model: AppModel
        private weak var viewController: AVPlayerViewController?

        init(controller: LiveController, model: AppModel) {
            self.controller = controller
            self.model = model
            super.init()
        }

        func attach(_ viewController: AVPlayerViewController) {
            self.viewController = viewController
            controller.showsImage = { [weak viewController] in viewController?.isReadyForDisplay ?? false }
            controller.onChange = { [weak self] in self?.refreshMenu() }
            refreshMenu()
        }

        /// Menus Chaînes (celles d'autour) et Serveur (qualités et serveurs de la chaîne).
        private func refreshMenu() {
            guard let viewController else { return }
            var menus: [UIMenuElement] = []
            // La barre d'Apple dit « en direct », sans bouton pour y revenir.
            if controller.isLate {
                menus.append(UIAction(title: String(localized: "Revenir au direct", bundle: L10n.bundle), image: UIImage(systemName: "forward.end.fill")) {
                    [weak controller] _ in controller?.backToLive()
                })
            }
            if controller.channels.count > 1 {
                menus.append(UIMenu(title: String(localized: "Chaînes", bundle: L10n.bundle), image: UIImage(systemName: "list.bullet"),
                                    children: controller.nearby.map { channel in
                                        UIAction(title: channel.name, image: Library.isLiveFavorite(model.store.values, channel) ? Self.star : nil,
                                                 state: channel.id == controller.channel.id ? .on : .off) { [weak controller] _ in
                                            controller?.open(channel)
                                        }
                                    }))
            }
            if controller.servers.count > 1 {
                menus.append(UIMenu(title: String(localized: "Serveur", bundle: L10n.bundle), image: UIImage(systemName: "server.rack"),
                                    children: controller.servers.enumerated().map { index, server in
                                        UIAction(title: server.label.isEmpty ? String(localized: "Serveur \(index + 1)", bundle: L10n.bundle) : server.label,
                                                 state: server.id == controller.server?.id ? .on : .off) { [weak controller] _ in controller?.choose(server) }
                                    }))
            }
            if controller.channel.event == nil { menus.append(favoriteAction()) }
            if controller.server != nil { menus.append(soundMenu()) }
            viewController.transportBarCustomMenuItems = menus
        }

        /// Étoile jaune : la couleur ne suit pas celle du menu.
        private static let star = UIImage(systemName: "star.fill")?.withTintColor(UIColor(Theme.star), renderingMode: .alwaysOriginal)

        private func favoriteAction() -> UIAction {
            let favorite = Library.isLiveFavorite(model.store.values, controller.channel)
            return UIAction(title: favorite ? String(localized: "Retirer des favoris", bundle: L10n.bundle) : String(localized: "Favori", bundle: L10n.bundle),
                            image: favorite ? Self.star : UIImage(systemName: "star")) { [weak self] _ in
                guard let self else { return }
                model.store.setAll(Library.toggleLiveFavorite(model.store.values, controller.channel))
                refreshMenu()
            }
        }

        /// Certaines chaînes envoient un son en avance ou en retard sur l'image.
        private func soundMenu() -> UIMenu {
            func label(_ seconds: Double) -> String { SubtitleController.delayLabel(seconds, locale: L10n.locale) }
            func row(_ step: Double) -> UIAction {
                UIAction(title: label(step)) { [weak controller] _ in controller.map { $0.setSoundDelay($0.soundDelay + step) } }
            }
            let delay = controller.soundDelay
            var children: [UIMenuElement] = [
                UIMenu(title: String(localized: "Retarder le son", bundle: L10n.bundle), options: .displayInline, children: LiveController.soundSteps.map(row)),
                UIMenu(title: String(localized: "Avancer le son", bundle: L10n.bundle), options: .displayInline, children: LiveController.soundSteps.map { row(-$0) }),
            ]
            if delay != 0 {
                children.insert(UIAction(title: String(localized: "Annuler le décalage", bundle: L10n.bundle), image: UIImage(systemName: "arrow.counterclockwise")) {
                    [weak controller] _ in controller?.setSoundDelay(0)
                }, at: 0)
            }
            return UIMenu(title: String(localized: "Décalage du son : \(label(delay))", bundle: L10n.bundle), image: UIImage(systemName: "speaker.wave.2"), children: children)
        }

        // MARK: Zapping

        private func zap(_ offset: Int, _ completion: (Bool) -> Void) {
            guard let next = controller.neighbor(offset) else { return completion(false) }
            controller.open(next)
            completion(true)
        }

        private func card(_ offset: Int) -> UIViewController {
            let host = UIHostingController(rootView: ZStack {
                Color.black
                if let channel = controller.neighbor(offset) { LiveCard(channel: channel) }
            }.ignoresSafeArea())
            host.view.backgroundColor = .black
            return host
        }

        func playerViewController(_ vc: AVPlayerViewController, skipToNextChannel completion: @escaping (Bool) -> Void) { zap(1, completion) }
        func playerViewController(_ vc: AVPlayerViewController, skipToPreviousChannel completion: @escaping (Bool) -> Void) { zap(-1, completion) }
        func nextChannelInterstitialViewController(for vc: AVPlayerViewController) -> UIViewController { card(1) }
        func previousChannelInterstitialViewController(for vc: AVPlayerViewController) -> UIViewController { card(-1) }
    }
}

/// Chaînes proches de celle qui ne répond pas ; la sélection part d'elle.
private struct ChannelChoice: View {
    let channels: [LiveChannel]
    let current: LiveChannel
    let onChoose: (LiveChannel) -> Void
    @Environment(AppModel.self) private var model
    @FocusState private var focused: String?

    var body: some View {
        VStack(alignment: .leading, spacing: 32) {
            Text("Chaînes")
                .font(Theme.display(44))
                .foregroundStyle(Theme.text)
            ScrollView(.vertical) {
                VStack(spacing: 12) {
                    ForEach(channels) { channel in
                        Button { onChoose(channel) } label: {
                            HStack(spacing: 16) {
                                Text(verbatim: channel.name).lineLimit(1)
                                if Library.isLiveFavorite(model.store.values, channel) {
                                    Image(systemName: "star.fill").foregroundStyle(Theme.star).accessibilityLabel(Text("Favori"))
                                }
                            }
                            .frame(maxWidth: .infinity, alignment: .leading)
                        }
                        .focused($focused, equals: channel.id)
                    }
                }
                .buttonStyle(PillButtonStyle())
                .padding(.vertical, 12)
            }
            .frame(height: 620)
        }
        .defaultFocus($focused, current.id)
    }
}

/// Connexion à la chaîne, ou aucun serveur ne répond.
private struct LiveWaiting: View {
    let controller: LiveController
    let onClose: () -> Void
    @FocusState private var focused: Bool
    @State private var choosing = false

    var body: some View {
        // Deux vues distinctes : l'attente garderait le focus, et les boutons ne répondraient pas.
        Group {
            if controller.phase == .failed {
                content {
                    Text(controller.unreadable ? "Cette chaîne n'envoie pas d'image lisible ici." : "Aucun serveur ne répond pour cette chaîne.")
                } below: {
                    HStack(spacing: Theme.Layout.buttonSpacing) {
                        Button { controller.start() } label: { Text("Réessayer") }
                            .focused($focused)
                        if controller.channels.count > 1 {
                            Button { choosing = true } label: { Label("Chaînes", systemImage: "list.bullet") }
                        }
                        Button(action: onClose) { Text("Retour") }
                    }
                    .buttonStyle(PillButtonStyle())
                }
                .onAppear { focused = true }
                .dialogCover(isPresented: $choosing) { choose in
                    ChannelChoice(channels: controller.nearby, current: controller.channel) { channel in choose { controller.open(channel) } }
                }
            } else {
                content { Text("Ouverture de la chaîne…") } below: { ProgressView() }
                    .focusable()
            }
        }
        .background(Theme.background)
        .ignoresSafeArea()
        .onExitCommand(perform: onClose)
    }

    /// À gauche, comme sur Android TV et LG : nom de la chaîne, ce qui se passe, puis la suite.
    private func content(_ message: () -> Text, @ViewBuilder below: () -> some View) -> some View {
        VStack(alignment: .leading, spacing: 28) {
            Text(verbatim: controller.channel.name)
                .font(Theme.display(64))
                .foregroundStyle(Theme.text)
                .lineLimit(2)
            message()
                .font(Theme.body(27))
                .foregroundStyle(Theme.textSoft)
            below().padding(.top, 8)
        }
        .frame(maxWidth: 1040, alignment: .leading)
        .padding(.leading, Theme.Layout.message.x)
        .padding(.top, Theme.Layout.message.y)
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
    }
}
