import SwiftUI

/// Titres gardés : « À voir », « En cours », « Vu », favoris et listes perso, le dernier ajouté d'abord.
struct LibraryScreen: View {
    enum Tab: Hashable {
        case shelf(Shelf)
        /// Pas une étagère : le serveur le calcule.
        case inProgress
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
    /// « En cours » ; `nil` : pas encore lu.
    @State private var loaded: AppModel.InProgress?
    @State private var creating = false
    @State private var renaming = false
    @State private var deleting = false
    @FocusState private var focusedShelf: Shelf?

    private struct LoadKey: Equatable {
        var revision: Int
        var keys: [String]
    }

    private struct StartedKey: Equatable {
        var open: Bool
        var profileId: String?
    }

    private var started: [ContinueEntry] { tab == .inProgress ? loaded.map(model.stillInProgress) ?? [] : [] }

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
        let all = switch tab {
        case .shelf(let shelf): model.entries(shelf).compactMap { item($0.id, $0.type, $0.title, $0.poster_path) }
        case .inProgress: started.compactMap { item($0.id, $0.type.path, $0.meta?.title ?? "", $0.posterPath) }
        case .list: (list?.items ?? []).compactMap { item($0.id, $0.type, $0.title, $0.posterPath) }
        }
        return all.filter { seen.insert($0.key).inserted }.map { filled[$0.key] ?? $0 }
    }

    /// Un titre retiré ne fait pas tout relire : ce qui reste est déjà vérifié.
    private func allowedItems(_ key: LoadKey) -> [MediaItem]? {
        guard let allowedKey, allowedKey.revision == key.revision, Set(key.keys).isSubset(of: allowedKey.keys) else { return nil }
        return allowed?.filter { key.keys.contains($0.key) }
    }

    var body: some View {
        let all = stored
        let key = LoadKey(revision: model.catalogRevision, keys: all.map(\.key))
        // Sans restriction : la liste telle quelle, sans attendre.
        let waiting = tab == .inProgress && loaded == nil
        let items = waiting ? nil : model.accounts.ageLimit == 0 ? all : allowedItems(key)
        PosterGrid(items: items ?? [], sagas: items == nil ? [] : sagas,
                   started: Dictionary(started.map { ($0.mediaKey, $0) }) { first, _ in first }, tabbed: true) {
            header(hint: tab == .inProgress && items?.isEmpty == false)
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
        .task { model.tidyWatchlist() }
        .task(id: StartedKey(open: tab == .inProgress, profileId: model.accounts.account?.profileId)) {
            loaded = nil
            guard tab == .inProgress else { return }
            let found = await model.loadInProgress()
            if !Task.isCancelled { loaded = found }
        }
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
        case .shelf(.watched), .inProgress:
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

    private func header(hint: Bool) -> some View {
        VStack(alignment: .leading, spacing: Theme.Layout.titleGap - 12) {
            HStack(alignment: .firstTextBaseline) {
                ScreenTitle(text: title(tab))
                    .lineLimit(1)
                Spacer()
                // « Retirer » est dans ce menu.
                if hint {
                    Text("Maintenir OK pour les options")
                        .font(Theme.body(24))
                        .foregroundStyle(Theme.textMuted)
                }
            }
            ScrollView(.horizontal) {
                HStack(spacing: Theme.Layout.choiceSpacing) {
                    ForEach(Shelf.allCases, id: \.self) { shelf in
                        pill(.shelf(shelf))
                            .focused($focusedShelf, equals: shelf)
                        // Les trois états d'un titre, puis les favoris.
                        if shelf == .watchlist { pill(.inProgress) }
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
        case .shelf(.watched): Text("Vu")
        case .inProgress: Text("En cours")
        case .list(let id): Text(verbatim: model.customLists.first { $0.id == id }?.name ?? "")
        }
    }

    private var emptyMessage: LocalizedStringKey {
        switch tab {
        case .shelf(.watchlist): "Ta liste est vide. Ajoute un film ou une série depuis sa fiche."
        case .shelf(.favorites): "Ajoute un favori depuis une fiche, avec le cœur."
        case .shelf(.watched): "Les films et les séries vus en entier arrivent ici."
        case .inProgress: "Les films et les séries commencés arrivent ici."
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
