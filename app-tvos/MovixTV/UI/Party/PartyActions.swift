import SwiftUI

extension AppModel {
    /// Nom d'un salon ouvert sans profil ni nom choisi.
    static let partyFallbackName = "Apple TV"

    /// Nom proposé dans un salon : le dernier choisi, sinon celui du profil.
    var partyName: String {
        UserDefaults.standard.string(forKey: PartyName.key) ?? profileName
    }

    private var profileName: String { accounts.profiles.first { $0.id == accounts.account?.profileId }?.name ?? "" }

    /// Entre dans un salon ; rend le titre à lire.
    func joinParty(code: String, name: String) async throws -> PlayTarget {
        let api = accounts.api
        let ticket = try await api.joinParty(code: code, nickname: name, seat: PartySeat.last?.token)
        let room = try await api.partyRoom(ticket)
        guard let request = room.media.request else { throw PartyProblem.unknownTitle }
        try enter(WatchParty(ticket: ticket, room: room, leads: false, api: api, session: session), name: name)
        return PlayTarget(request: request, title: room.media.title)
    }

    /// Ouvre un salon pour ce que lit `controller`.
    func createParty(_ controller: PlayerController, name: String, mode: PartyMode, isPublic: Bool) async throws {
        let api = accounts.api
        let media = PartyShare.media(controller.target, sources: controller.sources, current: controller.current,
                                     position: controller.position, page: WatchParty.page(controller.target.request, host: accounts.siteHost))
        let ticket = try await api.createParty(nickname: name, media: media, mode: mode, isPublic: isPublic)
        let room = try await api.partyRoom(ticket)
        let made = WatchParty(ticket: ticket, room: room, leads: true, api: api, session: session)
        try enter(made, name: name)
        made.attach(controller)
        made.start()
        // Un serveur qui ne connaît pas le mode demandé ouvre le salon en Classique, sans le dire.
        if made.mode != mode {
            controller.show(String(localized: "Ce mode n'est pas disponible sur ce serveur : le salon est en Classique.", bundle: L10n.bundle))
        }
    }

    /// Salon perdu avec le réseau : y retourner, s'il existe encore.
    func retryParty(_ controller: PlayerController) {
        guard let lost = partyLost else { return }
        let made = WatchParty(ticket: lost.ticket, room: lost.room, leads: false, api: accounts.api, session: session, stays: true)
        do { try enter(made, name: lost.ticket.nickname) } catch { return controller.show(PartyProblem.text(error)) }
        made.attach(controller)
        made.start()
    }

    func leaveParty() {
        party?.leave()
        party = nil
        partyPanel = false
    }

    private func enter(_ next: WatchParty, name: String) throws {
        // Limite d'âge arrivée pendant l'attente du serveur.
        guard accounts.ageLimit == 0 else {
            next.leave()
            throw PartyProblem.limited
        }
        party?.leave()
        partyLost = nil
        next.siteHost = accounts.siteHost
        party = next
        // Seul un nom tapé se garde : celui du profil suit le profil.
        guard name != partyName, name != Self.partyFallbackName else { return }
        UserDefaults.standard.set(name, forKey: PartyName.key)
        settings.save(FollowedSettings(partyName: name))
    }
}

enum PartyProblem: Error {
    case unknownTitle, limited

    @MainActor static func text(_ error: Error) -> String {
        switch error {
        case PartyProblem.unknownTitle: String(localized: "Ce salon passe une vidéo que l'appli ne sait pas retrouver.", bundle: L10n.bundle)
        case PartyProblem.limited: WatchParty.Ending.limited.text
        case AccountError.http(404): String(localized: "Aucun salon avec ce code.", bundle: L10n.bundle)
        case AccountError.partyFull: String(localized: "Ce salon est complet.", bundle: L10n.bundle)
        case AccountError.http(429): String(localized: "Trop d'essais ou de salons ouverts. Réessaie dans quelques minutes.", bundle: L10n.bundle)
        case AccountError.http(503): String(localized: "Plus de place sur le serveur pour l'instant.", bundle: L10n.bundle)
        default: String(localized: "Salons injoignables. Réessaie plus tard.", bundle: L10n.bundle)
        }
    }
}

extension WatchParty.Ending {
    var text: String {
        switch self {
        case .removed: String(localized: "L'hôte t'a retiré du salon. La vidéo continue pour toi.", bundle: L10n.bundle)
        case .refused: String(localized: "Le salon est complet ou n'existe plus. La vidéo continue pour toi.", bundle: L10n.bundle)
        case .limited: String(localized: "Pas pour ce profil : tu as quitté le salon. La vidéo continue pour toi.", bundle: L10n.bundle)
        case .dropped: String(localized: "Connexion au salon perdue. La vidéo continue pour toi.", bundle: L10n.bundle)
        case .closed: String(localized: "Le salon a fermé. La vidéo continue pour toi.", bundle: L10n.bundle)
        }
    }
}

extension PartyMode {
    var label: String {
        switch self {
        case .fluid: String(localized: "Fluide", bundle: L10n.bundle)
        case .synchro: String(localized: "Synchro", bundle: L10n.bundle)
        case .classic: String(localized: "Classique", bundle: L10n.bundle)
        }
    }

    /// En quelques mots, pour les menus du lecteur de la télé, qui coupent le reste.
    var hint: String {
        switch self {
        case .fluid: String(localized: "N'attend personne", bundle: L10n.bundle)
        case .synchro: String(localized: "Attend les retardataires", bundle: L10n.bundle)
        case .classic: String(localized: "Suit l'hôte", bundle: L10n.bundle)
        }
    }
}
