import SwiftUI

/// Couleur d'accent : crochets du focus, progression de lecture, repères du menu.
struct AccentSettingsView: View {
    @Environment(AppModel.self) private var model

    var body: some View {
        VStack(alignment: .leading, spacing: 16) {
            Text("Crochets du focus, progression de lecture et repères du menu.")
                .font(Theme.body(24))
                .foregroundStyle(Theme.textMuted)
            LazyVGrid(columns: [GridItem(.adaptive(minimum: 300), spacing: 16, alignment: .leading)], alignment: .leading, spacing: 16) {
                ForEach(AccentColor.allCases, id: \.self) { accent in
                    Button { model.setAccent(accent) } label: {
                        HStack(spacing: 14) {
                            Circle()
                                .fill(accent.color)
                                .frame(width: 28, height: 28)
                                .overlay {
                                    if model.accent == accent {
                                        Image(systemName: "checkmark")
                                            .font(.system(size: 16, weight: .bold))
                                            .foregroundStyle(.white)
                                    }
                                }
                            Text(accent.label)
                        }
                    }
                    .buttonStyle(PillButtonStyle(selected: model.accent == accent))
                }
            }
            .focusSection()
        }
    }
}

/// Rangées de l'accueil : OK affiche ou cache une rangée, les flèches changent sa place.
struct HomeRowsSettingsView: View {
    @Environment(AppModel.self) private var model

    private var registry: RowRegistry { model.registry }
    private var order: [String] { registry.homeOrder(model.homeRows) }
    /// Ce que l'accueil affiche vraiment (même règle que l'écran d'accueil).
    private var visible: Set<String> { Set(registry.homeRows(model.homeRows).map(\.id)) }

    var body: some View {
        let order = order
        let visible = visible
        let titles = Dictionary(registry.homeChoices.map { ($0.id, $0.title) }, uniquingKeysWith: { first, _ in first })
        // Paresseuse : dessinées d'un coup, les rangées figent l'écran et ↓ saute une section.
        LazyVStack(alignment: .leading, spacing: 12) {
            Text("OK affiche ou cache une rangée ; les flèches changent sa place.")
                .font(Theme.body(24))
                .foregroundStyle(Theme.textMuted)
            ForEach(Array(order.enumerated()), id: \.element) { index, id in
                let shown = visible.contains(id)
                HStack(spacing: 16) {
                    Button {
                        var next = visible
                        if shown { next.remove(id) } else { next.insert(id) }
                        // Un accueil vide n'existe pas : la dernière rangée reste.
                        guard !next.isEmpty else { return }
                        save(order, next)
                    } label: {
                        HStack(spacing: 18) {
                            Image(systemName: shown ? "eye" : "eye.slash")
                                .frame(width: 40)
                            Text(verbatim: titles[id] ?? id)
                                .lineLimit(1)
                            Spacer(minLength: 24)
                            if !shown {
                                Text("Cachée")
                                    .font(Theme.body(24))
                                    .opacity(0.7)
                            }
                        }
                        .frame(width: 720, alignment: .leading)
                        .opacity(shown ? 1 : 0.6)
                    }
                    .buttonStyle(PillButtonStyle(selected: shown))

                    arrow("chevron.up", label: "Monter", enabled: index > 0) {
                        save(moved(order, from: index, to: index - 1), visible)
                    }
                    arrow("chevron.down", label: "Descendre", enabled: index < order.count - 1) {
                        save(moved(order, from: index, to: index + 1), visible)
                    }
                }
                .focusSection()
            }
            Button { model.setHomeRows(nil) } label: { Text("Rétablir l'ordre par défaut") }
                .buttonStyle(PillButtonStyle())
                .padding(.top, 12)
        }
    }

    private func save(_ order: [String], _ visible: Set<String>) {
        model.setHomeRows(RowRegistry.customRows(order: order, visible: visible))
    }

    private func moved(_ order: [String], from: Int, to: Int) -> [String] {
        var next = order
        next.insert(next.remove(at: from), at: to)
        return next
    }

    private func arrow(_ icon: String, label: LocalizedStringKey, enabled: Bool, action: @escaping () -> Void) -> some View {
        Button(action: action) {
            Image(systemName: icon)
                .accessibilityLabel(Text(label))
        }
        .buttonStyle(PillButtonStyle())
        .disabled(!enabled)
        .opacity(enabled ? 1 : 0.3)
    }
}

/// Menu de gauche : cacher les entrées dont on ne se sert pas. Réglages reste toujours là.
struct RailSettingsView: View {
    @Environment(AppModel.self) private var model
    @State private var refused = false

    var body: some View {
        VStack(alignment: .leading, spacing: 16) {
            Text("Cache les entrées dont tu ne te sers pas. Réglages reste toujours là.")
                .font(Theme.body(24))
                .foregroundStyle(Theme.textMuted)
            VStack(alignment: .leading, spacing: 12) {
                ForEach(Section.hideable, id: \.self) { section in
                    let shown = !model.railHidden.contains(section)
                    Button {
                        var next = model.railHidden
                        if shown { next.insert(section) } else { next.remove(section) }
                        refused = !model.setRailHidden(next)
                    } label: {
                        HStack(spacing: 14) {
                            Image(systemName: section.icon)
                            Text(section.label)
                        }
                        .opacity(shown ? 1 : 0.5)
                    }
                    .buttonStyle(PillButtonStyle(selected: shown))
                }
            }
            .focusSection()
            if refused {
                Text("Il faut garder au moins une entrée.")
                    .font(Theme.body(24))
                    .foregroundStyle(Theme.accent)
            }
        }
    }
}
