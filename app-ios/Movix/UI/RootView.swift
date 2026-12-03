import SwiftUI

enum MainTab: Hashable {
  case home
  case browse
  case search
  case library
  case settings
}

struct RootView: View {
  @EnvironmentObject private var container: AppContainer
  @State private var selectedTab: MainTab = .home
  @State private var browseSection: CatalogSection = .movies

  var body: some View {
    TabView(selection: $selectedTab) {
      NavigationView {
        CatalogPageView(
          section: .home,
          onOpenSettings: { selectedTab = .settings }
        )
        .navigationBarTitleDisplayMode(.inline)
        .toolbar {
          ToolbarItem(placement: .principal) {
            MovixMarkView(size: 22)
          }
          ToolbarItem(placement: .navigationBarTrailing) {
            Button {
              selectedTab = .search
            } label: {
              Image(systemName: "magnifyingglass")
                .foregroundColor(MovixColors.text)
            }
          }
        }
      }
      .navigationViewStyle(.stack)
      .tabItem {
        Label("Accueil", systemImage: "house.fill")
      }
      .tag(MainTab.home)

      NavigationView {
        VStack(spacing: 0) {
          Picker("Catégorie", selection: $browseSection) {
            Text("Films").tag(CatalogSection.movies)
            Text("Séries").tag(CatalogSection.series)
            Text("Animés").tag(CatalogSection.anime)
          }
          .pickerStyle(.segmented)
          .padding(.horizontal, 16)
          .padding(.vertical, 8)
          .background(MovixColors.ink)

          CatalogPageView(
            section: browseSection,
            onOpenSettings: { selectedTab = .settings }
          )
        }
        .navigationTitle(browseSection.rawValue)
        .navigationBarTitleDisplayMode(.inline)
      }
      .navigationViewStyle(.stack)
      .tabItem {
        Label("Explorer", systemImage: "film.stack")
      }
      .tag(MainTab.browse)

      NavigationView {
        SearchView()
      }
      .navigationViewStyle(.stack)
      .tabItem {
        Label("Recherche", systemImage: "magnifyingglass")
      }
      .tag(MainTab.search)

      NavigationView {
        WatchlistView()
      }
      .navigationViewStyle(.stack)
      .tabItem {
        Label("Ma liste", systemImage: "bookmark.fill")
      }
      .tag(MainTab.library)

      NavigationView {
        SettingsView()
      }
      .navigationViewStyle(.stack)
      .tabItem {
        Label("Réglages", systemImage: "gearshape.fill")
      }
      .tag(MainTab.settings)
    }
    .tint(MovixColors.red)
    .fullScreenCover(item: $container.activePlayRequest) { request in
      PlayerView(request: request, container: container)
    }
  }
}
