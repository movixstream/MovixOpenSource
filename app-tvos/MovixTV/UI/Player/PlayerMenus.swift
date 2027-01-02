import AVKit
import UIKit

/// Ce que l'appli ajoute au lecteur du système : menus Épisodes, Sous-titres et
/// Source, et boutons « Passer » et « Épisode suivant ».
final class PlayerMenus: NSObject, AVPlayerViewControllerDelegate {
    weak var controller: PlayerController?
    private(set) weak var viewController: AVPlayerViewController?
    /// Contenu des menus en place : un menu ouvert n'est reconstruit que s'il change.
    private var menuSignature: String?
    private var shownAction: String?

    func attach(_ viewController: AVPlayerViewController) {
        self.viewController = viewController
        viewController.delegate = self
        // Sans elle, un bouton non choisi (« Générique ») prend la couleur d'accent, illisible sur l'image.
        viewController.view.tintColor = .white
        viewController.view.addGestureRecognizer(RemoteActivity { [weak self] in self?.controller?.userActivity() })
        // Vitesse : réglage du système, gardé d'une source et d'un épisode à l'autre (`defaultRate`).
        viewController.speeds = PlayerMenuRules.speeds.map {
            NamedSpeed(rate: $0, localizedName: PlayerMenuRules.speedLabel($0, locale: L10n.locale))
        }
        menuSignature = nil
        refresh()
    }

    /// Les commandes du système couvriraient les sous-titres : ils montent avec elles, comme sur Android TV et LG.
    func playerViewController(_ playerViewController: AVPlayerViewController, willTransitionToVisibilityOfTransportBar visible: Bool,
                              with coordinator: any AVPlayerViewControllerAnimationCoordinator) {
        controller?.subtitles.controlsShown = visible
        controller?.barVisible = visible
    }

    /// Menus de la barre de lecture : Épisodes, Sous-titres, Qualité, Source, Regarder ensemble.
    func refresh() {
        guard let vc = viewController, let controller else { return }
        var menus: [UIMenuElement] = []
        // Dans un salon conduit par un autre, le titre vient de lui.
        if !controller.guided, let episodes = episodesMenu(controller) { menus.append(episodes) }
        if let subtitleMenu = controller.subtitles.menu() { menus.append(subtitleMenu) }
        if let image = imageMenu(controller) { menus.append(image) }
        if let source = sourceMenu(controller) { menus.append(source) }
        if let party = partyMenu(controller) { menus.append(party) }
        // Même contenu : un menu ouvert n'est pas refait sous le focus.
        let signature = Self.signature(menus)
        if signature != menuSignature {
            menuSignature = signature
            vc.transportBarCustomMenuItems = menus
        }
        refreshContextualActions()
    }

    /// Au bout d'un épisode, la carte de la suite reste seule : sans titre ni barre de lecture, comme sur Android TV.
    func setTransportBar(_ shown: Bool) {
        guard let vc = viewController, vc.playbackControlsIncludeTransportBar != shown else { return }
        vc.playbackControlsIncludeTransportBar = shown
    }

    /// Menu Qualité : automatique, ou une définition à ne pas dépasser.
    private func imageMenu(_ controller: PlayerController) -> UIMenu? {
        guard !controller.imageLevels.isEmpty else { return nil }
        let chosen = controller.imageLevel
        let auto = UIAction(title: String(localized: "Auto", bundle: L10n.bundle), state: chosen == nil ? .on : .off) { [weak controller] _ in
            controller?.chooseImage(nil)
        }
        return UIMenu(title: String(localized: "Qualité", bundle: L10n.bundle), image: UIImage(systemName: "rectangle.badge.checkmark"),
                      children: [auto] + controller.imageLevels.map { level in
                          UIAction(title: level.label, state: level == chosen ? .on : .off) { [weak controller] _ in controller?.chooseImage(level) }
                      })
    }

