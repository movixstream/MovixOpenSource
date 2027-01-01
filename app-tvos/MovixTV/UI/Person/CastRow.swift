import SwiftUI

/// Rangée de personnes (distribution d'une fiche, recherche) : OK ouvre la filmographie.
struct CastRow: View {
    var title: LocalizedStringKey = "Distribution"
    let cast: [CastMember]
    @Environment(Router.self) private var router

    var body: some View {
        VStack(alignment: .leading, spacing: Theme.Layout.rowTitleSpacing) {
            RowTitle(text: Text(title))
                .padding(.leading, -Theme.Layout.contentLeading)
            ScrollView(.horizontal) {
                LazyHStack(alignment: .top, spacing: 36) {
                    ForEach(unique, id: \.id) { person in
                        Button { router.open(person) } label: { CastCard(person: person) }
                            .buttonStyle(CardButtonStyle())
                    }
                }
                .padding(.vertical, 20)
            }
            .scrollClipDisabled()
        }
        .focusSection()
    }

    /// Une personne créditée deux fois (deux rôles) n'apparaît qu'une fois.
    private var unique: [CastMember] {
        var seen = Set<Int>()
        return cast.filter { $0.id > 0 && seen.insert($0.id).inserted }
    }
}

/// Photo ronde, nom et personnage.
struct CastCard: View {
    let person: CastMember
    static let photo: CGFloat = 192
    @Environment(\.cardState) private var state

    var body: some View {
        VStack(spacing: 16) {
            PersonPhoto(name: person.name, path: person.profilePath, size: Self.photo)
                .scaleEffect(state.pressed ? 0.95 : (state.focused ? 1.08 : 1))
                .overlay(Circle().stroke(Theme.text, lineWidth: state.focused ? 4 : 0).scaleEffect(state.focused ? 1.08 : 1))
                .animation(.spring(response: 0.25, dampingFraction: 0.7), value: state)
            VStack(spacing: 4) {
                Text(verbatim: person.name)
                    .font(Theme.body(24, weight: .semibold))
                    .foregroundStyle(state.focused ? Theme.text : Theme.text.opacity(0.85))
                    .lineLimit(2)
                if let character = person.character {
                    Text(verbatim: character)
                        .font(Theme.body(22))
                        .foregroundStyle(Theme.textMuted)
                        .lineLimit(1)
                }
            }
            .multilineTextAlignment(.center)
            .frame(width: Self.photo + 32)
            .offset(y: state.focused ? 8 : 0)
            .animation(.easeOut(duration: 0.15), value: state.focused)
        }
        .accessibilityElement(children: .combine)
    }
}

/// Photo ronde d'une personne, ses initiales à défaut.
struct PersonPhoto: View {
    let name: String
    let path: String?
    let size: CGFloat
    /// Grande taille d'image (en-tête de la filmographie).
    var large = false

    var body: some View {
        ZStack {
            Circle().fill(Theme.surface)
            if let url = large ? TmdbImage.portrait(path) : TmdbImage.profile(path) {
                RemoteImage(url: url, maxPixel: Int(size * 2), placeholder: .clear)
            } else {
                Text(verbatim: initials)
                    .font(Theme.display(size * 0.32))
                    .foregroundStyle(Theme.textMuted)
            }
        }
        .frame(width: size, height: size)
        .clipShape(Circle())
    }

    private var initials: String {
        name.split(separator: " ").compactMap { $0.first.map { String($0).uppercased() } }.prefix(2).joined()
    }
}
