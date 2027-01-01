import SwiftUI

/// « WatchParty » : entrer dans un salon par son code, ou dans un salon public.
struct PartiesScreen: View {
    @Environment(AppModel.self) private var model
    @Environment(Router.self) private var router
    @State private var name = ""
    @State private var code = ""
    @State private var rooms: [PublicParty]?
    @State private var failed = false
    @State private var joining: String?
    @State private var problem: String?
    /// Salon du code tapé.
    @State private var info: PartyInfo?

    private var trimmedName: String { name.trimmingCharacters(in: .whitespaces) }

    var body: some View {
        if model.accounts.ageLimit == nil {
            MessageView(
                title: "Restriction d'âge inconnue",
                message: "Le serveur Movix ne répond pas : la restriction d'âge de ce profil ne peut pas être vérifiée, rien n'est affiché.",
                action: "Réessayer"
            ) { Task { _ = await model.accounts.resolveAgeLimit() } }
        } else if model.accounts.ageLimit != 0 {
            MessageView(title: "Pas pour ce profil", message: "WatchParty réunit des inconnus : elle est masquée pour les profils limités.",
                        action: "Retour") { router.show(.home) }
        } else {
            layout
        }
    }

    private var layout: some View {
        ScrollView(.vertical) {
            VStack(alignment: .leading, spacing: Theme.Layout.tabsGap) {
                VStack(alignment: .leading, spacing: Theme.Layout.titleGap) {
                    ScreenTitle(text: Text(verbatim: "WatchParty"))
                    Text("Regarde à plusieurs, chacun chez soi : la lecture reste commune, avec l'appli comme avec le site. Pour ouvrir un salon, lance un film ou un épisode, puis « Regarder ensemble » dans la barre de lecture.")
                        .font(Theme.body(28))
                        .foregroundStyle(Theme.textMuted)
                        .frame(maxWidth: 1300, alignment: .leading)
                }
                entry
                publicRooms
            }
            .padding(.leading, Theme.Layout.contentLeading)
            .padding(.trailing, Theme.Layout.pageTrailing)
            .padding(.vertical, 72)
            .frame(maxWidth: .infinity, alignment: .leading)
        }
        .scrollClipDisabled()
        .claimRootFocus(on: 0)
        .task {
            if name.isEmpty { name = model.partyName }
            // Relue pendant que l'écran est ouvert, comme sur le site.
            while !Task.isCancelled {
                await load()
                try? await Task.sleep(for: .seconds(30))
            }
        }
    }

    private var entry: some View {
        VStack(alignment: .leading, spacing: 24) {
            HStack(spacing: 24) {
                InputField(label: String(localized: "Code du salon", bundle: L10n.bundle), text: $code, capitals: .allCharacters, first: true)
                    .frame(width: 560, height: 92)
                InputField(label: String(localized: "Ton nom", bundle: L10n.bundle), text: $name)
                    .frame(width: 560, height: 92)
                Button { join(PartyTicket.code(in: code)) } label: {
                    if joining != nil, joining == PartyTicket.code(in: code) { ProgressView() } else { Text("Rejoindre") }
                }
                .buttonStyle(PillButtonStyle())
                // Toujours atteignable : ce qui manque est dit à l'appui.
            }
            .focusSection()
            .onChange(of: name) { if name.count > WatchParty.longestName { name = String(name.prefix(WatchParty.longestName)) } }
            .task(id: PartyTicket.code(in: code)) {
                (info, problem) = (nil, nil)
                guard let code = PartyTicket.code(in: code) else { return }
                try? await Task.sleep(for: .milliseconds(300))
                guard !Task.isCancelled else { return }
                // Une panne ne se dit qu'à l'appui sur « Rejoindre ».
                do { info = try await model.accounts.api.partyInfo(code: code) } catch AccountError.http(404) {
                    if !Task.isCancelled { problem = PartyProblem.text(AccountError.http(404)) }
                } catch {}
            }
            if let info {
                HStack(spacing: 14) {
                    Text(verbatim: info.title).foregroundStyle(Theme.text).lineLimit(1)
                    Text(info.participantCount >= info.maxParticipants ? "Complet" : "\(info.participantCount) sur \(info.maxParticipants)").foregroundStyle(Theme.textMuted)
                }
                .font(Theme.body(28))
                .accessibilityElement(children: .combine)
            }
            if let problem { Text(verbatim: problem).font(Theme.body(26)).foregroundStyle(Theme.error) }
        }
    }

    private var publicRooms: some View {
        VStack(alignment: .leading, spacing: 28) {
            Text("Salons publics").font(Theme.display(38)).foregroundStyle(Theme.text)
            if let rooms, !rooms.isEmpty {
                LazyVGrid(columns: Array(repeating: GridItem(.fixed(500), spacing: 40, alignment: .top), count: 3), alignment: .leading, spacing: 44) {
                    ForEach(rooms) { room in
                        Button { join(room.code) } label: { RoomCard(room: room, joining: joining == room.code) }
                            .buttonStyle(CardButtonStyle())
                    }
                }
                .focusSection()
            } else if rooms != nil {
                Text("Aucun salon public en ce moment.").font(Theme.body(28)).foregroundStyle(Theme.textMuted)
            } else if failed {
                LoadFailure("Salons injoignables", movix: true) { Task { await load() } }
            } else {
                Waiting()
            }
        }
    }

    private func load() async {
        failed = false
        do { rooms = try await model.accounts.api.publicParties() } catch { if !Task.isCancelled, rooms == nil { failed = true } }
    }

    private func join(_ code: String?) {
        guard joining == nil else { return }
        guard let code else { return problem = String(localized: "Le code du salon a 6 caractères.", bundle: L10n.bundle) }
        guard !trimmedName.isEmpty else { return problem = String(localized: "Choisis d'abord le nom que verront les autres.", bundle: L10n.bundle) }
        joining = code
        problem = nil
        Task {
            do {
                let target = try await model.joinParty(code: code, name: trimmedName)
                joining = nil
                router.play(target)
            } catch {
                joining = nil
                problem = PartyProblem.text(error)
            }
        }
    }
}

private struct RoomCard: View {
    let room: PublicParty
    let joining: Bool
    @Environment(\.cardState) private var state

    var body: some View {
        VStack(alignment: .leading, spacing: 12) {
            Text(verbatim: room.title)
                .font(Theme.body(30, weight: .semibold))
                .foregroundStyle(Theme.text)
                .lineLimit(2, reservesSpace: true)
            HStack(spacing: 14) {
                if joining { ProgressView() } else { Image(systemName: "person.2.fill").foregroundStyle(Theme.accent).accessibilityHidden(true) }
                Text(room.isFull ? "Complet" : "\(room.participantCount) sur \(room.maxParticipants)")
                if let s = room.seasonNumber, let e = room.episodeNumber { Text("S\(s) É\(e)") }
            }
            .font(Theme.body(24))
            .foregroundStyle(Theme.textMuted)
        }
        .multilineTextAlignment(.leading)
        .padding(28)
        .frame(width: 500, alignment: .leading)
        .background(RoundedRectangle(cornerRadius: Theme.Layout.cornerRadius).fill(Theme.surface))
        .cardFocusEffect(state)
        .accessibilityElement(children: .combine)
    }
}
