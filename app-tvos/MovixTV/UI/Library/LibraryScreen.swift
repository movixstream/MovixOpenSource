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
    @State private var creating = false
    @State private var renaming = false
    @State private var deleting = false
    @FocusState private var focusedShelf: Shelf?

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
        PosterGrid(items: items ?? [], sagas: items == nil ? [] : sagas, tabbed: true) {
            header
            if items == nil {
                Waiting()
            } else if items?.isEmpty == true, sagas.isEmpty {
                Text(all.isEmpty ? emptyMessage : "Les titres de ta liste ne sont pas disponibles pour ce profil.")
                    .font(Theme.body(30))
                    .foregroundStyle(Theme.textMuted)
                    .padding(.top, 40)
            }
        }
        .claimRootFocus(on: 0)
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
        .dialog("Supprimer cette liste ?",
                message: "« \(list?.name ?? "") » sera supprimée partout.",
                isPresented: $deleting,
                actions: [
                    DialogAction(label: "Annuler"),
                    DialogAction(label: "Supprimer") {
                        guard let list else { return }
                        tab = .shelf(.watchlist)
                        model.deleteList(list.id)
                        // Le bouton « Supprimer » disparaît avec la liste.
                        Task { @MainActor in await holdFocus($focusedShelf, on: .watchlist) }
                    },
                ])
    }

    /// Sagas rangées dans la liste ouverte, à leur place dans l'ordre d'ajout ; leurs films sont filtrés à l'ouverture.
    private var sagas: [PlacedSaga] {
        guard model.accounts.ageLimit == 0 else { return [] }
        switch tab {
        case .shelf(.watched):
            return []
        case .shelf(let shelf):
            let dates = model.entries(shelf).filter { MediaType(rawValue: $0.type) != nil }.map(\.addedAt)
            return Library.datedSagas(model.store.values, shelf).map { saga, added in
                PlacedSaga(before: dates.firstIndex { $0 < added } ?? dates.count, saga: saga)
            }
        case .list:
            var titles = 0, placed: [PlacedSaga] = []
            for item in list?.items ?? [] {
                if item.type == "collection" {
                    placed.append(PlacedSaga(before: titles, saga: Saga(id: item.id, name: item.title, posterPath: item.posterPath)))
                } else if MediaType(rawValue: item.type) != nil {
                    titles += 1
                }
            }
            return placed
        }
    }

    // MARK: En-tête

    private var header: some View {
        VStack(alignment: .leading, spacing: Theme.Layout.titleGap - 12) {
            ScreenTitle(text: title(tab))
                .lineLimit(1)
            ScrollView(.horizontal) {
                HStack(spacing: Theme.Layout.choiceSpacing) {
                    ForEach(Shelf.allCases, id: \.self) { shelf in
                        pill(.shelf(shelf))
                            .focused($focusedShelf, equals: shelf)
                    }
                    ForEach(model.customLists) { pill(.list($0.id)) }
                    Button { creating = true } label: { Label("Nouvelle liste", systemImage: "plus") }
                        .buttonStyle(PillButtonStyle(selected: false, compact: true))
                }
                .padding(.vertical, 12)
            }
            .scrollClipDisabled()
            .focusSection()
            if list != nil {
                HStack(spacing: Theme.Layout.buttonSpacing) {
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
            .buttonStyle(PillButtonStyle(selected: value == tab, compact: true))
            .tabRootFocus(value == tab, in: rootFocus)
    }

    private func title(_ tab: Tab) -> Text {
        switch tab {
        case .shelf(.watchlist): Text("À voir")
        case .shelf(.favorites): Text("Favoris")
        case .shelf(.watched): Text("Déjà vu")
        case .list(let id): Text(verbatim: model.customLists.first { $0.id == id }?.name ?? "")
        }
    }

    private var emptyMessage: LocalizedStringKey {
        switch tab {
        case .shelf(.watchlist): "Ta liste est vide. Ajoute un film ou une série depuis sa fiche."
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
