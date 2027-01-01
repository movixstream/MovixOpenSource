import SwiftUI

/// Choix de l'avatar, comme le sélecteur du site : une plateforme en haut
/// (« Netflix », « Classiques »), ses séries en rangées dessous, qui suivent la plateforme visée. OK choisit,
/// Retour (géré par « Qui regarde ? ») garde l'avatar d'avant. À l'ouverture,
/// le focus est sur l'avatar actuel s'il est dans le catalogue.
struct AvatarPicker: View {
    let current: String?
    let siteHost: String?
    let onPick: (String) -> Void

    private let groups = AvatarCatalog.groups
    @State private var group: Int
    @FocusState private var focus: Spot?
    @FocusState private var pill: Int?
    /// Le focus n'est posé qu'à l'ouverture : changer de plateforme le laisse sur les plateformes.
    @State private var placed = false

    /// Un avatar à sa place : le même chemin peut être dans deux séries.
    private struct Spot: Hashable {
        let category: Int
        let path: String
    }

    init(current: String?, siteHost: String?, onPick: @escaping (String) -> Void) {
        self.current = current
        self.siteHost = siteHost
        self.onPick = onPick
        _group = State(initialValue: AvatarCatalog.locate(current)?.group ?? 0)
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 28) {
            VStack(alignment: .leading, spacing: 8) {
                Text("Choisis un avatar")
                    .font(Theme.display(56, extraBold: true))
                    .foregroundStyle(Theme.text)
                Text("OK choisit l'avatar, Retour garde celui d'avant. Haut et Bas changent de série.")
                    .font(Theme.body(26))
                    .foregroundStyle(Theme.textMuted)
            }
            .padding(.leading, Theme.Layout.pageLeading)
            .padding(.trailing, Theme.Layout.pageTrailing)

            if groups.isEmpty {
                Text("Aucun avatar disponible.")
                    .font(Theme.body(28))
                    .foregroundStyle(Theme.textMuted)
                    .padding(.leading, Theme.Layout.pageLeading)
                    .padding(.trailing, Theme.Layout.pageTrailing)
            } else {
                platforms
                rows
            }
        }
        .padding(.top, 60)
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
    }

    private var platforms: some View {
        ScrollView(.horizontal) {
            HStack(spacing: Theme.Layout.choiceSpacing) {
                ForEach(groups.indices, id: \.self) { index in
                    Button { group = index } label: {
                        if groups[index].name == AvatarCatalog.classics {
                            Text("Classiques")
                        } else {
                            Text(verbatim: groups[index].name)
                        }
                    }
                    .buttonStyle(PillButtonStyle(selected: index == group, compact: true))
                    .focused($pill, equals: index)
                }
            }
            .padding(.leading, Theme.Layout.pageLeading)
            .padding(.trailing, Theme.Layout.pageTrailing)
            .padding(.vertical, 12)
        }
        .scrollClipDisabled()
        .focusSection()
        // En remontant des rangées, le focus retrouve la plateforme ouverte, pas la plus proche.
        .defaultFocus($pill, group, priority: .userInitiated)
        .onChange(of: pill) { old, new in
            guard let new, new != group else { return }
            if old == nil { pill = group }
        }
        // Un court repos : passer vite sur les pastilles ne refait pas les rangées à chaque fois.
        .task(id: pill) {
            guard let pill, pill != group, (try? await Task.sleep(for: .milliseconds(140))) != nil else { return }
            group = pill
        }
    }

    private var rows: some View {
        ScrollViewReader { proxy in
            ScrollView(.vertical) {
                LazyVStack(alignment: .leading, spacing: 36) {
                    ForEach(Array(groups[group].categories.enumerated()), id: \.offset) { index, category in
                        VStack(alignment: .leading, spacing: 16) {
                            Text(verbatim: category.name)
                                .font(Theme.body(28, weight: .semibold))
                                .foregroundStyle(Theme.text)
                                .padding(.leading, Theme.Layout.pageLeading)
                                .padding(.trailing, Theme.Layout.pageTrailing)
                            ScrollView(.horizontal) {
                                HStack(spacing: 32) {
                                    ForEach(category.avatars, id: \.self) { path in
                                        Button { onPick(path) } label: {
                                            AvatarTile(path: path, siteHost: siteHost, isCurrent: path == current)
                                        }
                                        .buttonStyle(CardButtonStyle())
                                        .focused($focus, equals: Spot(category: index, path: path))
                                        .id(Spot(category: index, path: path))
                                    }
                                }
                                .padding(.leading, Theme.Layout.pageLeading)
                                .padding(.trailing, Theme.Layout.pageTrailing)
                                .padding(.vertical, 16)
                            }
                            .scrollClipDisabled()
                        }
                        .id(index)
                        .focusSection()
                    }
                }
                .padding(.bottom, 80)
            }
            // Autre plateforme : rangées refaites, défilement au début.
            .id(group)
            .onAppear {
                guard !placed else { return }
                placed = true
                focusCurrent(proxy)
            }
        }
    }

    /// L'avatar actuel, s'il est dans la plateforme montrée ; sinon le premier.
    private func focusCurrent(_ proxy: ScrollViewProxy) {
        let categories = groups[group].categories
        let target: Spot
        if let spot = AvatarCatalog.locate(current), spot.group == group, let current {
            target = Spot(category: spot.category, path: current)
        } else if let first = categories.first?.avatars.first {
            target = Spot(category: 0, path: first)
        } else {
            return
        }
        Task { @MainActor in
            proxy.scrollTo(target.category, anchor: .center)
            proxy.scrollTo(target, anchor: .center)
            focus = target
        }
    }
}

/// Un avatar du catalogue, rond ; une pastille marque celui du profil.
private struct AvatarTile: View {
    let path: String
    let siteHost: String?
    let isCurrent: Bool
    @Environment(\.cardState) private var state

    private static let size: CGFloat = 150

    var body: some View {
        ZStack {
            Circle().fill(Theme.surface)
            if let url = ProfileAvatar.url(path, siteHost: siteHost) {
                RemoteImage(url: url, maxPixel: Int(Self.size * 2), placeholder: .clear)
                    .clipShape(Circle())
            }
        }
        .frame(width: Self.size, height: Self.size)
        .overlay(alignment: .bottomTrailing) {
            if isCurrent {
                Image(systemName: "checkmark")
                    .font(.system(size: 20, weight: .bold))
                    .foregroundStyle(Theme.text)
                    .frame(width: 40, height: 40)
                    .background(Circle().fill(Theme.accent))
                    .overlay(Circle().stroke(Theme.background, lineWidth: 4))
            }
        }
        .cardFocusEffect(state, scale: 1.1)
        .accessibilityLabel(Text(verbatim: (path as NSString).lastPathComponent))
    }
}
