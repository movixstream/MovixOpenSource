import UIKit

/// Menu « Regarder ensemble » de la barre de lecture : ouvrir un salon, puis
/// inviter, réagir, écrire, et pour l'hôte régler le salon.
extension PlayerMenus {
    func partyMenu(_ controller: PlayerController) -> UIMenu? {
        let model = controller.model
        // Un profil limité ne discute pas avec des inconnus.
        guard model.accounts.ageLimit == 0 else { return nil }
        let title = String(localized: "Regarder ensemble", bundle: L10n.bundle)
        guard let party = model.party else {
            guard controller.phase == .playing else { return nil }
            return UIMenu(title: title, image: UIImage(systemName: "person.2"), children: [PartyMode.fluid, .synchro].map { mode in
                UIAction(title: String(localized: "Ouvrir un salon \(mode.label)", bundle: L10n.bundle), subtitle: mode.hint) { [weak controller] _ in
                    controller?.openParty(mode)
                }
            })
        }
        return UIMenu(title: title, image: UIImage(systemName: "person.2.fill"), children: roomActions(party, model))
    }

    private func roomActions(_ party: WatchParty, _ model: AppModel) -> [UIMenuElement] {
        let names = L10n.names(party.members.map(\.nickname))
        var actions: [UIMenuElement] = [
            UIAction(title: String(localized: "Inviter", bundle: L10n.bundle), subtitle: String(localized: "Salon \(party.ticket.roomCode)", bundle: L10n.bundle),
                     image: UIImage(systemName: "qrcode"), state: model.partyPanel ? .on : .off) { [weak model] _ in model?.partyPanel.toggle() },
        ]
        if party.isHost {
            for request in party.requests {
                actions.append(UIMenu(title: String(localized: "\(request.nickname) demande les commandes", bundle: L10n.bundle), options: .displayInline, children: [
                    UIAction(title: String(localized: "Accepter", bundle: L10n.bundle)) { [weak party] _ in party?.answer(request, yes: true) },
                    UIAction(title: String(localized: "Refuser", bundle: L10n.bundle)) { [weak party] _ in party?.answer(request, yes: false) },
                ]))
            }
        }
        actions.append(UIMenu(title: String(localized: "Réagir", bundle: L10n.bundle), image: UIImage(systemName: "face.smiling"), children: WatchParty.emojis.map { emoji in
            UIAction(title: emoji) { [weak party] _ in party?.react(emoji) }
        }))
        if party.canChat {
            actions.append(UIAction(title: String(localized: "Écrire un message", bundle: L10n.bundle), image: UIImage(systemName: "text.bubble")) { [weak self, weak party] _ in
                self?.write(to: party)
            })
        }
        if party.isHost {
            if !party.others.isEmpty { actions.append(people(party)) }
            actions.append(settings(party))
        } else if !party.canControl {
            actions.append(UIAction(title: party.asked ? String(localized: "Demande envoyée à l'hôte", bundle: L10n.bundle) : String(localized: "Demander les commandes", bundle: L10n.bundle),
                                    image: UIImage(systemName: "hand.raised"), attributes: party.asked ? .disabled : []) { [weak party] _ in party?.askControl() })
        }
        actions.append(UIMenu(title: names, options: .displayInline, children: [
            UIAction(title: String(localized: "Quitter le salon", bundle: L10n.bundle), image: UIImage(systemName: "rectangle.portrait.and.arrow.right"),
                     attributes: .destructive) { [weak model] _ in model?.leaveParty() },
        ]))
        return actions
    }

    private func people(_ party: WatchParty) -> UIMenu {
        UIMenu(title: String(localized: "Personnes", bundle: L10n.bundle), image: UIImage(systemName: "person.2"), children: party.others.map { member in
            let inControl = party.inControl(member.id)
            var actions: [UIAction] = []
            if inControl {
                actions.append(UIAction(title: String(localized: "Reprendre les commandes", bundle: L10n.bundle)) { [weak party] _ in party?.takeBack(from: member) })
            }
            actions.append(UIAction(title: String(localized: "Retirer du salon", bundle: L10n.bundle), attributes: .destructive) { [weak self, weak party] _ in
                self?.askToRemove(member, from: party)
            })
            return UIMenu(title: inControl ? String(localized: "\(member.nickname) · a les commandes", bundle: L10n.bundle) : member.nickname, options: .displayInline, children: actions)
        })
    }

