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

    private let columns = Array(repeating: GridItem(.fixed(540), spacing: 32, alignment: .top), count: 3)

    private var shown: [SharedList] {
        let wanted = LiveTv.key(query)
        guard !wanted.isEmpty else { return lists ?? [] }
        return (lists ?? []).filter { LiveTv.key($0.name).contains(wanted) || LiveTv.key($0.author).contains(wanted) }
    }

    var body: some View {
        ZStack {
            Theme.background.ignoresSafeArea()
            ScrollView(.vertical) {
                VStack(alignment: .leading, spacing: 44) {
                    ScreenTitle(text: Text("Listes partagées"))
                    HStack(spacing: 32) {
                        TextField("Chercher, ou entrer un code", text: $query)
                            .autocorrectionDisabled()
                            .accessibilityLabel(Text("Chercher, ou entrer un code"))
                            .textInputAutocapitalization(.never)
                            .frame(width: 800)
                        if let code = SharedList.code(in: query), shown.isEmpty {
                            Button { Task { await open(code) } } label: { if opening { ProgressView() } else { Text("Ouvrir la liste") } }
                                .buttonStyle(PillButtonStyle())
                        }
                    }
                    .focusSection()
                    if unknown {
                        Text("Elle n'est plus partagée, ou son lien est incomplet.").font(Theme.body(26)).foregroundStyle(Theme.accent)
                    }
                    content
                }
                .padding(.leading, 120)
                .padding(.trailing, 80)
                .padding(.vertical, 72)
                .frame(maxWidth: .infinity, alignment: .leading)
            }
            .scrollClipDisabled()
        }
        .ignoresSafeArea()
        .toolbar(.hidden, for: .navigationBar)
        .onChange(of: query) { unknown = false }
        .task { if lists == nil { await load() } }
    }

    @ViewBuilder
    private var content: some View {
        if failed {
            MessageView(title: "Listes injoignables", message: "Vérifie la connexion, puis réessaie.", action: "Réessayer") { Task { await load() } }
        } else if lists == nil {
            ProgressView().frame(maxWidth: .infinity, minHeight: 400)
        } else if shown.isEmpty {
            Text("Aucune liste").font(Theme.body(28)).foregroundStyle(Theme.textMuted)
        } else {
            LazyVGrid(columns: columns, alignment: .leading, spacing: 48) {
                ForEach(shown) { list in
                    Button { router.path.append(.explore(.sharedList(list))) } label: { SharedListCard(list: list) }
                        .buttonStyle(CardButtonStyle())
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
        VStack(alignment: .leading, spacing: 16) {
            HStack(spacing: 4) {
                ForEach(0..<4, id: \.self) { index in
                    RemoteImage(url: TmdbImage.poster(list.items.indices.contains(index) ? list.items[index].posterPath : nil), maxPixel: 300)
                        .frame(width: 132, height: 198)
                }
            }
            .clipShape(RoundedRectangle(cornerRadius: Theme.Layout.cornerRadius))
            .cardFocusEffect(state, scale: 1.04)
            VStack(alignment: .leading, spacing: 8) {
                Text(verbatim: list.name).font(Theme.body(28, weight: .semibold)).foregroundStyle(Theme.text)
                HStack(spacing: 14) {
                    ProfileAvatar(profile: LinkedProfile(id: list.author, name: list.author, avatar: list.avatar), siteHost: model.accounts.siteHost, size: 34)
                    Text(verbatim: list.author)
                    Text("\(list.items.count) titres").layoutPriority(1)
                    if list.likes > 0 {
                        HStack(spacing: 6) { Image(systemName: "hand.thumbsup"); Text(list.likes, format: .number) }
                    }
                }
                .font(Theme.body(23))
                .foregroundStyle(Theme.textMuted)
            }
            .lineLimit(1)
            .offset(y: state.focused ? 12 : 0)
            .animation(.easeOut(duration: 0.15), value: state.focused)
        }
        .frame(width: 540, alignment: .leading)
        .accessibilityElement(children: .combine)
    }
}

struct SharedListScreen: View {
    let list: SharedList
    @Environment(AppModel.self) private var model
    /// `nil` tant que la restriction d'âge n'est pas vérifiée.
    @State private var titles: [MediaItem]?
    @State private var copied = false

    var body: some View {
        ZStack {
            Theme.background.ignoresSafeArea()
            PosterGrid(items: titles ?? []) {
                ScreenTitle(text: Text(verbatim: list.name)).lineLimit(2).minimumScaleFactor(0.6)
                HStack(spacing: 24) {
                    ProfileAvatar(profile: LinkedProfile(id: list.author, name: list.author, avatar: list.avatar), siteHost: model.accounts.siteHost, size: 56)
                    Text("Par \(list.author)").font(Theme.body(28, weight: .medium)).foregroundStyle(Theme.textMuted)
                    Button {
                        guard !copied else { return }
                        model.createList(list.name, with: list.items)
                        copied = true
                    } label: { Label(copied ? "Ajoutée" : "Copier dans mes listes", systemImage: copied ? "checkmark" : "plus") }
                        .buttonStyle(PillButtonStyle())
                }
                .focusSection()
                if titles == nil {
                    ProgressView().frame(maxWidth: .infinity, minHeight: 400)
                } else if titles?.isEmpty == true {
                    Text("Aucun titre à montrer.").font(Theme.body(28)).foregroundStyle(Theme.textMuted)
                }
            }
            .padding(.leading, 72)
        }
        .ignoresSafeArea()
        .toolbar(.hidden, for: .navigationBar)
        .task(id: model.catalogRevision) {
            let all = list.titles
            titles = model.accounts.ageLimit == 0 ? all : await model.catalog.allowedOnly(all) { TitleRef(type: $0.type, id: $0.id) }
        }
    }
}
