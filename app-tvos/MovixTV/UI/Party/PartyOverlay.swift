import SwiftUI

/// Salon en cours, par-dessus la vidéo : invitation, réactions, derniers messages.
/// Rien n'y prend le focus : tout se commande dans la barre de lecture.
struct PartyOverlay: View {
    let controller: PlayerController
    @Environment(AppModel.self) private var model
    /// Messages arrivés depuis peu.
    @State private var recent: [PartyMessage] = []

    /// Ce dont dépend le menu « Regarder ensemble ».
    private struct MenuState: Equatable {
        var party: ObjectIdentifier?
        var room: [String] = []
        var coHosts: [String] = []
        var requests: [String] = []
        var guided = false
        var lost = false
    }

    var body: some View {
        ZStack {
            if let party = model.party {
                notices(party)
                if let member = named(party) { target(member) }
                if model.partyPanel { PartyInvitation(party: party, host: model.accounts.siteHost).transition(.move(edge: .trailing).combined(with: .opacity)) }
            }
        }
        .animation(.easeOut(duration: 0.25), value: recent)
        .animation(.easeOut(duration: 0.25), value: model.partyPanel)
        .animation(.easeOut(duration: 0.25), value: model.party?.reactions)
        .allowsHitTesting(false)
        .onChange(of: menuState, initial: true) { controller.refreshControls() }
        .onChange(of: model.party?.messages ?? []) { old, new in announce(old, new) }
        .onChange(of: model.party?.members.count ?? 0) { old, new in
            // Quelqu'un est venu : l'invitation a servi.
            if new > old, new > 1 { model.partyPanel = false }
        }
        .onChange(of: model.party?.status) { _, status in
            guard case .ended(let ending) = status else { return }
            controller.show(ending.text)
            let dropped = ending == .dropped ? model.party : nil
            model.leaveParty()
            model.partyLost = dropped
        }
        .task(id: model.partyLost.map { ObjectIdentifier($0) }) {
            guard model.partyLost != nil else { return }
            try? await Task.sleep(for: .seconds(60))
            if !Task.isCancelled { model.partyLost = nil }
        }
        // Le salon perdu passait un autre titre.
        .onChange(of: controller.target.request) { old, new in
            if !old.sameTitle(as: new) { model.partyLost = nil }
        }
        .onDisappear { model.partyLost = nil }
        // Une invitation oubliée ne reste pas sur l'image.
        .task(id: model.partyPanel) {
            guard model.partyPanel else { return }
            try? await Task.sleep(for: .seconds(90))
            if !Task.isCancelled { model.partyPanel = false }
        }
    }

    private var menuState: MenuState {
        guard let party = model.party else { return MenuState(lost: model.partyLost != nil) }
        return MenuState(party: ObjectIdentifier(party),
                         room: [party.room.syncMode, party.room.controlMode, "\(party.room.isPublic == true)\(party.room.chatEnabled != false)\(party.room.maxParticipants ?? 0)\(party.room.hostId ?? "")",
                                "\(party.isHost)\(party.canControl)\(party.asked)\(model.partyPanel)\(party.gap != nil)\(party.skippable.first?.id ?? "")\(party.waitingFor.count > 1)\(party.voting)\(party.canCancelPause)"].map { $0 ?? "" }
                             + party.members.map(\.id),
                         // À part : une demande acceptée passe d'une liste à l'autre.
                         coHosts: party.room.coHosts ?? [], requests: party.requests.map(\.id),
                         guided: controller.guided)
    }

    private func announce(_ old: [PartyMessage], _ new: [PartyMessage]) {
        guard let party = model.party else { return recent = [] }
        // Seul dans le salon, il n'y a que sa propre arrivée à lire.
        guard party.members.count > 1 else { return }
        let known = Set(old.map(\.id))
        // L'historique du salon arrive d'un coup : seul ce qui vient d'être dit s'affiche.
        let fresh = new.filter { !known.contains($0.id) && !party.isMine($0) && party.serverNow - $0.timestamp < 20_000 }
        guard !fresh.isEmpty else { return }
        recent = Array((recent + fresh).sorted { $0.timestamp < $1.timestamp }.suffix(4))
        Task {
            try? await Task.sleep(for: .seconds(8))
            recent.removeAll { message in fresh.contains { $0.id == message.id } }
        }
    }