    private func askToRemove(_ member: PartyMember, from party: WatchParty?) {
        let alert = UIAlertController(title: String(localized: "Retirer \(member.nickname) du salon ?", bundle: L10n.bundle), message: nil, preferredStyle: .alert)
        alert.addAction(UIAlertAction(title: String(localized: "Annuler", bundle: L10n.bundle), style: .cancel))
        alert.addAction(UIAlertAction(title: String(localized: "Retirer du salon", bundle: L10n.bundle), style: .destructive) { [weak party] _ in party?.remove(member) })
        present(alert)
    }

    private func settings(_ party: WatchParty) -> UIMenu {
        let modes = PartyMode.allCases.map { mode in
            UIAction(title: mode.label, subtitle: mode.hint, state: mode == party.room.mode ? .on : .off) { [weak party] _ in party?.set(mode) }
        }
        let shared = party.room.controlMode == "democratic", isPublic = party.room.isPublic == true, chat = party.room.chatEnabled != false
        return UIMenu(title: String(localized: "Paramètres du salon", bundle: L10n.bundle), image: UIImage(systemName: "slider.horizontal.3"), children: [
            UIMenu(title: String(localized: "Mode", bundle: L10n.bundle), options: .displayInline, children: modes),
            UIAction(title: String(localized: "Tout le monde commande", bundle: L10n.bundle), state: shared ? .on : .off) { [weak party] _ in party?.share(control: !shared) },
            UIAction(title: String(localized: "Visible dans les salons publics", bundle: L10n.bundle), state: isPublic ? .on : .off) { [weak party] _ in party?.setPublic(!isPublic) },
            UIAction(title: String(localized: "Chat ouvert", bundle: L10n.bundle), state: chat ? .on : .off) { [weak party] _ in party?.setChat(!chat) },
        ])
    }

    /// Le clavier du système, par-dessus la vidéo qui continue.
    private func write(to party: WatchParty?) {
        let alert = UIAlertController(title: String(localized: "Écrire un message", bundle: L10n.bundle), message: party.flatMap { lastMessages(of: $0) }, preferredStyle: .alert)
        alert.addTextField { $0.placeholder = String(localized: "Message", bundle: L10n.bundle) }
        alert.addAction(UIAlertAction(title: String(localized: "Envoyer", bundle: L10n.bundle), style: .default) { [weak alert, weak party] _ in
            party?.say(alert?.textFields?.first?.text ?? "")
        })
        alert.preferredAction = alert.actions.first
        alert.addAction(UIAlertAction(title: String(localized: "Annuler", bundle: L10n.bundle), style: .cancel))
        present(alert)
    }

    /// Quatre derniers messages, le plus récent contre le champ : à l'écran, un message s'efface après 8 s.
    private func lastMessages(of party: WatchParty) -> String? {
        let last = party.messages.filter { !$0.isSystem }.suffix(4)
        guard !last.isEmpty else { return nil }
        return last.map { m in
            let name = party.isMine(m) ? String(localized: "Toi", bundle: L10n.bundle) : m.senderNickname
            return "\(name) : " + (m.text.count > 120 ? String(m.text.prefix(119)) + "…" : m.text)
        }.joined(separator: "\n")
    }

    private func present(_ alert: UIAlertController) {
        guard let vc = viewController else { return }
        Task {
            // Tant que le menu se ferme, tvOS ignore une nouvelle présentation.
            for _ in 0..<20 {
                try? await Task.sleep(for: .milliseconds(150))
                if vc.presentedViewController == nil, vc.view.window != nil { break }
            }
            vc.present(alert, animated: true)
        }
    }
}

extension PlayerController {
    /// Salon privé pour le titre en cours, avec son invitation à l'écran.
    func openParty(_ mode: PartyMode) {
        guard !openingParty else { return }
        openingParty = true
        Task {
            defer { openingParty = false }
            do {
                try await model.createParty(self, name: model.partyName.isEmpty ? "Apple TV" : model.partyName, mode: mode, isPublic: false)
                model.partyPanel = true
            } catch {
                show(PartyProblem.text(error))
            }
        }
    }
}
