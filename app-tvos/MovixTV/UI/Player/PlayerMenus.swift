import AVKit
import UIKit

/// Ce que l'appli ajoute au lecteur du système : menus Épisodes, Sous-titres et
/// Source, et boutons « Passer » et « Épisode suivant ».
final class PlayerMenus {
    weak var controller: PlayerController?
    private(set) weak var viewController: AVPlayerViewController?
    /// Contenu des menus en place : un menu ouvert n'est reconstruit que s'il change.
    private var menuSignature: String?
    private var shownAction: String?

    func attach(_ viewController: AVPlayerViewController) {
        self.viewController = viewController
        // Vitesse : réglage du système, gardé d'une source et d'un épisode à l'autre (`defaultRate`).
        viewController.speeds = PlayerMenuRules.speeds.map {
            AVPlaybackSpeed(rate: $0, localizedName: PlayerMenuRules.speedLabel($0, locale: L10n.locale))
        }
        menuSignature = nil
        refresh()
    }

    /// Menus de la barre de lecture : Épisodes, Sous-titres, Qualité d'image, Source, Regarder ensemble.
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

    /// Menu Qualité d'image : automatique, ou une définition à ne pas dépasser.
    private func imageMenu(_ controller: PlayerController) -> UIMenu? {
        guard !controller.imageLevels.isEmpty else { return nil }
        let chosen = controller.imageLevel
        let auto = UIAction(title: String(localized: "Automatique", bundle: L10n.bundle), state: chosen == nil ? .on : .off) { [weak controller] _ in
            controller?.chooseImage(nil)
        }
        return UIMenu(title: String(localized: "Qualité d'image", bundle: L10n.bundle), image: UIImage(systemName: "rectangle.badge.checkmark"),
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
            let note = PlayerMenuRules.note(result: result, extraction: extraction, playable: s.playable)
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
        guard r.isTv, !r.isAnimeMode, let season = r.season, controller.seasonEpisodes[season]?.isEmpty == false else { return nil }
        let watched = Library.watchedEpisodes(controller.libraryValues, r.tmdbId)
        let seen = String(localized: "Vu", bundle: L10n.bundle)
        let spoiler = AntiSpoiler.read(controller.libraryValues)
        func actions(_ s: Int) -> [UIMenuElement] {
            (controller.seasonEpisodes[s] ?? []).map { e in
                UIAction(title: PlayerMenuRules.episodeTitle(spoiler.masked(e, watched: watched.contains("S\(s)E\(e.number)"))),
                         subtitle: watched.contains("S\(s)E\(e.number)") ? seen : nil,
                         state: s == season && e.number == r.episode ? .on : .off) { [weak controller] _ in
                    controller?.playEpisode(season: s, episode: e.number)
                }
            }
        }
        var children: [UIMenuElement] = [
            UIMenu(title: String(localized: "Saison \(season)", bundle: L10n.bundle), options: .displayInline, children: actions(season)),
        ]
        let others = controller.target.seasons.filter { $0 != season && controller.seasonEpisodes[$0]?.isEmpty == false }
        if !others.isEmpty {
            children.append(UIMenu(options: .displayInline, children: others.map {
                UIMenu(title: String(localized: "Saison \($0)", bundle: L10n.bundle), children: actions($0))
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
        var action: UIAction?
        if controller.guided {
            // Rien à passer : la lecture est celle du salon.
        } else if let s = PlaybackRules.activeSegment(controller.segments, at: controller.position), !(s.kind.isEnd && controller.next != nil) {
            id = "skip-\(s.kind.rawValue)-\(s.start)"
            action = UIAction(title: Self.skipLabel(s.kind)) { [weak controller] _ in controller?.skipSegment() }
        } else if controller.next != nil, PlaybackRules.nearEnd(controller.segments, at: controller.position, duration: controller.duration) {
            id = "next"
            action = UIAction(title: String(localized: "Épisode suivant", bundle: L10n.bundle),
                              image: UIImage(systemName: "forward.end.fill")) { [weak controller] _ in controller?.playNext() }
        }
        guard id != shownAction else { return }
        shownAction = id
        vc.contextualActions = action.map { [$0] } ?? []
    }

    private static func skipLabel(_ kind: SegmentKind) -> String {
        switch kind {
        case .intro: String(localized: "Passer l'intro", bundle: L10n.bundle)
        case .recap: String(localized: "Passer le récap", bundle: L10n.bundle)
        case .preview: String(localized: "Passer l'aperçu", bundle: L10n.bundle)
        case .outro, .credits: String(localized: "Passer le générique", bundle: L10n.bundle)
        }
    }
}
