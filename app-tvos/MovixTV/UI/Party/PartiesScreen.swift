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
    @FocusState private var codeFocused: Bool

    private var trimmedName: String { name.trimmingCharacters(in: .whitespaces) }

    var body: some View {
        ZStack {
            Theme.background.ignoresSafeArea()
            ScrollView(.vertical) {
                VStack(alignment: .leading, spacing: 56) {
                    VStack(alignment: .leading, spacing: 20) {
                        ScreenTitle(text: Text(verbatim: "WatchParty"))
                        Text("Regarde à plusieurs, chacun chez soi : la lecture reste commune, avec l'appli comme avec le site. Pour ouvrir un salon, lance un film ou un épisode, puis « Regarder ensemble » dans la barre de lecture.")
                            .font(Theme.body(28))
                            .foregroundStyle(Theme.textMuted)
                            .frame(maxWidth: 1300, alignment: .leading)
                    }
                    entry
                    publicRooms
                }
                .padding(.leading, 120)
                .padding(.trailing, 80)
                .padding(.vertical, 72)
                .frame(maxWidth: .infinity, alignment: .leading)
            }
            .scrollClipDisabled()
        }
        .ignoresSafeArea()
        .toolbar(.hidden, for: .navigationBar)
        .task {
            if name.isEmpty { name = model.partyName }
            await Task.yield()
            codeFocused = true
            await load()
        }
    }

    private var entry: some View {
        VStack(alignment: .leading, spacing: 24) {
            HStack(spacing: 32) {
                TextField("Code du salon", text: $code)
                    .textInputAutocapitalization(.characters)
                    .autocorrectionDisabled()
                    .focused($codeFocused)
                    .accessibilityLabel(Text("Code du salon"))
                    .frame(width: 520)
                TextField("Ton nom", text: $name)
                    .autocorrectionDisabled()
                    .accessibilityLabel(Text("Ton nom"))
                    .frame(width: 520)
                Button { join(PartyTicket.code(in: code)) } label: {
                    if joining != nil, joining == PartyTicket.code(in: code) { ProgressView() } else { Text("Rejoindre") }
                }
                .buttonStyle(PillButtonStyle())
                // Toujours atteignable : ce qui manque est dit à l'appui.
            }
            .focusSection()
            if let problem { Text(verbatim: problem).font(Theme.body(26)).foregroundStyle(Theme.accent) }
        }
    }

    private var publicRooms: some View {
        VStack(alignment: .leading, spacing: 24) {
            Text("Salons publics").font(Theme.display(38)).foregroundStyle(Theme.text)
            if let rooms, !rooms.isEmpty {
                LazyVGrid(columns: Array(repeating: GridItem(.fixed(540), spacing: 32, alignment: .top), count: 3), alignment: .leading, spacing: 32) {
                    ForEach(rooms) { room in
                        Button { join(room.code) } label: { RoomCard(room: room, joining: joining == room.code) }
                            .buttonStyle(CardButtonStyle())
                    }
                }
                .focusSection()
            } else if rooms != nil {
                Text("Aucun salon public en ce moment.").font(Theme.body(28)).foregroundStyle(Theme.textMuted)
            } else if failed {
                Button { Task { await load() } } label: { Text("Salons injoignables. Réessayer") }.buttonStyle(PillButtonStyle())
            } else {
                ProgressView()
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
        .frame(width: 540, alignment: .leading)
        .background(RoundedRectangle(cornerRadius: Theme.Layout.cornerRadius).fill(Theme.surface))
        .cardFocusEffect(state)
        .accessibilityElement(children: .combine)
    }
}
