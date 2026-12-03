import SwiftUI

@main
struct MovixApp: App {
  @StateObject private var container = AppContainer()

  init() {
    let tabAppearance = UITabBarAppearance()
    tabAppearance.configureWithOpaqueBackground()
    tabAppearance.backgroundColor = UIColor(MovixColors.ink)
    UITabBar.appearance().standardAppearance = tabAppearance
    if #available(iOS 15.0, *) {
      UITabBar.appearance().scrollEdgeAppearance = tabAppearance
    }

    let navAppearance = UINavigationBarAppearance()
    navAppearance.configureWithOpaqueBackground()
    navAppearance.backgroundColor = UIColor(MovixColors.ink)
    navAppearance.titleTextAttributes = [.foregroundColor: UIColor(MovixColors.text)]
    navAppearance.largeTitleTextAttributes = [.foregroundColor: UIColor(MovixColors.text)]
    UINavigationBar.appearance().standardAppearance = navAppearance
    UINavigationBar.appearance().scrollEdgeAppearance = navAppearance
  }

  var body: some Scene {
    WindowGroup {
      RootView()
        .environmentObject(container)
        .environmentObject(container.library)
        .preferredColorScheme(.dark)
    }
  }
}
