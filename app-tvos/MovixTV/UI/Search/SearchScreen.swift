import SwiftUI

/// Recherche avec le clavier du système (dictée Siri comprise).
struct SearchScreen: View {
    @Environment(AppModel.self) private var model
    #if DEBUG
    /// Développement : `MOVIX_QUERY=dune` remplit la recherche (tests à la télécommande).
    @State private var query = ProcessInfo.processInfo.environment["MOVIX_QUERY"] ?? ""
    #else
    @State private var query = ""
    #endif
    @State private var results: [MediaItem] = []
    /// Titres connus des derniers résultats, d'où viennent les titres proposés.
    @State private var known: [MediaItem] = []
    /// Recherches récentes du profil qui regarde, la plus récente d'abord.
    @State private var recent: [String] = []
    @State private var status: Status = .idle
    @Environment(Router.self) private var router

    private enum Status { case idle, searching, done, missingKey, failed }

    var body: some View {
        SystemSearch(text: $query, prompt: String(localized: "Films, séries, animés", bundle: L10n.bundle),
                     suggestions: suggestions, onSuggestion: pick) {
            // Hébergés par UIKit : l'environnement ne traverse pas, on le redonne.
            PosterGrid(items: results) {
                if status != .done || results.isEmpty {
                    Text(message)
                        .font(Theme.body(30))
                        .foregroundStyle(Theme.textMuted)
                        .padding(.top, 40)
                }
            }
            .environment(model)
            .environment(router)
            // Une demande de focus restée en attente irait à la première affiche : le clavier le garde.
            .environment(\.rootFocus, nil)
            .environment(\.locale, model.language.locale)
        }
        .ignoresSafeArea()
        // Autre profil (autre restriction d'âge) : la recherche est refaite pour lui.
        .task(id: "\(model.catalogRevision)|\(query)") { await search() }
        .onChange(of: model.catalogRevision) {
            results = []
            known = []
        }
        .task(id: scope) { recent = SearchHistory.recent(scope: scope) }
        // Un résultat ouvert : la recherche rejoint l'historique.
        .onChange(of: router.path.count) { old, new in
            guard new > old, router.section == .search, SearchHistory.searchable(query) != nil else { return }
            recent = SearchHistory.push(recent, query)
            SearchHistory.save(recent, scope: scope)
        }
    }

    /// Historique propre au profil relié (comme les préférences de lecture).
    private var scope: String? { PlaybackSettings.scope(model.accounts.account) }

    /// Sous le clavier : les recherches récentes tant que rien n'est tapé, puis
    /// les titres connus qui complètent le texte.
    private var suggestions: [SearchSuggestion] {
        guard SearchHistory.searchable(query) != nil else {
            guard !recent.isEmpty else { return [] }
            return recent.map { SearchSuggestion(id: "recent:\($0)", title: $0, icon: "clock.arrow.circlepath") }
                + [SearchSuggestion(id: Self.clearHistory, title: String(localized: "Effacer l'historique", bundle: L10n.bundle),
                                    icon: "trash")]
        }
        guard status == .done else { return [] }
        return SearchHistory.suggestions(query, titles: known.map(\.title))
            .map { SearchSuggestion(id: "title:\($0)", title: $0, icon: "magnifyingglass") }
    }

    private static let clearHistory = "clear"

    private func pick(_ suggestion: SearchSuggestion) {
        if suggestion.id == Self.clearHistory {
            recent = []
            SearchHistory.save([], scope: scope)
        } else {
            query = suggestion.title
        }
    }

    private var message: LocalizedStringKey {
        switch status {
        case .idle: "Tape ou dicte un titre."
        case .searching: "Recherche…"
        case .done: "Aucun résultat."
        case .missingKey: "Ajoute ta clé TMDB dans les réglages pour chercher."
        case .failed: "Recherche impossible. Vérifie la connexion."
        }
    }

    private func search() async {
        let text = query.trimmingCharacters(in: .whitespacesAndNewlines)
        guard text.count >= 2 else {
            results = []
            known = []
            status = .idle
            return
        }
        // Saisie lettre par lettre : on attend une courte pause avant d'interroger TMDB.
        try? await Task.sleep(for: .milliseconds(350))
        guard !Task.isCancelled else { return }
        status = .searching
        do {
            let found = try await model.catalog.searchResults(text)
            guard !Task.isCancelled else { return }
            results = found.items
            known = found.known
            status = .done
        } catch {
            guard !Task.isCancelled else { return }
            // Les résultats du texte d'avant ne valent pas pour celui-ci.
            results = []
            known = []
            if case TmdbError.missingKey = error { status = .missingKey } else { status = .failed }
        }
    }
}

/// Ma liste : films et séries ajoutés, le plus récent d'abord.
struct WatchlistScreen: View {
    @Environment(AppModel.self) private var model
    /// Titres de la liste visibles pour un profil limité.
    @State private var allowed: [MediaItem]?
    @State private var allowedRevision: Int?

    var body: some View {
        content
            .task(id: "\(model.catalogRevision)|\(all.map(\.key))") {
                guard model.accounts.ageLimit != 0 else { return }
                let revision = model.catalogRevision
                let found = await model.catalog.allowedOnly(all) { TitleRef(type: $0.type, id: $0.id) }
                guard !Task.isCancelled else { return }
                allowed = found
                allowedRevision = revision
            }
    }

    private var all: [MediaItem] {
        model.watchlist.map {
            MediaItem(id: $0.id, type: MediaType(rawValue: $0.type) ?? .movie, title: $0.title,
                      posterPath: $0.poster_path, backdropPath: nil, overview: "", rating: nil, year: nil)
        }
    }

    @ViewBuilder
    private var content: some View {
        // Sans restriction : la liste telle quelle, sans attendre.
        let checked = allowedRevision == model.catalogRevision ? allowed : nil
        let items = model.accounts.ageLimit == 0 ? all : (checked ?? [])
        if model.accounts.ageLimit != 0 && checked == nil {
            ProgressView().frame(maxWidth: .infinity, maxHeight: .infinity)
        } else if items.isEmpty {
            MessageView(title: "Ma liste est vide",
                        message: "Ajoute un film ou une série depuis sa fiche avec le bouton « Ma liste ».")
        } else {
            PosterGrid(items: items) {
                ScreenTitle(text: Text("Ma liste"))
            }
            .claimRootFocus(on: 0)
        }
    }
}
