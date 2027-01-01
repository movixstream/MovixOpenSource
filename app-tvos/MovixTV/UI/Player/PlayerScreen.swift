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
                    // Sinon la sélection passe derrière un message, sur le lecteur caché.
                    .disabled(controller.phase != .playing || controller.nextUp.stillWatching)
                overlay(controller)
                if controller.phase == .playing { PartyOverlay(controller: controller) }
                // Dans un salon, la même colonne porte aussi ses messages.
                if controller.phase == .loading || controller.phase == .playing && model.party == nil, let notice = controller.notice {
                    PlayerNotices { PlayerNotice(Text(verbatim: notice)) }
                }
                if controller.phase == .playing, controller.nextUp.countdown != nil || controller.nextOffered {
                    NextCard(controller: controller, seconds: controller.nextUp.countdown)
                }
                if controller.nextUp.stillWatching { StillWatching(controller: controller, onClose: close) }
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
        .onChange(of: model.accounts.ageLimit) { Task { await recheckAccess() } }
        .onDisappear {
            controller?.stop()
            model.leaveParty()
        }
    }

    private func close() {
        controller?.stop()
        onClose()
    }

    /// Limite d'âge changée pendant la lecture : la vidéo laisse place à l'explication si le profil n'y a plus droit.
    private func recheckAccess() async {
        guard let controller else { return }
        var request: PlayRequest
        var access: Access?
        // Un salon peut changer de titre pendant l'attente : seul celui à l'écran compte.
        repeat {
            request = controller.target.request
            access = try? await model.catalog.access(type: request.type, id: request.tmdbId)
        } while request != controller.target.request
        guard access != .allowed else { return }
        model.leaveParty()
        controller.refuse(access)
    }

    @ViewBuilder
    private func overlay(_ controller: PlayerController) -> some View {
        switch controller.phase {
        case .playing where !controller.started:
            // Prête, mais encore sans image : l'attente plutôt qu'un écran noir.
            PlayerWaiting(target: controller.target, extracting: false, onClose: close)
        case .playing:
            EmptyView()
        case .loading:
            PlayerWaiting(target: controller.target, extracting: controller.extracting, onClose: close)
        case .noSource(let why):
            PlayerMessage(
                title: "Aucune source lisible pour ce titre.",
                message: reason(why, controller.target.request),
                siteURL: siteURL(controller.target.request),
                onClose: close
            )
        case .blocked(let age, let limit):
            PlayerMessage(
                title: "Contenu restreint",
                message: .blocked(age: age, limit: limit),
                siteURL: nil,
                onClose: close
            )
        case .unchecked:
            PlayerMessage(
                title: "Catalogue injoignable",
                message: "Vérifie la connexion de la télé, puis réessaie.",
                siteURL: nil,
                onRetry: { Task { await controller.start() } },
                onClose: close
            )
        case .failed:
            PlayerMessage(
                title: "Aucune source lisible pour ce titre.",
                message: "Toutes les sources ont échoué sur l'Apple TV. Réessaie plus tard, ou regarde ce titre sur le site.",
                siteURL: siteURL(controller.target.request),
                onClose: close
            )
        }
    }

    private func reason(_ why: PlayerController.NoSource, _ request: PlayRequest) -> LocalizedStringKey {
        switch why {
        case .upcoming(let day): !request.isTv ? "Ce film n'est pas encore sorti. \(day)." : "Cet épisode n'est pas encore sorti. \(day)."
        case .season: "Saison \(request.season ?? 1) introuvable."
        case .episode: "Épisode \(request.episode ?? 1) introuvable dans la saison \(request.season ?? 1)."
        case .embeds where request.isAnimeMode, .none where request.isAnimeMode: "Les lecteurs de cet épisode ne répondent pas pour le moment. Réessaie dans une minute."
        case .embeds: "Aucun des lecteurs trouvés pour ce titre n'a pu être extrait sur la télé. Réessaie plus tard, ou regarde-le sur le site."
        case .none: "Aucune source n'est disponible pour ce titre pour l'instant. Réessaie plus tard, ou regarde-le sur le site."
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

/// Message bref en haut de la vidéo : lecteur qui n'a pas pu être extrait, salon.
struct PlayerNotice: View {
    let text: Text

    init(_ text: Text) { self.text = text }

    var body: some View {
        text.font(Theme.body(26, weight: .medium))
            .foregroundStyle(Theme.text)
            .lineLimit(3)
            .padding(.horizontal, 28)
            .padding(.vertical, 16)
            .background(.black.opacity(0.85), in: RoundedRectangle(cornerRadius: 28))
            .transition(.opacity)
    }
}

/// Colonne des messages, en haut à gauche de la vidéo.
struct PlayerNotices<Content: View>: View {
    @ViewBuilder var content: () -> Content

    var body: some View {
        VStack(alignment: .leading, spacing: 16) { content() }
            .frame(maxWidth: 900, alignment: .leading)
            .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
            .padding(.leading, 96)
            .padding(.top, 56)
            .ignoresSafeArea()
            .allowsHitTesting(false)
    }
}

/// Attente des sources, à la même place et avec les mêmes mots que sur les autres télés.
private struct PlayerWaiting: View {
    let target: PlayTarget
    let extracting: Bool
    let onClose: () -> Void

    var body: some View {
        ZStack(alignment: .topLeading) {
            Theme.background
            if let path = target.backdropPath {
                RemoteImage(url: TmdbImage.backdrop(path), maxPixel: 1920, placeholder: .clear)
                    .opacity(0.22)
            }
            VStack(alignment: .leading, spacing: 28) {
                Text(verbatim: target.title)
                    .font(Theme.display(64, extraBold: true))
                    .foregroundStyle(Theme.text)
                    .lineLimit(2)
                Text(extracting ? "Extraction du lecteur sur la télé…" : "Recherche des sources…")
                    .font(Theme.body(27))
                    .foregroundStyle(Theme.textSoft)
                ProgressView().padding(.top, 8)
            }
            .frame(maxWidth: 1040, alignment: .leading)
            .padding(.leading, Theme.Layout.message.x)
            .padding(.top, Theme.Layout.message.y)
        }
        .ignoresSafeArea()
        .focusable()
        .onExitCommand(perform: onClose)
    }
}

/// Question posée après plusieurs épisodes enchaînés sans toucher la télécommande.
private struct StillWatching: View {
    let controller: PlayerController
    let onClose: () -> Void
    @FocusState private var focused: Bool

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            Text("Tu regardes toujours ?")
                .font(Theme.display(80, extraBold: true))
                .tracking(-80 * 0.02)
                .foregroundStyle(Theme.text)
            Text("La lecture est en pause après plusieurs épisodes enchaînés sans toucher la télécommande.")
                .font(Theme.body(27))
                .lineSpacing(8)
                .foregroundStyle(Theme.textSoft)
                .frame(maxWidth: 1040, alignment: .leading)
                .padding(.top, 24)
            NextInfo(controller: controller).padding(.top, 44)
            HStack(spacing: Theme.Layout.buttonSpacing) {
                Button(action: controller.continueToNext) { Label("Continuer", systemImage: "play.fill") }
                    .focused($focused)
                Button(action: onClose) { Text("Arrêter") }
            }
            .buttonStyle(PillButtonStyle())
            .padding(.top, 48)
        }
        .padding(.leading, Theme.Layout.message.x)
        .padding(.top, Theme.Layout.message.y)
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
        .background(Theme.background.opacity(0.8))
        .ignoresSafeArea()
        .onExitCommand(perform: onClose)
        .task {
            await Task.yield()
            focused = true
        }
    }
}

