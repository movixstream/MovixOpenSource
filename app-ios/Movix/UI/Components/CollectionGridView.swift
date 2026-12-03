import SwiftUI

struct CollectionGridView: View {
  let spec: RowSpec

  @EnvironmentObject private var container: AppContainer
  @State private var items: [MediaItem] = []
  @State private var page = 1
  @State private var totalPages = 1
  @State private var isLoading = false
  @State private var errorMessage: String?
  @State private var selectedItem: MediaItem?

  private let columns = [
    GridItem(.adaptive(minimum: 110, maximum: 150), spacing: 12)
  ]

  var body: some View {
    ScrollView {
      if let errorMessage, items.isEmpty {
        VStack(spacing: 12) {
          Text(errorMessage)
            .font(MovixFonts.body(14))
            .foregroundColor(MovixColors.muted)
            .multilineTextAlignment(.center)
          Button("Réessayer") {
            Task { await loadInitial() }
          }
          .foregroundColor(MovixColors.red)
        }
        .padding(32)
      } else {
        LazyVGrid(columns: columns, spacing: 16) {
          ForEach(items, id: \.key) { item in
            Button {
              selectedItem = item
            } label: {
              PosterCard(item: item, width: 112)
            }
            .buttonStyle(.plain)
            .onAppear {
              if item.key == items.last?.key {
                Task { await loadMore() }
              }
            }
          }
        }
        .padding(16)

        if isLoading {
          ProgressView()
            .tint(MovixColors.red)
            .padding()
        }
      }
    }
    .background(MovixColors.ink.ignoresSafeArea())
    .navigationTitle(spec.title)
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
    .task {
      if items.isEmpty {
        await loadInitial()
      }
    }
  }

  private func loadInitial() async {
    isLoading = true
    errorMessage = nil
    page = 1
    do {
      let result = try await container.catalog.loadPage(spec: spec, page: 1)
      items = result.items
      totalPages = result.totalPages
    } catch {
      errorMessage = error.localizedDescription
    }
    isLoading = false
  }

  private func loadMore() async {
    guard !isLoading, page < totalPages else { return }
    isLoading = true
    let nextPage = page + 1
    if let result = try? await container.catalog.loadPage(spec: spec, page: nextPage) {
      let existing = Set(items.map(\.key))
      let fresh = result.items.filter { !existing.contains($0.key) }
      items.append(contentsOf: fresh)
      page = nextPage
      totalPages = result.totalPages
    }
    isLoading = false
  }
}
