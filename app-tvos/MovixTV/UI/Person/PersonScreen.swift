import SwiftUI

/// Écran d'un acteur, ouvert depuis la distribution d'une fiche : photo, nom,
/// biographie, puis ses films, ses séries et ce qu'il a réalisé ou écrit, les plus connus d'abord (filtrés
/// pour un profil limité). Nom et photo de la fiche s'affichent tout de suite,
/// pendant le chargement.
struct PersonScreen: View {
    let person: CastMember

    @Environment(AppModel.self) private var model
    @Environment(Router.self) private var router
    @State private var page: PersonPage?
    @State private var failed = false

    var body: some View {
        ZStack(alignment: .topLeading) {
            Theme.background.ignoresSafeArea()
            ScrollView(.vertical) {
                VStack(alignment: .leading, spacing: 48) {
                    header
                        .padding(.top, 100)
                    content
                }
                .padding(.leading, 168)
                .padding(.trailing, Theme.Layout.pageTrailing)
                .padding(.bottom, 100)
                // Image du titre le plus connu derrière l'en-tête, comme sur la fiche.
                .cornerBackdrop(backdrop, wideText: true)
            }
            .scrollClipDisabled()
        }
        .ignoresSafeArea()
        .toolbar(.hidden, for: .navigationBar)
        // Autre profil pendant que l'écran est ouvert : la filmographie est refiltrée.
        .task(id: model.catalogRevision) { await load() }
    }

    private var backdrop: String? {
        page.flatMap { (($0.madeFirst ? $0.made.first : nil) ?? $0.movies.first ?? $0.series.first)?.item.backdropPath }
    }

    private var name: String {
        page.map(\.name).flatMap { $0.isEmpty ? nil : $0 } ?? person.name
    }

    // MARK: En-tête

    private var header: some View {
        HStack(alignment: .center, spacing: 48) {
            PersonPhoto(name: name, path: page?.profilePath ?? person.profilePath, size: 240, large: true)
            VStack(alignment: .leading, spacing: 16) {
                Text(verbatim: name)
                    .font(Theme.display(72))
                    .foregroundStyle(Theme.text)
                    .lineLimit(2)
                if let meta {
                    Text(verbatim: meta)
                        .font(Theme.body(27, weight: .medium))
                        .foregroundStyle(Theme.textMuted)
                        .lineLimit(1)
                }
                if let bio = page?.biography, !bio.isEmpty {
                    Text(verbatim: bio)
                        .font(Theme.body(26))
                        .foregroundStyle(Theme.text.opacity(0.85))
                        .lineLimit(3)
                        .padding(.top, 6)
                }
                if page != nil {
                    CineGraphButton(entity: CineEntity(kind: .person, tmdbId: person.id, title: name, image: page?.profilePath ?? person.profilePath))
                        .padding(.top, 6)
                }
            }
            .frame(maxWidth: 1100, alignment: .leading)
        }
    }

    /// « 1970 – 2020 · Paris, France » ou « Naissance en 1980 · … ».
    private var meta: String? {
        guard let page else { return nil }
        let life: String? = switch (page.birthYear, page.deathYear) {
        case let (born?, died?): "\(born) – \(died)"
        case let (born?, nil):
            [String(localized: "Naissance en \(born)", bundle: L10n.bundle), page.age.map { String(localized: "\($0) ans", bundle: L10n.bundle) }]
                .compactMap { $0 }.joined(separator: " · ")
        default: nil
        }
        let seen = Library.ids(model.store[Shelf.watched.key(.movie)]).intersection(page.movies.map(\.item.id)).count
        let watched = seen == 0 ? nil : String(localized: "Films vus : \(seen)", bundle: L10n.bundle)
        let parts = [life, page.placeOfBirth, watched].compactMap { $0 }
        return parts.isEmpty ? nil : parts.joined(separator: " · ")
    }

    // MARK: Filmographie

    @ViewBuilder
    private var content: some View {
        if let page {
            if page.isEmpty {
                state(message: Text("Aucun film ni aucune série à montrer pour \(name)."), action: "Retour") {
                    if !router.path.isEmpty { router.path.removeLast() }
                }
            } else {
                if page.madeFirst { made(page) }
                if !page.movies.isEmpty {
                    CreditRow(title: Text("Films · \(page.movies.count)"), credits: page.movies, first: !page.madeFirst)
                }
                if !page.series.isEmpty {
                    CreditRow(title: Text("Séries · \(page.series.count)"), credits: page.series, first: page.movies.isEmpty && !page.madeFirst)
                }
                if !page.madeFirst, !page.made.isEmpty { made(page) }
            }
        } else if failed {
            state(message: Text("Impossible de charger la filmographie. Vérifie la connexion de la télé, puis réessaie."),
                  action: "Réessayer") { Task { await load() } }
        } else {
            Waiting()
        }
    }

    private func made(_ page: PersonPage) -> some View {
        CreditRow(title: Text("Réalisation et scénario · \(page.made.count)"), credits: page.made, first: page.madeFirst)
    }

    /// Chargement raté ou filmographie vide : un message et un bouton qui prend le focus.
    private func state(message: Text, action: LocalizedStringKey, perform: @escaping () -> Void) -> some View {
        VStack(alignment: .leading, spacing: 28) {
            message
                .font(Theme.body(28))
                .foregroundStyle(Theme.textMuted)
                .frame(maxWidth: 1000, alignment: .leading)
            Button(action: perform) { Text(action) }
                .buttonStyle(PillButtonStyle())
        }
        .focusSection()
    }

    private func load() async {
        failed = false
        do {
            page = try await model.catalog.person(id: person.id)
        } catch is CancellationError {
        } catch {
            failed = page == nil
        }
    }
}

/// Rangée « Films » ou « Séries ». Le titre, l'année et le rôle de l'affiche
/// sélectionnée s'écrivent à côté du titre de la rangée : rien ne bouge en
/// hauteur quand le focus passe d'une affiche à l'autre.
private struct CreditRow: View {
    let title: Text
    let credits: [PersonCredit]
    /// Sa première affiche prend le focus à l'arrivée, plutôt que le bouton de l'en-tête.
    let first: Bool

    @Environment(Router.self) private var router
    @FocusState private var focused: String?
    @State private var claimed = false

    var body: some View {
        VStack(alignment: .leading, spacing: 24) {
            HStack(alignment: .firstTextBaseline, spacing: 24) {
                title
                    .font(Theme.display(30))
                    .foregroundStyle(Theme.text)
                if let caption {
                    Text(verbatim: caption)
                        .font(Theme.body(26, weight: .medium))
                        .foregroundStyle(Theme.textMuted)
                        .lineLimit(1)
                }
            }
            ScrollView(.horizontal) {
                LazyHStack(spacing: Theme.Layout.rowSpacing) {
                    ForEach(credits, id: \.item.key) { credit in
                        Button { router.open(credit.item) } label: { PosterCard(item: credit.item) }
                            .buttonStyle(CardButtonStyle())
                            .titleMenu(credit.item)
                            .focused($focused, equals: credit.item.key)
                    }
                }
                .padding(.vertical, 20)
            }
            .scrollClipDisabled()
        }
        .focusSection()
        .onAppear {
            guard first, !claimed else { return }
            claimed = true
            focused = credits.first?.item.key
        }
    }

    private var caption: String? {
        guard let key = focused, let credit = credits.first(where: { $0.item.key == key }) else { return nil }
        let role = credit.character.map { String(localized: "rôle : \($0)", bundle: L10n.bundle) }
        return [credit.item.title, credit.item.year, role].compactMap { $0 }.joined(separator: " · ")
    }
}