    /// Menu Source : « Vérifier la qualité », sources du serveur, puis
    /// lecteurs à extraire sur la télé (ceux qui ne répondent pas restent,
    /// marqués ; les choisir refait un essai).
    private func sourceMenu(_ controller: PlayerController) -> UIMenu? {
        let server = controller.sources.filter { !$0.extracted }
        let device = controller.deviceRows()
        guard server.count + device.count > 0 else { return nil }
        let quality = controller.quality.results
        let best = QualityCheck.best(quality)
        let bestBadge = String(localized: "Meilleure qualité", bundle: L10n.bundle)
        let check = PlayerMenuRules.checkRow(progress: controller.quality.progress, results: quality)
        var children: [UIMenuElement] = [
            UIAction(title: check.title, subtitle: check.subtitle, image: UIImage(systemName: "sparkle.magnifyingglass")) { [weak controller] _ in
                controller?.checkQuality()
            },
        ]
        func row(_ s: PlaybackSource, device: Bool) -> UIAction {
            let extraction: ExtractionState? = controller.extractingId == s.id ? .running : device ? controller.extractions.state(s) : nil
            // Pendant une extraction, la mesure d'avant ne vaut plus.
            let result = extraction == .running && !s.playable ? nil : quality[s.id]
            let note = PlayerMenuRules.note(result: result, extraction: extraction, playable: s.playable, failed: controller.failedIds.contains(s.id))
            let isBest = best.contains(s.id)
            let subtitle = [device ? s.provider.label : nil, isBest ? bestBadge : nil].compactMap { $0 }.joined(separator: ", ")
            return UIAction(title: PlayerMenuRules.title(s, device: device, result: result, note: note),
                            subtitle: subtitle.isEmpty ? nil : subtitle,
                            image: isBest ? UIImage(systemName: "star.fill") : nil,
                            state: s.id == controller.current?.id ? .on : .off) { [weak controller] _ in
                controller?.select(s)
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
    private func episodesMenu(_ controller: PlayerController) -> UIMenu? {
        let r = controller.target.request
        guard r.isTv, let season = r.season, controller.seasonEpisodes[season]?.isEmpty == false else { return nil }
        let watched = Library.watchedEpisodes(controller.libraryValues, r.tmdbId)
        let seen = String(localized: "Vu", bundle: L10n.bundle)
        let spoiler = AntiSpoiler.read(controller.libraryValues)
        func actions(_ s: Int) -> [UIMenuElement] {
            (controller.seasonEpisodes[s] ?? []).map { e in
                UIAction(title: r.isAnimeMode ? e.title : PlayerMenuRules.episodeTitle(spoiler.masked(e, watched: watched.contains("S\(s)E\(e.number)"))),
                         subtitle: watched.contains("S\(s)E\(e.number)") ? seen : ReleaseCalendar.scheduled(e.airDate),
                         state: s == season && e.number == r.episode ? .on : .off) { [weak controller] _ in
                    controller?.userActivity()
                    controller?.playEpisode(season: s, episode: e.number)
                }
            }
        }
        func name(_ s: Int) -> String {
            controller.target.seasonNames[s] ?? (!r.isAnimeMode && controller.upcomingSeasons.contains(s)
                ? String(localized: "Saison \(s) · À venir", bundle: L10n.bundle) : String(localized: "Saison \(s)", bundle: L10n.bundle))
        }
        var children: [UIMenuElement] = [
            UIMenu(title: name(season), options: .displayInline, children: actions(season)),
        ]
        let others = controller.target.seasons.filter { $0 != season && controller.seasonEpisodes[$0]?.isEmpty == false }
        if !others.isEmpty {
            children.append(UIMenu(options: .displayInline, children: others.map {
                UIMenu(title: name($0), children: actions($0))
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

    /// « Passer l'intro » pendant un passage, « Épisode suivant » à la fin.
    func refreshContextualActions() {
        guard let vc = viewController, let controller else { return }
        var id: String?
        var actions: [UIAction] = []
        if let party = controller.model.party, party.voting {
            id = "vote"
            actions = [
                UIAction(title: String(localized: "Non", bundle: L10n.bundle)) { [weak party] _ in party?.castVote(false) },
                UIAction(title: String(localized: "Oui", bundle: L10n.bundle)) { [weak party] _ in party?.castVote(true) },
            ]
        } else if let party = controller.model.party, party.canCancelPause {
            id = "cancel-pause"
            actions = [UIAction(title: String(localized: "Annuler la pause", bundle: L10n.bundle)) { [weak party] _ in party?.cancelPause() }]
        } else if let party = controller.model.party, party.gap != nil {
            id = "rejoin"
            actions = [UIAction(title: String(localized: "party.rejoin", defaultValue: "Rejoindre", bundle: L10n.bundle)) { [weak party] _ in party?.rejoin() }]
        } else if let party = controller.model.party, let member = party.skippable.first {
            // tvOS limite la largeur du bouton : à plusieurs absents, `PartyOverlay` écrit le nom au-dessus.
            id = "stop-waiting-\(member.id)"
            actions = [UIAction(title: String(localized: "Ne plus attendre", bundle: L10n.bundle)) { [weak party] _ in party?.stopWaiting(for: member) }]
        } else if controller.guided, controller.model.party?.canControl != true {
            // Rien à passer : la lecture est celle du salon.
        } else if let s = PlaybackRules.activeSegment(controller.segments, at: controller.position), controller.guided || !(PlaybackRules.isClosing(s, duration: controller.duration) && controller.next != nil),
                  controller.skipSettings.offers(s, at: controller.position) {
            id = "skip-\(s.kind.rawValue)-\(s.start)"
            actions = [UIAction(title: Self.skipLabel(s.kind)) { [weak controller] _ in controller?.skipSegment() }]
        } else if !controller.guided, controller.next != nil,
                  controller.nextOffered || PlaybackRules.nearEnd(controller.segments, at: controller.position, duration: controller.duration) {
            // Titres courts et fixes : tvOS coupe les longs. Le décompte est dans la carte (`NextCard`).
            let counting = controller.nextUp.countdown != nil
            id = counting ? "next-counting" : "next"
            actions = [UIAction(title: String(localized: "Épisode suivant", bundle: L10n.bundle)) { [weak controller] _ in controller?.continueToNext() }]
            // Carte refusée : le générique lui-même peut encore se passer.
            if controller.nextUp.creditsKept, let s = PlaybackRules.activeSegment(controller.segments, at: controller.position),
               controller.skipSettings.offers(s, at: controller.position) {
                id = "next-skip"
                actions.insert(UIAction(title: Self.skipLabel(s.kind)) { [weak controller] _ in controller?.skipSegment() }, at: 0)
            }
            if counting {
                // tvOS choisit d'office le dernier bouton : « Épisode suivant », comme sur les autres télés.
                actions.insert(UIAction(title: String(localized: "Générique", bundle: L10n.bundle)) { [weak controller] _ in
                    controller?.keepCredits()
                }, at: 0)
            }
        } else if controller.model.partyLost != nil {
            id = "retry-party"
            actions = [UIAction(title: String(localized: "Réessayer", bundle: L10n.bundle)) { [weak controller] _ in
                if let controller { controller.model.retryParty(controller) }
            }]
        }
        guard id != shownAction else { return }
        shownAction = id
        vc.contextualActions = actions
    }

    private static func skipLabel(_ kind: SegmentKind) -> String {
        switch kind {
        case .intro: String(localized: "Passer l'intro", bundle: L10n.bundle)
        case .recap: String(localized: "Passer le résumé", bundle: L10n.bundle)
        case .preview: String(localized: "Passer l'aperçu", bundle: L10n.bundle)
        case .outro, .credits: String(localized: "Passer le générique", bundle: L10n.bundle)
        }
    }
}

/// Voit passer chaque appui et chaque toucher de la télécommande, sans jamais les recevoir :
/// un geste qui les reçoit empêche le menu Son du lecteur de s'ouvrir.
private final class RemoteActivity: UIGestureRecognizer, UIGestureRecognizerDelegate {
    private let onActivity: () -> Void

    init(_ onActivity: @escaping () -> Void) {
        self.onActivity = onActivity
        super.init(target: nil, action: nil)
        delegate = self
    }

    func gestureRecognizer(_ recognizer: UIGestureRecognizer, shouldReceive touch: UITouch) -> Bool { seen() }
    func gestureRecognizer(_ recognizer: UIGestureRecognizer, shouldReceive press: UIPress) -> Bool { seen() }

    private func seen() -> Bool {
        onActivity()
        return false
    }
}

/// Le menu Vitesse du système écrit le nom chiffré (« 0,25× »), pas `localizedName` : les deux disent la même chose ici.
nonisolated private final class NamedSpeed: AVPlaybackSpeed {
    override var localizedNumericName: String { localizedName }
}