/// Épisode suivant : image, numéro, titre.
private struct NextInfo: View {
    let controller: PlayerController

    var body: some View {
        if let next = controller.next {
            let episode = shown(next)
            HStack(spacing: 24) {
                // Sans image d'épisode, ou masquée : celle de la série.
                if let image = episode?.stillPath.map(TmdbImage.still) ?? controller.target.backdropPath.map(TmdbImage.backdrop) {
                    RemoteImage(url: image, maxPixel: 512)
                        .frame(width: 256, height: 144)
                        .clipShape(RoundedRectangle(cornerRadius: Theme.Layout.cornerRadius))
                }
                VStack(alignment: .leading, spacing: 6) {
                    Group {
                        if let name = controller.target.seasonNames[next.season] {
                            Text(verbatim: String(localized: "Épisode suivant", bundle: L10n.bundle) + " · " + name)
                        } else {
                            Text("Épisode suivant · S\(next.season) É\(next.episode)")
                        }
                    }
                        .font(Theme.body(24))
                        .foregroundStyle(Theme.textMuted)
                    if let title = episode?.title, !title.isEmpty {
                        Text(verbatim: title)
                            .font(Theme.body(32, weight: .semibold))
                            .foregroundStyle(Theme.text)
                            .lineLimit(2)
                    }
                }
            }
        }
    }

