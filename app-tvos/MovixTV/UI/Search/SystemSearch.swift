import SwiftUI
import UIKit

/// Écran de recherche du système (clavier en ligne, dictée Siri) autour de
/// résultats SwiftUI. Contrairement à `.searchable`, son clavier fait partie
/// du contenu : → depuis le rail l'atteint.
struct SystemSearch<Results: View>: UIViewControllerRepresentable {
    @Binding var text: String
    let prompt: String
    @ViewBuilder var results: () -> Results

    func makeCoordinator() -> Coordinator {
        Coordinator(text: $text)
    }

    func makeUIViewController(context: Context) -> UISearchContainerViewController {
        let host = UIHostingController(rootView: AnyView(results()))
        host.view.backgroundColor = .clear
        let search = UISearchController(searchResultsController: host)
        search.searchResultsUpdater = context.coordinator
        search.obscuresBackgroundDuringPresentation = false
        search.searchBar.placeholder = prompt
        search.searchBar.text = text
        let container = UISearchContainerViewController(searchController: search)
        container.view.backgroundColor = .clear
        context.coordinator.host = host
        return container
    }

    func updateUIViewController(_ container: UISearchContainerViewController, context: Context) {
        context.coordinator.text = $text
        context.coordinator.host?.rootView = AnyView(results())
    }

    final class Coordinator: NSObject, UISearchResultsUpdating {
        var text: Binding<String>
        var host: UIHostingController<AnyView>?

        init(text: Binding<String>) {
            self.text = text
        }

        func updateSearchResults(for searchController: UISearchController) {
            let typed = searchController.searchBar.text ?? ""
            if typed != text.wrappedValue { text.wrappedValue = typed }
        }
    }
}
