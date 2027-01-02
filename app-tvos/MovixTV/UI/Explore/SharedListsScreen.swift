import SwiftUI

/// Listes publiées par les membres ; le code d'une liste reçue ouvre directement la sienne.
struct SharedListsScreen: View {
    @Environment(AppModel.self) private var model
    @Environment(Router.self) private var router
    @State private var lists: [SharedList]?
    @State private var failed = false
    @State private var query = ""
    @State private var opening = false
    @State private var unknown = false
    @FocusState private var card: String?

    private let columns = Array(repeating: GridItem(.fixed(516), spacing: 54, alignment: .top), count: 3)

    private var shown: [SharedList] { SharedList.search(lists ?? [], query) }

    var body: some View {
        ZStack {
            Theme.background.ignoresSafeArea()
            ScrollView(.vertical) {
                VStack(alignment: .leading, spacing: 28) {
                    ScreenTitle(text: Text("Listes partagées"))
                    HStack(spacing: 32) {
                        InputField(label: String(localized: "Chercher, ou entrer un code", bundle: L10n.bundle), text: $query, capitals: .none)
                            .frame(width: 800, height: 92)
                        if let code = SharedList.code(in: query), shown.isEmpty {
                            Button { Task { await open(code) } } label: { if opening { ProgressView() } else { Text("Ouvrir la liste") } }
                                .buttonStyle(PillButtonStyle())
                        }
                    }
                    .focusSection()
                    if unknown {
                        Text("Elle n'est plus partagée, ou son lien est incomplet.").font(Theme.body(26)).foregroundStyle(Theme.error)
                    }
                    content
                }
                .padding(.leading, Theme.Layout.pageLeading)
                .padding(.trailing, Theme.Layout.pageTrailing)
                .padding(.vertical, 72)
                .frame(maxWidth: .infinity, alignment: .leading)
            }
            .scrollClipDisabled()
        }
        .ignoresSafeArea()
        .toolbar(.hidden, for: .navigationBar)
        .opensOnCard(lists?.first?.id, $card)
        .onChange(of: query) { unknown = false }
        .task { if lists == nil { await load() } }
    }

    @ViewBuilder
    private var content: some View {
        if failed {
            LoadFailure("Listes injoignables", movix: true) { Task { await load() } }
        } else if lists == nil {
            Waiting()
        } else if shown.isEmpty, unknown {
            // La phrase d'erreur, au-dessus, suffit.
            EmptyView()
        } else if shown.isEmpty {
            Text("Aucune liste").font(Theme.body(28)).foregroundStyle(Theme.textMuted)
        } else {
            LazyVGrid(columns: columns, alignment: .leading, spacing: 44) {
                ForEach(shown) { list in
                    Button { router.path.append(.explore(.sharedList(list))) } label: { SharedListCard(list: list) }
                        .buttonStyle(CardButtonStyle())
                        .focused($card, equals: list.id)
                }
            }
            .focusSection()
        }
    }

    private func load() async {
        failed = false
        do { lists = try await model.accounts.api.sharedLists() } catch { if !Task.isCancelled, lists == nil { failed = true } }
    }

    private func open(_ code: String) async {
        guard !opening else { return }
        opening = true
        defer { opening = false }
        guard let list = try? await model.accounts.api.sharedList(code: code) else { return unknown = true }
        query = ""
        router.path.append(.explore(.sharedList(list)))
    }
}

/// Quatre affiches, le nom, l'auteur.
private struct SharedListCard: View {
    let list: SharedList
    @Environment(AppModel.self) private var model
    @Environment(\.cardState) private var state

