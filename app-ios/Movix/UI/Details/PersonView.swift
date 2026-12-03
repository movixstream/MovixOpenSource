import SwiftUI

struct PersonView: View {
  let personId: Int
  let initialName: String

  @EnvironmentObject private var container: AppContainer
  @State private var person: TmdbPerson?
  @State private var isLoading = true
  @State private var selectedItem: MediaItem?

  private let columns = [
    GridItem(.adaptive(minimum: 110, maximum: 150), spacing: 12)
  ]

  var body: some View {
    ScrollView {
      if isLoading && person == nil {
        ProgressView()
          .tint(MovixColors.red)
          .padding(.top, 120)
      } else if let person {
        VStack(alignment: .leading, spacing: 20) {
          HStack(alignment: .top, spacing: 16) {
            AsyncCachedImage(url: person.profileURL()) {
              MovixColors.panel
            }
            .frame(width: 96, height: 128)
            .clipShape(RoundedRectangle(cornerRadius: 12, style: .continuous))

            VStack(alignment: .leading, spacing: 6) {
              Text(person.name)
                .font(MovixFonts.display(22))
                .foregroundColor(MovixColors.text)

              if let birthday = person.birthday, !birthday.isEmpty {
                Text(birthday)
                  .font(MovixFonts.body(12.5))
                  .foregroundColor(MovixColors.muted)
              }
              if let place = person.placeOfBirth, !place.isEmpty {
                Text(place)
                  .font(MovixFonts.body(12.5))
                  .foregroundColor(MovixColors.muted)
              }
            }
          }
          .padding(.horizontal, 16)

          if let bio = person.biography, !bio.isEmpty {
            Text(bio)
              .font(MovixFonts.body(13.5))
              .foregroundColor(MovixColors.soft)
              .padding(.horizontal, 16)
          }

          let credits = uniqueCredits(person.combinedCredits?.cast ?? [])
          if !credits.isEmpty {
            Text("Filmographie")
              .font(MovixFonts.display(18, extraBold: false))
              .foregroundColor(MovixColors.text)
              .padding(.horizontal, 16)

            LazyVGrid(columns: columns, spacing: 16) {
              ForEach(credits, id: \.key) { item in
                Button {
                  selectedItem = item
                } label: {
                  PosterCard(item: item, width: 112)
                }
                .buttonStyle(.plain)
              }
            }
            .padding(.horizontal, 16)
          }
        }
        .padding(.vertical, 16)
      }
    }
    .background(MovixColors.ink.ignoresSafeArea())
    .navigationTitle(person?.name ?? initialName)
    .navigationBarTitleDisplayMode(.inline)
    .background(
      NavigationLink(
        isActive: Binding(
          get: { selectedItem != nil },
          set: { if !$0 { selectedItem = nil } }
        ),
        destination: {
          if let item = selectedItem {
            DetailsView(item: item)
          }
        },
        label: { EmptyView() }
      )
      .hidden()
    )
    .task(id: personId) {
      isLoading = true
      person = try? await container.tmdb.person(id: personId)
      isLoading = false
    }
  }

  private func uniqueCredits(_ raw: [TmdbPersonCredit]) -> [MediaItem] {
    var seen = Set<String>()
    return raw
      .sorted { ($0.popularity ?? 0) > ($1.popularity ?? 0) }
      .compactMap { $0.toMediaItem() }
      .filter { seen.insert($0.key).inserted }
  }
}
