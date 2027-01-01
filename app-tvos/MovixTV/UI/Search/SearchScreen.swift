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
    /// Au-dessus des films, seulement s'il y en a.
    @State private var sagas: [Saga] = []
    @State private var people: [CastMember] = []
    /// Titres connus des derniers résultats, d'où viennent les titres proposés.
    @State private var known: [MediaItem] = []
    /// Résultats masqués par la restriction d'âge du profil.
    @State private var hidden = 0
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
                if status == .failed {
                    LoadFailure("Recherche impossible") { Task { await search() } }
                } else if status != .done || (results.isEmpty && !hasRows) {
                    Text(message)
                        .font(Theme.body(30))
                        .foregroundStyle(Theme.textMuted)
                        .padding(.top, 40)
                }
                if !sagas.isEmpty { sagaRow }
                if !people.isEmpty { CastRow(title: "Personnes", cast: people) }
                if hasRows, !results.isEmpty { rowTitle("Films et séries") }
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
        .onChange(of: model.catalogRevision) { clear() }
        .task(id: scope) { recent = SearchHistory.recent(scope: scope) }
        // Un résultat ouvert : la recherche rejoint l'historique.
        .onChange(of: router.path.count) { old, new in
            guard new > old, router.section == .search, SearchHistory.searchable(query) != nil else { return }
            recent = SearchHistory.push(recent, query)
            SearchHistory.save(recent, scope: scope)
        }
    }

    private var hasRows: Bool { !sagas.isEmpty || !people.isEmpty }

    private var sagaRow: some View {
        VStack(alignment: .leading, spacing: 24) {
            rowTitle("Sagas")
            HStack(alignment: .top, spacing: Theme.Layout.rowSpacing) {
                ForEach(sagas) { SagaButton(saga: $0) }
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .focusSection()
    }

    /// La grille a déjà la marge du contenu.
    private func rowTitle(_ title: LocalizedStringKey) -> some View {
        RowTitle(text: Text(title)).padding(.leading, -Theme.Layout.contentLeading)
    }

    private func clear() {
        results = []
        known = []
        sagas = []
        people = []
    }

    /// Historique propre au profil relié (comme les préférences de lecture).
    private var scope: String? { PlaybackSettings.scope(model.accounts.account) }

    /// Sous le clavier : les recherches récentes tant que rien n'est tapé, puis
    /// les titres connus qui complètent le texte.
    private var suggestions: [SearchSuggestion] {
        guard SearchHistory.searchable(query) != nil else {
            guard !recent.isEmpty else { return [] }
            return recent.map { SearchSuggestion(id: "recent:\($0)", title: $0, icon: "clock.arrow.circlepath") }
                + [SearchSuggestion(id: Self.clearHistory, title: String(localized: "Tout effacer", bundle: L10n.bundle),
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
        case .done: hidden > 0 ? "Aucun résultat pour « \(query) » avec la restriction d'âge de ce profil." : "Aucun résultat pour « \(query) »."
        case .missingKey: "Ajoute ta clé TMDB dans les paramètres pour chercher."
        case .failed: "Recherche impossible"
        }
    }

    private func job(_ person: TmdbPersonHit) -> String? {
        switch Found.job(department: person.department, gender: person.gender) {
        case .actress: String(localized: "Actrice", bundle: L10n.bundle)
        case .actor: String(localized: "Acteur", bundle: L10n.bundle)
        case .directing: String(localized: "Réalisation", bundle: L10n.bundle)
        case nil: nil
        }
    }

    private func search() async {
        let text = query.trimmingCharacters(in: .whitespacesAndNewlines)
        guard text.count >= 2 else {
            clear()
            status = .idle
            return
        }
        // Saisie lettre par lettre : on attend une courte pause avant d'interroger TMDB.
        try? await Task.sleep(for: .milliseconds(350))
        guard !Task.isCancelled else { return }
        status = .searching
        do {
            // Tout arrive ensemble : une rangée ajoutée après coup pousserait les films sous la télécommande.
            let catalog = model.catalog
            async let foundSagas = Catalog.within(Found.timeout) { try await catalog.searchSagas(text) }
            async let foundPeople = Catalog.within(Found.timeout) { try await catalog.searchPeople(text) }
            let found = try await catalog.searchResults(text)
            let (newSagas, newPeople) = await (foundSagas ?? [], foundPeople ?? [])
            guard !Task.isCancelled else { return }
            results = found.items
            known = found.known
            hidden = found.hidden
            sagas = newSagas
            people = newPeople.map { CastMember(id: $0.id, name: $0.name ?? "", character: job($0), profilePath: $0.profilePath) }
            status = .done
        } catch {
            guard !Task.isCancelled else { return }
            // Les résultats du texte d'avant ne valent pas pour celui-ci.
            clear()
            if case TmdbError.missingKey = error { status = .missingKey } else { status = .failed }
        }
    }
}
