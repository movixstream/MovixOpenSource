import SwiftUI

/// Titres gardés : Ma liste, favoris, déjà vus et listes perso, le dernier ajouté d'abord.
struct LibraryScreen: View {
    enum Tab: Hashable {
        case shelf(Shelf)
        case list(String)
    }

    @Environment(AppModel.self) private var model
    @Environment(\.rootFocus) private var rootFocus
    @State private var tab: Tab = .shelf(.watchlist)
    /// Titres et affiches lus sur TMDB pour les entrées qui n'en ont pas (marques posées par le serveur).
    @State private var filled: [String: MediaItem] = [:]
    /// Titres visibles pour un profil limité.
    @State private var allowed: [MediaItem]?
    @State private var allowedKey: LoadKey?
    /// Première liste affichée : le focus lui est donné une fois, pas à chaque onglet.
    @State private var ready = false
    @State private var creating = false
    @State private var renaming = false
    @State private var deleting = false

    private struct LoadKey: Equatable {
        var revision: Int
        var keys: [String]
    }

    private var list: CustomList? {
        guard case .list(let id) = tab else { return nil }
        return model.customLists.first { $0.id == id }
    }

    private var stored: [MediaItem] {
        func item(_ id: Int, _ type: String, _ title: String, _ poster: String?) -> MediaItem? {
            MediaType(rawValue: type).map {
                MediaItem(id: id, type: $0, title: title, posterPath: poster, backdropPath: nil, overview: "", rating: nil, year: nil)
            }
        }
        var seen = Set<String>()
        let all = if case .shelf(let shelf) = tab {
            model.entries(shelf).compactMap { item($0.id, $0.type, $0.title, $0.poster_path) }
        } else {
            (list?.items ?? []).compactMap { item($0.id, $0.type, $0.title, $0.posterPath) }
        }
        return all.filter { seen.insert($0.key).inserted }.map { filled[$0.key] ?? $0 }
    }

    var body: some View {
        let all = stored
        let key = LoadKey(revision: model.catalogRevision, keys: all.map(\.key))
        // Sans restriction : la liste telle quelle, sans attendre.
        let items = model.accounts.ageLimit == 0 ? all : (allowedKey == key ? allowed : nil)
        PosterGrid(items: items ?? []) {
            header(empty: items?.isEmpty != false)
            if items == nil {
                ProgressView().frame(maxWidth: .infinity, minHeight: 400)
            } else if items?.isEmpty == true, sagas.isEmpty {
                Text(emptyMessage)
                    .font(Theme.body(30))
                    .foregroundStyle(Theme.textMuted)
                    .padding(.top, 40)
            }
        }
        .claimRootFocus(on: ready)
        .onChange(of: items == nil, initial: true) { if items != nil { ready = true } }
        .task(id: key) {
            await fill(all)
            guard model.accounts.ageLimit != 0 else { return }
            let found = await model.catalog.allowedOnly(all) { TitleRef(type: $0.type, id: $0.id) }
            guard !Task.isCancelled else { return }
            allowed = found
            allowedKey = key
        }
        .listNamePrompt("Nouvelle liste", isPresented: $creating) { name in
            let known = Set(model.customLists.map(\.id))
            model.createList(name)
            if let new = model.customLists.first(where: { !known.contains($0.id) }) { tab = .list(new.id) }
        }
        .listNamePrompt("Renommer la liste", isPresented: $renaming, name: list?.name ?? "") { name in
            if let list { model.renameList(list.id, name) }
        }
        .alert("Supprimer cette liste ?", isPresented: $deleting, presenting: list) { list in
            Button("Supprimer", role: .destructive) {
                tab = .shelf(.watchlist)
                model.deleteList(list.id)
            }
            Button("Annuler", role: .cancel) {}
        } message: { list in
            Text("« \(list.name) » sera supprimée, sur la télé comme sur le site.")
        }
    }

    /// Sagas rangées dans la liste ouverte ; leurs films sont filtrés à l'ouverture.
    private var sagas: [Saga] {
        guard model.accounts.ageLimit == 0 else { return [] }
        return switch tab {
        case .shelf(.watched): []
        case .shelf(let shelf): Library.sagas(model.store.values, shelf)
        case .list: (list?.items ?? []).filter { $0.type == "collection" }.map { Saga(id: $0.id, name: $0.title, posterPath: $0.posterPath) }
        }
    }

    // MARK: En-tête

    private func header(empty: Bool) -> some View {
        VStack(alignment: .leading, spacing: 32) {
            ScreenTitle(text: title(tab))
                .lineLimit(1)
            ScrollView(.horizontal) {
                HStack(spacing: 16) {
                    ForEach(Shelf.allCases, id: \.self) { shelf in
                        pill(.shelf(shelf)).prefersRootFocus(empty && tab == .shelf(shelf), in: rootFocus)
                    }
                    ForEach(model.customLists) { pill(.list($0.id)) }
                    Button { creating = true } label: { Label("Nouvelle liste", systemImage: "plus") }
                        .buttonStyle(PillButtonStyle(selected: false))
                }
                .padding(.vertical, 12)
            }
            .scrollClipDisabled()
            .focusSection()
            if !sagas.isEmpty {
                ScrollView(.horizontal) {
                    HStack(alignment: .top, spacing: Theme.Layout.rowSpacing) {
                        ForEach(sagas) { SagaButton(saga: $0) }
                    }
                    .padding(.vertical, 20)
                }
                .scrollClipDisabled()
                .focusSection()
            }
            if list != nil {
                HStack(spacing: 16) {
                    Button { renaming = true } label: { Label("Renommer", systemImage: "pencil") }
                    Button { deleting = true } label: { Label("Supprimer", systemImage: "trash") }
                }
                .buttonStyle(PillButtonStyle())
                .focusSection()
            }
        }
    }

    private func pill(_ value: Tab) -> some View {
        Button { tab = value } label: { title(value).lineLimit(1) }
            .buttonStyle(PillButtonStyle(selected: value == tab))
    }

    private func title(_ tab: Tab) -> Text {
        switch tab {
        case .shelf(.watchlist): Text("Ma liste")
        case .shelf(.favorites): Text("Favoris")
        case .shelf(.watched): Text("Déjà vus")
        case .list(let id): Text(verbatim: model.customLists.first { $0.id == id }?.name ?? "")
        }
    }

    private var emptyMessage: LocalizedStringKey {
        switch tab {
        case .shelf(.watchlist): "Ajoute un film ou une série depuis sa fiche avec le bouton « Ma liste »."
        case .shelf(.favorites): "Ajoute un favori depuis une fiche, avec le cœur."
        case .shelf(.watched): "Les films et les séries vus en entier arrivent ici."
        case .list: "Cette liste est vide. Ajoute un titre depuis sa fiche, avec le bouton « Listes »."
        }
    }

    /// Complète titres et affiches manquants, quelques fiches à la fois.
    private func fill(_ items: [MediaItem]) async {
        let missing = items.filter { $0.title.isEmpty || $0.posterPath == nil }
        for start in stride(from: 0, to: missing.count, by: 6) {
            let found = await withTaskGroup(of: MediaItem?.self) { group in
                for item in missing[start..<min(start + 6, missing.count)] {
                    group.addTask { [catalog = model.catalog] in try? await catalog.details(type: item.type, id: item.id).item }
                }
                var found: [MediaItem] = []
                for await item in group { if let item { found.append(item) } }
                return found
            }
            guard !Task.isCancelled else { return }
            for item in found { filled[item.key] = item }
        }
    }
}