    var body: some View {
        VStack(alignment: .leading, spacing: 20) {
            HStack(spacing: 4) {
                ForEach(0..<4, id: \.self) { index in
                    RemoteImage(url: TmdbImage.poster(list.items.indices.contains(index) ? list.items[index].posterPath : nil), maxPixel: 300)
                        .frame(width: 126, height: 188)
                }
            }
            .clipShape(RoundedRectangle(cornerRadius: Theme.Layout.cornerRadius))
            .cardFocusEffect(state)
            VStack(alignment: .leading, spacing: 10) {
                Text(verbatim: list.name).font(Theme.body(28, weight: .semibold)).foregroundStyle(Theme.text)
                HStack(spacing: 14) {
                    ProfileAvatar(profile: LinkedProfile(id: list.author, name: list.author, avatar: list.avatar), siteHost: model.accounts.siteHost, size: 34)
                    Text(verbatim: list.author)
                    Text("^[\(list.items.count) titre](inflect: true)").layoutPriority(1)
                    if list.likes > 0 {
                        HStack(spacing: 6) { Image(systemName: "hand.thumbsup"); Text(list.likes, format: .number) }
                    }
                }
                .font(Theme.body(24))
                .foregroundStyle(Theme.textMuted)
            }
            .lineLimit(1)
            .offset(y: state.focused ? 12 : 0)
            .animation(.easeOut(duration: 0.15), value: state.focused)
        }
        .frame(width: 516, alignment: .leading)
        .accessibilityElement(children: .combine)
    }
}

struct SharedListScreen: View {
    let list: SharedList
    @Environment(AppModel.self) private var model
    /// `nil` tant que la restriction d'âge n'est pas vérifiée.
    @State private var titles: [MediaItem]?
    /// `nil` : pas encore demandée.
    @State private var copied: Bool?

    /// « 6 titres · 4 films · 1 série · 1 saga » : un type absent n'est pas écrit.
    private var counts: some View {
        let movies = list.titles.count { $0.type == .movie }, shows = list.titles.count - movies, sagas = list.sagas.count
        return HStack(spacing: 10) {
            Text("^[\(list.titles.count + sagas) titre](inflect: true)")
            if movies > 0 { Text(verbatim: "·"); Text("^[\(movies) film](inflect: true)") }
            if shows > 0 { Text(verbatim: "·"); Text("^[\(shows) série](inflect: true)") }
            if sagas > 0 { Text(verbatim: "·"); Text("^[\(sagas) saga](inflect: true)") }
        }
        .accessibilityElement(children: .combine)
    }

    var body: some View {
        ZStack {
            Theme.background.ignoresSafeArea()
            PosterGrid(items: titles ?? []) {
                ScreenTitle(text: Text(verbatim: list.name)).lineLimit(2)
                HStack(spacing: 24) {
                    ProfileAvatar(profile: LinkedProfile(id: list.author, name: list.author, avatar: list.avatar), siteHost: model.accounts.siteHost, size: 56)
                    Text("Par \(list.author)").font(Theme.body(28, weight: .medium)).foregroundStyle(Theme.textMuted)
                    if titles != nil, !list.items.isEmpty {
                        counts.font(Theme.body(28)).foregroundStyle(Theme.textMuted)
                    }
                    Button {
                        guard copied != true else { return }
                        copied = model.createList(list.name, with: list.items)
                    } label: { Label(copied == true ? "Ajoutée" : "Copier dans mes listes", systemImage: copied == true ? "checkmark" : "plus") }
                        .buttonStyle(PillButtonStyle())
                }
                .focusSection()
                if copied == false {
                    Text("Copie impossible.").font(Theme.body(26)).foregroundStyle(Theme.error)
                }
                if titles == nil {
                    Waiting()
                } else if !list.sagas.isEmpty, model.accounts.ageLimit == 0 {
                    ScrollView(.horizontal) {
                        LazyHStack(spacing: Theme.Layout.rowSpacing) { ForEach(list.sagas) { SagaButton(saga: $0) } }
                            .padding(.vertical, 20)
                    }
                    .scrollClipDisabled()
                    .focusSection()
                } else if titles?.isEmpty == true {
                    Text("Aucun titre à montrer.").font(Theme.body(28)).foregroundStyle(Theme.textMuted)
                }
            }
            .padding(.leading, Theme.Layout.railWidth)
        }
        .ignoresSafeArea()
        .toolbar(.hidden, for: .navigationBar)
        .task(id: model.catalogRevision) {
            let all = list.titles
            titles = model.accounts.ageLimit == 0 ? all : await model.catalog.allowedOnly(all) { TitleRef(type: $0.type, id: $0.id) }
        }
    }
}
