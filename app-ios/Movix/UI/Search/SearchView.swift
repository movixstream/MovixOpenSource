import SwiftUI

struct SearchView: View {
  @EnvironmentObject private var container: AppContainer
  @State private var query = ""
  @State private var results: [MediaItem] = []
  @State private var isSearching = false
  @State private var errorMessage: String?
  @State private var selectedItem: MediaItem?

  private let columns = [
    GridItem(.adaptive(minimum: 110, maximum: 150), spacing: 12)
  ]

  var body: some View {
    ScrollView {
      VStack(alignment: .leading, spacing: 16) {
        HStack(spacing: 10) {
          Image(systemName: "magnifyingglass")
            .foregroundColor(MovixColors.muted)
          TextField("Films, séries, animés…", text: $query)
            .font(MovixFonts.body(15))
            .foregroundColor(MovixColors.text)
            .autocorrectionDisabled()
            .textInputAutocapitalization(.never)
          if !query.isEmpty {
            Button {
              query = ""
              results = []
            } label: {
              Image(systemName: "xmark.circle.fill")
                .foregroundColor(MovixColors.muted)
            }
          }
        }
        .padding(.horizontal, 14)
        .padding(.vertical, 11)
        .background(MovixColors.panel)
        .clipShape(RoundedRectangle(cornerRadius: 12, style: .continuous))
        .padding(.horizontal, 16)
        .padding(.top, 8)

        if isSearching {
          ProgressView()
            .tint(MovixColors.red)
            .frame(maxWidth: .infinity)
            .padding(.top, 40)
        } else if let errorMessage {
          Text(errorMessage)
            .font(MovixFonts.body(13.5))
            .foregroundColor(MovixColors.muted)
            .padding(.horizontal, 16)
        } else if query.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
          Text("Tape un titre pour rechercher sur TMDB.")
            .font(MovixFonts.body(14))
            .foregroundColor(MovixColors.muted)
            .frame(maxWidth: .infinity)
            .padding(.top, 80)
        } else if results.isEmpty {
          Text("Aucun résultat pour « \(query) ».")
            .font(MovixFonts.body(14))
            .foregroundColor(MovixColors.muted)
            .frame(maxWidth: .infinity)
            .padding(.top, 80)
        } else {
          LazyVGrid(columns: columns, spacing: 16) {
            ForEach(results, id: \.key) { item in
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
      .padding(.bottom, 32)
    }
    .background(MovixColors.ink.ignoresSafeArea())
    .navigationTitle("Recherche")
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
    .task(id: query) {
      let trimmed = query.trimmingCharacters(in: .whitespacesAndNewlines)
      guard !trimmed.isEmpty else {
        results = []
        errorMessage = nil
        return
      }
      try? await Task.sleep(nanoseconds: 350_000_000)
      if Task.isCancelled { return }
      isSearching = true
      errorMessage = nil
      do {
        results = try await container.tmdb.search(query: trimmed)
      } catch {
        errorMessage = error.localizedDescription
      }
      isSearching = false
    }
  }
}
