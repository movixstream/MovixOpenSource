import SwiftUI

/// Titre de rangée de la maquette.
struct RowTitle: View {
    let text: Text

    var body: some View {
        text
            .font(Theme.display(34))
            .foregroundStyle(Theme.text)
            .padding(.leading, Theme.Layout.contentLeading)
    }
}

/// Rangée TMDB : affiches (ou classement), carte « Voir tout » si la rangée a une collection.
struct MediaRow: View {
    let row: CatalogRow
    var focus: FocusState<String?>.Binding
    var firstFocus = false

    @Environment(Router.self) private var router
    @Environment(\.rootFocus) private var rootFocus

    var body: some View {
        VStack(alignment: .leading, spacing: 24) {
            RowTitle(text: Text(verbatim: row.spec.title))
            ScrollView(.horizontal) {
                LazyHStack(alignment: .bottom, spacing: row.spec.layout == .rank ? 40 : Theme.Layout.rowSpacing) {
                    ForEach(Array(row.items.enumerated()), id: \.element.key) { index, item in
                        Button { router.open(item) } label: {
                            if row.spec.layout == .rank {
                                RankCard(item: item, rank: index + 1)
                            } else {
                                PosterCard(item: item)
                            }
                        }
                        .buttonStyle(CardButtonStyle())
                        .titleMenu(item)
                        .focused(focus, equals: "\(row.id)|\(item.key)")
                        .prefersRootFocus(firstFocus && index == 0, in: rootFocus)
                    }
                    if row.spec.collection {
                        Button { router.path.append(.collection(row.spec)) } label: { SeeAllCard() }
                            .buttonStyle(CardButtonStyle())
                    }
                }
                .padding(.horizontal, Theme.Layout.contentLeading)
                .padding(.vertical, 20)
            }
            .scrollClipDisabled()
        }
        .focusSection()
    }
}

/// Rangée « Reprendre » de l'accueil : cartes paysage avec barre rouge.
struct ContinueRow: View {
    static let rowID = "continue"

    let entries: [ContinueEntry]
    var focus: FocusState<String?>.Binding
    var firstFocus = false

    @Environment(Router.self) private var router
    @Environment(\.rootFocus) private var rootFocus

    var body: some View {
        VStack(alignment: .leading, spacing: 24) {
            RowTitle(text: Text("Reprendre"))
            ScrollView(.horizontal) {
                LazyHStack(alignment: .top, spacing: Theme.Layout.rowSpacing) {
                    ForEach(Array(entries.enumerated()), id: \.element.mediaKey) { index, entry in
                        ContinueItem(entry: entry)
                            .focused(focus, equals: "\(Self.rowID)|\(entry.mediaKey)")
                            .prefersRootFocus(firstFocus && index == 0, in: rootFocus)
                    }
                }
                .padding(.horizontal, Theme.Layout.contentLeading)
                .padding(.vertical, 20)
            }
            .scrollClipDisabled()
        }
        .focusSection()
    }
}

/// Une carte « Reprendre ». Sans infos gardées (entrée venue du site), titre
/// et image viennent de la fiche TMDB.
private struct ContinueItem: View {
    let entry: ContinueEntry
    @Environment(AppModel.self) private var model
    @Environment(Router.self) private var router
    @State private var details: Details?

    var body: some View {
        Button {
            // Reprise directe dans le lecteur, comme sur Android TV.
            let request = PlayRequest(type: entry.type, tmdbId: entry.id, season: entry.season, episode: entry.episode)
            router.play(PlayTarget(request: request,
                                   title: entry.meta?.title ?? details?.item.title ?? "",
                                   backdropPath: entry.meta?.backdropPath ?? details?.item.backdropPath,
                                   episodeTitle: entry.meta?.episodeName,
                                   seasons: details?.seasonNumbers ?? []))
        } label: {
            ContinueCard(entry: entry,
                         title: entry.meta?.title ?? details?.item.title ?? "",
                         backdropPath: entry.meta?.backdropPath ?? details?.item.backdropPath)
        }
        .buttonStyle(CardButtonStyle())
        .continueMenu(entry, item: details?.item ?? MediaItem(
            id: entry.id, type: entry.type, title: entry.meta?.title ?? "", posterPath: nil,
            backdropPath: entry.meta?.backdropPath, overview: "", rating: nil, year: nil))
        .task(id: entry.mediaKey) {
            guard entry.meta?.title == nil || entry.meta?.backdropPath == nil else { return }
            details = try? await model.catalog.details(type: entry.type, id: entry.id)
        }
    }
}
