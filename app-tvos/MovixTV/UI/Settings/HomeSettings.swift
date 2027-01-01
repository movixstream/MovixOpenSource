import SwiftUI

/// Couleur d'accent : crochets du focus, progression de lecture, repères du menu.
struct AccentSettingsView: View {
    @Environment(AppModel.self) private var model
    @FocusState private var focused: AccentColor?

    var body: some View {
        VStack(alignment: .leading, spacing: 24) {
            HStack(spacing: 20) {
                ForEach(AccentColor.allCases, id: \.self) { accent in
                    Button { model.setAccent(accent) } label: { Text(accent.label) }
                        .buttonStyle(SwatchButtonStyle(color: accent.color, ink: accent == .yellow ? Theme.background : .white, selected: model.accent == accent))
                        .accessibilityLabel(Text(accent.label))
                        .focused($focused, equals: accent)
                }
            }
            .focusSection()
            // Nom de la couleur sous le focus, sinon celui de la couleur choisie.
            Text((focused ?? model.accent).label)
                .font(Theme.body(27, weight: .semibold))
                .foregroundStyle(Theme.text)
                .accessibilityHidden(true)
        }
    }
}

/// Rangées de l'accueil : OK affiche ou cache une rangée, les flèches changent sa place.
struct HomeRowsSettingsView: View {
    @Environment(AppModel.self) private var model

    private var registry: RowRegistry { model.registry }
    private var order: [String] { registry.homeOrder(model.homeRows) }
    /// Même règle que l'écran d'accueil ; une rangée de Noël reste cochée le reste de l'année.
    private var visible: Set<String> { Set(registry.homeRows(model.homeRows, month: nil).map(\.id)) }

    var body: some View {
        let order = order
        let visible = visible
        let titles = Dictionary(registry.homeChoices.map { ($0.id, $0.name) }, uniquingKeysWith: { first, _ in first })
        // Paresseuse : dessinées d'un coup, les rangées figent l'écran et ↓ saute une section.
        LazyVStack(alignment: .leading, spacing: 16) {
            SettingsHeading(title: "Rangées de l'accueil", detail: "OK affiche ou cache une rangée ; ▲ et ▼ changent sa place.").padding(.bottom, 8)
            ForEach(Array(order.enumerated()), id: \.element) { index, id in
                let shown = visible.contains(id)
                HStack(spacing: 12) {
                    SettingsToggle(title: titles[id] ?? Text(verbatim: id), isOn: shown,
                                   width: SettingsLayout.width - 2 * 84) {
                        var next = visible
                        if shown { next.remove(id) } else { next.insert(id) }
                        // Un accueil vide n'existe pas : la dernière rangée reste.
                        guard !next.isEmpty else { return }
                        save(order, next)
                    }
                    SettingsArrow(icon: "chevron.up", label: "Monter", enabled: index > 0) {
                        save(moved(order, from: index, to: index - 1), visible)
                    }
                    SettingsArrow(icon: "chevron.down", label: "Descendre", enabled: index < order.count - 1) {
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
}

/// Menu de gauche : cacher les entrées dont on ne se sert pas. Réglages reste toujours là.
struct RailSettingsView: View {
    @Environment(AppModel.self) private var model
    @State private var refused = false

    var body: some View {
        VStack(alignment: .leading, spacing: 16) {
            ForEach(Section.hideable, id: \.self) { section in
                let shown = !model.railHidden.contains(section)
                SettingsToggle(title: Text(section.label), icon: section.icon, isOn: shown) {
                    var next = model.railHidden
                    if shown { next.insert(section) } else { next.remove(section) }
                    refused = !model.setRailHidden(next)
                }
            }
            if refused {
                Text("Il faut garder au moins une entrée.")
                    .font(Theme.body(27))
                    .foregroundStyle(Theme.error)
            }
        }
    }
}
