import SwiftUI
import UIKit

/// Suggestion montrée sous le clavier (recherche récente, titre proposé…).
struct SearchSuggestion: Hashable {
    /// Rendu par `onSuggestion` quand elle est choisie.
    var id: String
    var title: String
    /// Symbole SF.
    var icon: String
}

/// Écran de recherche du système (clavier en ligne, dictée Siri) autour de
/// résultats SwiftUI. Contrairement à `.searchable`, son clavier fait partie
/// du contenu : → depuis le rail l'atteint.
struct SystemSearch<Results: View>: UIViewControllerRepresentable {
    @Binding var text: String
    let prompt: String
    var suggestions: [SearchSuggestion] = []
    var onSuggestion: (SearchSuggestion) -> Void = { _ in }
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
        context.coordinator.search = search
        context.coordinator.show(suggestions)
        context.coordinator.onSuggestion = onSuggestion
        return container
    }

    func updateUIViewController(_ container: UISearchContainerViewController, context: Context) {
        context.coordinator.text = $text
        context.coordinator.onSuggestion = onSuggestion
        context.coordinator.host?.rootView = AnyView(results())
        // Texte changé par l'écran (suggestion choisie) : le champ le reprend.
        let bar = container.searchController.searchBar
        if (bar.text ?? "") != text { bar.text = text }
        context.coordinator.show(suggestions)
    }

    final class Coordinator: NSObject, UISearchResultsUpdating {
        var text: Binding<String>
        var host: UIHostingController<AnyView>?
        weak var search: UISearchController?
        var onSuggestion: (SearchSuggestion) -> Void = { _ in }
        private var shown: [SearchSuggestion] = []

        init(text: Binding<String>) {
            self.text = text
        }

        // Sans lui, Xcode 26.3 plante en optimisant le `deinit` implicite.
        deinit {}

        /// Met la liste à jour, seulement si elle a changé ou si le système l'a
        /// retirée (il la vide à chaque frappe) : la redonner à l'identique
        /// ferait sauter le focus sous le clavier.
        func show(_ suggestions: [SearchSuggestion]) {
            guard let search else { return }
            let current = search.searchSuggestions?.count ?? 0
            guard suggestions != shown || current != suggestions.count else { return }
            shown = suggestions
            search.searchSuggestions = suggestions.isEmpty ? nil : suggestions.map { s in
                let item = UISearchSuggestionItem(localizedSuggestion: s.title, localizedDescription: nil,
                                                  iconImage: UIImage(systemName: s.icon))
                item.representedObject = s.id
                return item
            }
        }

        func updateSearchResults(for searchController: UISearchController) {
            let typed = searchController.searchBar.text ?? ""
            if typed != text.wrappedValue { text.wrappedValue = typed }
        }

        func updateSearchResults(for searchController: UISearchController, selecting searchSuggestion: any UISearchSuggestion) {
            guard let id = searchSuggestion.representedObject as? String,
                  let picked = shown.first(where: { $0.id == id }) else { return }
            // Le système a retiré la liste : la prochaine mise à jour la redonnera.
            shown = []
            onSuggestion(picked)
        }
    }
}
