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
        var guided = false
    }

    var body: some View {
        ZStack {
            if let party = model.party {
                notices(party)
                if model.partyPanel { PartyInvitation(party: party, host: model.accounts.siteHost).transition(.move(edge: .trailing).combined(with: .opacity)) }
            }
        }
        .animation(.easeOut(duration: 0.25), value: recent)
        .animation(.easeOut(duration: 0.25), value: model.partyPanel)
        .animation(.easeOut(duration: 0.25), value: model.party?.reaction)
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
            model.leaveParty()
        }
        // Une invitation oubliée ne reste pas sur l'image.
        .task(id: model.partyPanel) {
            guard model.partyPanel else { return }
            try? await Task.sleep(for: .seconds(90))
            if !Task.isCancelled { model.partyPanel = false }
        }
    }

    private var menuState: MenuState {
        guard let party = model.party else { return MenuState() }
        return MenuState(party: ObjectIdentifier(party),
                         room: [party.room.syncMode, party.room.controlMode, "\(party.room.isPublic == true)\(party.room.chatEnabled != false)",
                                "\(party.isHost)\(party.canControl)\(party.asked)\(model.partyPanel)"].map { $0 ?? "" }
                             + party.members.map(\.id) + party.requests.map(\.id),
                         guided: controller.guided)
    }

    private func announce(_ old: [PartyMessage], _ new: [PartyMessage]) {
        guard let party = model.party else { return recent = [] }
        // Seul dans le salon, il n'y a que sa propre arrivée à lire.
        guard party.members.count > 1 else { return }
        let known = Set(old.map(\.id))
        // L'historique du salon arrive d'un coup : seul ce qui vient d'être dit s'affiche.
        let fresh = new.filter { !known.contains($0.id) && !party.isMine($0) && Date.now.timeIntervalSince1970 - $0.timestamp / 1000 < 20 }
        guard !fresh.isEmpty else { return }
        recent = Array((recent + fresh).suffix(4))
        Task {
            try? await Task.sleep(for: .seconds(8))
            recent.removeAll { message in fresh.contains { $0.id == message.id } }
        }
    }

    private func notices(_ party: WatchParty) -> some View {
        VStack(alignment: .leading, spacing: 16) {
            if party.status == .reconnecting { pill(Text("Connexion au salon perdue, nouvel essai…")) }
            if !party.waitingFor.isEmpty { pill(Text("Le salon attend \(party.waitingFor.formatted(.list(type: .and).locale(model.language.locale)))")) }
            if let reaction = party.reaction { pill(Text(verbatim: "\(reaction.emoji)  \(reaction.nickname)")) }
            if party.isHost, let request = party.requests.first { pill(Text("\(request.nickname) demande les commandes")) }
            ForEach(recent) { message in
                pill(Text(line(message)))
            }
        }
        .frame(maxWidth: 900, alignment: .leading)
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
        .padding(.leading, 80)
        .padding(.top, 60)
    }

    private func line(_ message: PartyMessage) -> AttributedString {
        var text = AttributedString(message.text), name = AttributedString(message.senderNickname + "  ")
        text.foregroundColor = message.isSystem ? Theme.textMuted : Theme.text
        name.foregroundColor = Theme.accent
        return message.isSystem ? text : name + text
    }

    private func pill(_ text: Text) -> some View {
        text.font(Theme.body(26, weight: .medium))
            .foregroundStyle(Theme.text)
            .lineLimit(3)
            .padding(.horizontal, 28)
            .padding(.vertical, 16)
            .background(.black.opacity(0.75), in: RoundedRectangle(cornerRadius: 28))
            .transition(.opacity)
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
                .padding(20)
                .frame(width: 300, height: 300)
                .background(Theme.text, in: RoundedRectangle(cornerRadius: 24))
            Text(verbatim: party.ticket.roomCode)
                .font(.system(size: 56, weight: .bold, design: .monospaced))
                .foregroundStyle(Theme.text)
                .accessibilityLabel(Text("Code du salon"))
                .accessibilityValue(Text(verbatim: party.ticket.roomCode))
            Text("Scanne ce code, ou entre-le dans WatchParty sur le site ou l'appli.")
                .font(Theme.body(24))
                .foregroundStyle(Theme.textMuted)
                .multilineTextAlignment(.center)
        }
        .padding(32)
        .frame(width: 400)
        .background(.black.opacity(0.85), in: RoundedRectangle(cornerRadius: 36))
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topTrailing)
        .padding(.trailing, 80)
        .padding(.top, 60)
    }
}
