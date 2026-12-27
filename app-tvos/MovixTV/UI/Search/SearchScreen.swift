import SwiftUI

/// Recherche avec le clavier du système (dictée Siri comprise).
struct SearchScreen: View {
    @Environment(AppModel.self) private var model
    @State private var query = ""
    @State private var results: [MediaItem] = []
    @State private var status: Status = .idle
    @Environment(Router.self) private var router

    private enum Status { case idle, searching, done, missingKey, failed }

    var body: some View {
        PosterGrid(items: results) {
            if status != .done || results.isEmpty {
                Text(message)
                    .font(Theme.body(30))
                    .foregroundStyle(Theme.textMuted)
                    .padding(.top, 40)
            }
        }
        .searchable(text: $query, prompt: Text("Films, séries, animés"))
        .task { await router.lockRail(for: .milliseconds(600)) }
        .task(id: query) { await search() }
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
            status = .idle
            return
        }
        // Saisie lettre par lettre : on attend une courte pause avant d'interroger TMDB.
        try? await Task.sleep(for: .milliseconds(350))
        guard !Task.isCancelled else { return }
        status = .searching
        do {
            let found = try await model.catalog.search(text)
            guard !Task.isCancelled else { return }
            results = found
            status = .done
        } catch TmdbError.missingKey {
            status = .missingKey
        } catch is CancellationError {
        } catch {
            if !Task.isCancelled { status = .failed }
        }
    }
}

/// Ma liste : films et séries ajoutés, le plus récent d'abord.
struct WatchlistScreen: View {
    @Environment(AppModel.self) private var model

    var body: some View {
        let items = model.watchlist.map {
            MediaItem(id: $0.id, type: MediaType(rawValue: $0.type) ?? .movie, title: $0.title,
                      posterPath: $0.poster_path, backdropPath: nil, overview: "", rating: nil, year: nil)
        }
        if items.isEmpty {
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
