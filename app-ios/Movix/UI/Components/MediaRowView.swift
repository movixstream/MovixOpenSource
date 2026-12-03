import SwiftUI

struct MediaRowView: View {
  let row: CatalogRow
  let onSelect: (MediaItem) -> Void
  let onSeeAll: (RowSpec) -> Void

  var body: some View {
    VStack(alignment: .leading, spacing: 10) {
      HStack {
        Text(row.spec.title)
          .font(MovixFonts.display(18, extraBold: false))
          .foregroundColor(MovixColors.text)

        Spacer()

        if row.spec.collection {
          Button {
            onSeeAll(row.spec)
          } label: {
            HStack(spacing: 3) {
              Text("Voir plus")
              Image(systemName: "chevron.right")
                .font(.system(size: 11, weight: .semibold))
            }
            .font(MovixFonts.body(12.5, weight: .semibold))
            .foregroundColor(MovixColors.muted)
          }
        }
      }
      .padding(.horizontal, 16)

      ScrollView(.horizontal, showsIndicators: false) {
        LazyHStack(spacing: 12) {
          ForEach(Array(row.items.enumerated()), id: \.element.key) { idx, item in
            Button {
              onSelect(item)
            } label: {
              PosterCard(
                item: item,
                rank: row.spec.layout == .rank ? idx + 1 : nil
              )
            }
            .buttonStyle(.plain)
          }
        }
        .padding(.horizontal, 16)
      }
    }
  }
}
