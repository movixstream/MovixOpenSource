import SwiftUI

extension TitleRequest.Status {
    var label: LocalizedStringKey {
        switch self {
        case .pending: "En attente"
        case .searching: "En recherche"
        case .added: "Ajouté"
        case .rejected: "Refusé"
        case .notFound: "Introuvable"
        case .tooRecent: "Trop récent"
        }
    }

    var icon: String {
        switch self {
        case .pending: "clock"
        case .searching: "magnifyingglass"
        case .added: "checkmark"
        case .rejected: "xmark"
        case .notFound: "questionmark"
        case .tooRecent: "hourglass"
        }
    }

    /// Fond, texte et bord : les couleurs du site (`src/components/ui/badge.tsx`).
    var colors: (fill: Color, text: Color, border: Color) {
        switch self {
        case .pending: (Color(hex: 0x451A03), Color(hex: 0xFDE68A), Color(hex: 0xF59E0B))
        case .searching: (Color(hex: 0x172554), Color(hex: 0xBFDBFE), Color(hex: 0x3B82F6))
        case .added: (Color(hex: 0x052E16), Color(hex: 0xBBF7D0), Color(hex: 0x22C55E))
        case .rejected: (Color(hex: 0x450A0A), Color(hex: 0xFECACA), Color(hex: 0xEF4444))
        case .notFound, .tooRecent: (Color(hex: 0x431407), Color(hex: 0xFED7AA), Color(hex: 0xF97316))
        }
    }
}

struct StatusBadge: View {
    let status: TitleRequest.Status
    var size: CGFloat = 12

    var body: some View {
        HStack(spacing: size / 3) {
            Image(systemName: status.icon).font(.system(size: size * 0.84, weight: .bold))
            Text(status.label).lineLimit(1)
        }
        .font(Theme.body(size, weight: .semibold))
        .foregroundStyle(status.colors.text)
        .padding(.horizontal, size * 0.7)
        .padding(.vertical, size * 0.2)
        .background(Capsule().fill(status.colors.fill.opacity(0.8)))
        .overlay(Capsule().strokeBorder(status.colors.border.opacity(0.3), lineWidth: 2))
    }
}