    /// Épisode suivant, sans ce que l'anti-spoil masque.
    private func shown(_ next: (season: Int, episode: Int)) -> Episode? {
        let request = controller.target.request
        let watched = Library.watchedEpisodes(controller.libraryValues, request.tmdbId)
        return controller.seasonEpisodes[next.season]?.first { $0.number == next.episode }.map {
            // Le nom d'anime-sama (« Episode 62 ») ne dévoile rien.
            request.isAnimeMode ? $0 : AntiSpoiler.read(controller.libraryValues).maskedNext($0, watched: watched.contains("S\(next.season)E\(next.episode)"))
        }
    }
}

/// Carte de fin d'épisode, comme sur LG et Android TV : l'épisode suivant et le décompte qui se remplit,
/// sans décompte si la suite automatique est coupée.
/// Montrée seulement : les boutons du système, dessous, gardent la télécommande.
private struct NextCard: View {
    let controller: PlayerController
    let seconds: Int?

    private static let inner: CGFloat = 680

    var body: some View {
        VStack(alignment: .leading, spacing: 20) {
            NextInfo(controller: controller).frame(width: Self.inner, alignment: .leading)
            if let seconds { countdown(seconds) }
        }
        .padding(20)
        .background(Theme.background.opacity(0.88), in: RoundedRectangle(cornerRadius: 24))
        // Au-dessus des boutons et de la barre de lecture du système.
        .padding(.trailing, Theme.Layout.pageTrailing)
        .padding(.bottom, 248)
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .bottomTrailing)
        .ignoresSafeArea()
        .allowsHitTesting(false)
    }

    private func countdown(_ seconds: Int) -> some View {
        let filled = 1 - CGFloat(seconds) / CGFloat(NextUp.countdownSeconds)
        return ZStack(alignment: .leading) {
            Color.white.opacity(0.25)
            label(seconds).foregroundStyle(Theme.text)
            // Le même texte en sombre, découvert avec la partie pleine : lisible des deux côtés.
            label(seconds).foregroundStyle(Theme.background)
                .background(Theme.text)
                .mask(alignment: .leading) { Rectangle().frame(width: Self.inner * filled) }
        }
        .frame(width: Self.inner, height: 80)
        .clipShape(RoundedRectangle(cornerRadius: 16))
        .animation(.linear(duration: 1), value: seconds)
    }

    private func label(_ seconds: Int) -> some View {
        Label("Épisode suivant dans \(seconds) s", systemImage: "forward.end.fill")
            .font(Theme.body(27, weight: .semibold))
            .frame(width: Self.inner, height: 80)
    }
}

/// Aucune source ou toutes en échec : explication, QR vers le site, Retour.
private struct PlayerMessage: View {
    let title: LocalizedStringKey
    let message: LocalizedStringKey
    let siteURL: String?
    var onRetry: (() -> Void)?
    let onClose: () -> Void
    @FocusState private var focused: Bool

    var body: some View {
        HStack(alignment: .top, spacing: 80) {
            VStack(alignment: .leading, spacing: 28) {
                Text(title)
                    .font(Theme.display(64, extraBold: true))
                    .foregroundStyle(Theme.text)
                Text(message)
                    .font(Theme.body(27))
                    .lineSpacing(8)
                    .foregroundStyle(Theme.textSoft)
                    .frame(maxWidth: 1040, alignment: .leading)
                HStack(spacing: Theme.Layout.buttonSpacing) {
                    if let onRetry {
                        Button(action: onRetry) { Text("Réessayer") }
                            .focused($focused)
                        Button(action: onClose) { Text("Retour") }
                    } else {
                        Button(action: onClose) { Text("Retour") }
                            .focused($focused)
                    }
                }
                .buttonStyle(PillButtonStyle())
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
        .padding(.leading, Theme.Layout.message.x)
        .padding(.top, Theme.Layout.message.y)
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
        .background(Theme.background)
        .ignoresSafeArea()
        .onExitCommand(perform: onClose)
        .task {
            await Task.yield()
            focused = true
        }
    }
}
