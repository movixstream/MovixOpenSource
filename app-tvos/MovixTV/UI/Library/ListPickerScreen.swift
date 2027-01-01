import SwiftUI

/// « Ajouter à une liste » : les listes perso avec une coche, et « Nouvelle liste ».
struct ListPickerScreen: View {
    let item: CustomList.Item
    let onClose: () -> Void

    @Environment(AppModel.self) private var model
    @State private var naming = false
    /// Titre complété depuis la fiche, si la carte n'avait ni nom ni affiche.
    @State private var details: Details?

    private var target: CustomList.Item { details?.item.listItem ?? item }

    var body: some View {
        ZStack {
            Theme.background.ignoresSafeArea()
            VStack(spacing: 48) {
                VStack(spacing: 12) {
                    Text("Ajouter à une liste")
                        .font(Theme.display(56))
                        .foregroundStyle(Theme.text)
                    Text(verbatim: target.title)
                        .font(Theme.body(30))
                        .foregroundStyle(Theme.textMuted)
                        .lineLimit(1)
                }
                ScrollView(.vertical) {
                    VStack(spacing: 20) {
                        ForEach(model.customLists) { list in
                            let added = list.contains(id: item.id, type: item.type)
                            Button { model.toggle(target, inList: list.id) } label: {
                                HStack(spacing: 24) {
                                    Image(systemName: added ? "checkmark.circle.fill" : "circle")
                                    Text(verbatim: list.name).lineLimit(1)
                                    Spacer()
                                    Text(verbatim: "\(list.items.count)").opacity(0.6)
                                }
                                .frame(width: 700)
                            }
                            .buttonStyle(PillButtonStyle())
                            .accessibilityAddTraits(added ? .isSelected : [])
                        }
                        Button { naming = true } label: {
                            Label("Nouvelle liste", systemImage: "plus").frame(width: 700)
                        }
                        .buttonStyle(PillButtonStyle())
                    }
                    .padding(40)
                }
                .scrollClipDisabled()
                .frame(maxHeight: 560)
                .focusSection()
                Button(action: onClose) { Text("Terminé") }
                    .buttonStyle(PillButtonStyle())
            }
            .padding(.vertical, 80)
        }
        .onExitCommand(perform: onClose)
        .listNamePrompt("Nouvelle liste", isPresented: $naming) { model.createList($0, with: [target]) }
        .task {
            guard item.posterPath == nil || item.title.isEmpty, let type = MediaType(rawValue: item.type) else { return }
            details = try? await model.catalog.details(type: type, id: item.id)
        }
    }
}

extension View {
    /// Boîte au centre qui demande le nom d'une liste, comme sur Android TV et LG.
    func listNamePrompt(_ title: LocalizedStringKey, isPresented: Binding<Bool>, name: String = "",
                        onSave: @escaping (String) -> Void) -> some View {
        dialogCover(isPresented: isPresented) { choose in
            ListNameForm(title: title, name: name, onChoose: choose, onSave: onSave)
        }
    }
}

private struct ListNameForm: View {
    let title: LocalizedStringKey
    @State var name: String
    let onChoose: (@escaping () -> Void) -> Void
    let onSave: (String) -> Void
    private enum Field { case name, save }
    @FocusState private var focused: Field?

    var body: some View {
        VStack(alignment: .leading, spacing: 36) {
            Text(title)
                .font(Theme.display(44))
                .foregroundStyle(Theme.text)
            InputField(label: String(localized: "Nom de la liste", bundle: L10n.bundle), text: $name)
                .frame(height: 92)
                .focused($focused, equals: .name)
            HStack(spacing: 20) {
                Button { onChoose { [name] in onSave(name) } } label: { Text("Enregistrer") }
                    .disabled(name.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
                    .focused($focused, equals: .save)
                Button { onChoose {} } label: { Text("Annuler") }
            }
            .buttonStyle(PillButtonStyle())
            .focusSection()
            // Le champ est large : sans cela, descendre viserait « Annuler », plus proche de son milieu.
            .defaultFocus($focused, .save, priority: .userInitiated)
        }
        .defaultFocus($focused, .name)
        .onChange(of: name) { if name.count > CustomList.nameLimit { name = String(name.prefix(CustomList.nameLimit)) } }
    }
}
