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

    var color: Color {
        switch self {
        case .added: .green
        case .searching: .orange
        case .rejected: Theme.accent
        case .pending, .notFound, .tooRecent: Theme.textMuted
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
        .foregroundStyle(status.color)
    }
}