    private func notices(_ party: WatchParty) -> some View {
        PlayerNotices {
            if let notice = controller.notice { PlayerNotice(Text(verbatim: notice)) }
            if party.status == .reconnecting { PlayerNotice(Text("Connexion au salon perdue, nouvel essai…")) }
            if party.skipped, party.room.mode == .synchro { PlayerNotice(Text("Le salon ne t'attend plus : ton lecteur se recale sur les autres.")) }
            if party.awaiting { PlayerNotice(Text("En attente du salon")) }
            if let gap = party.gap {
                let text = PartySync.gapText(Double(gap))
                PlayerNotice(gap > 0 ? Text("Tu es à \(text) du salon (en retard)") : Text("Tu es à \(text) du salon (en avance)"))
            }
            if let vote = party.vote, party.voteLeft > 0 {
                PlayerNotice(Text("\(vote.nickname) demande une pause de \(PartySync.gapText(Double(vote.seconds))) · encore \(party.voteLeft) s"))
            }
            if party.pauseLeft > 0 { PlayerNotice(Text("Pause : reprise dans \(PartySync.gapText(Double(party.pauseLeft)))")) }
            if party.resumeIn > 0 { PlayerNotice(Text("Reprise dans \(party.resumeIn) s")) }
            if party.waitedFor { PlayerNotice(Text("Le salon attend que ta vidéo charge…")) } else if !party.waitingFor.isEmpty { PlayerNotice(Text("Le salon attend \(L10n.names(party.waitingFor.map(\.nickname), in: model.language.resolved))")) }
            ForEach(party.reactions) { PlayerNotice(Text(verbatim: "\($0.emoji)  \($0.nickname)")) }
            if party.isHost, let request = party.requests.first { PlayerNotice(Text("\(request.nickname) demande les commandes")) }
            ForEach(recent) { message in
                PlayerNotice(Text(line(message)))
            }
        }
    }

    /// Qui « Ne plus attendre » vise, quand le salon attend plusieurs personnes. tvOS cache ce bouton sous sa barre de lecture : le nom aussi.
    private func named(_ party: WatchParty) -> PartyMember? {
        party.waitingFor.count > 1 && !party.voting && !party.canCancelPause && party.gap == nil && !controller.barVisible ? party.skippable.first : nil
    }

    /// Juste au-dessus du bouton du lecteur, en bas à droite.
    private func target(_ member: PartyMember) -> some View {
        PlayerNotice(Text(verbatim: member.nickname))
            .frame(maxWidth: 900, alignment: .trailing)
            .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .bottomTrailing)
            .padding(.bottom, 99)
    }

    private func line(_ message: PartyMessage) -> AttributedString {
        let shown = PartyMessage.plain(model.language.resolved == .en ? message.textEn ?? message.text : message.text)
        var text = AttributedString(shown), name = AttributedString(message.senderNickname + "  ")
        text.foregroundColor = message.isSystem ? Theme.textMuted : Theme.text
        name.foregroundColor = Theme.accent
        return message.isSystem ? text : name + text
    }
}

/// Code du salon, et QR à scanner pour le rejoindre depuis un téléphone.
private struct PartyInvitation: View {
    let party: WatchParty
    let host: String?

    var body: some View {
        VStack(spacing: 24) {
            Text("Regarder ensemble").font(Theme.display(34)).foregroundStyle(Theme.text)
            QRCodeView(text: SiteLink.page("watchparty/join/\(party.ticket.roomCode)", host: host).absoluteString)
                .padding(24)
                .frame(width: 300, height: 300)
                .background(Theme.text, in: RoundedRectangle(cornerRadius: 24))
            Text(verbatim: party.ticket.roomCode)
                .font(Theme.display(60, extraBold: true))
                .tracking(5)
                .lineLimit(1)
                .minimumScaleFactor(0.7)
                .foregroundStyle(Theme.text)
                .accessibilityLabel(Text("Code du salon"))
                .accessibilityValue(Text(verbatim: party.ticket.roomCode))
            Text("Scanne ce code, ou entre-le dans WatchParty sur le site ou l'appli.")
                .font(Theme.body(24))
                .foregroundStyle(Theme.textMuted)
                .multilineTextAlignment(.center)
        }
        .padding(36)
        .frame(width: 440)
        .background(.black.opacity(0.85), in: RoundedRectangle(cornerRadius: 36))
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topTrailing)
        .padding(.trailing, 96)
        .padding(.top, 80)
        .ignoresSafeArea()
    }
}
