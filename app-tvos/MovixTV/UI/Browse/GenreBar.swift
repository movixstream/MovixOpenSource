import SwiftUI

/// Pastilles de genres au-dessus de la bannière. `nil` : « Tout », les rangées habituelles.
struct GenreBar: View {
    static let height: CGFloat = 112

    let page: BrowsePage
    @Binding var genre: Int?

    var body: some View {
        ScrollView(.horizontal) {
            HStack(spacing: Theme.Layout.choiceSpacing) {
                chip(nil, "Tout")
                ForEach(GenrePages.genres(page), id: \.self) { id in
                    if let name = GenreNames.all[id] { chip(id, LocalizedStringKey(name.key)) }
                }
            }
            .padding(.leading, Theme.Layout.contentLeading)
            .padding(.trailing, Theme.Layout.pageTrailing)
            .padding(.vertical, 12)
        }
        .scrollClipDisabled()
        .padding(.top, 28)
        .frame(height: Self.height, alignment: .top)
        // Voile : les pastilles restent lisibles sur une image claire.
        .background(LinearGradient(colors: [Theme.background.opacity(0.78), Theme.background.opacity(0)], startPoint: .top, endPoint: .bottom))
        .focusSection()
    }

    private func chip(_ id: Int?, _ name: LocalizedStringKey) -> some View {
        Button { genre = id } label: { Text(name) }
            .buttonStyle(PillButtonStyle(selected: genre == id, compact: true))
    }
}
