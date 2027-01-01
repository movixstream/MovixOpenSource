import SwiftUI

/// Avis plein écran d'une nouvelle version : notes, page d'installation en QR
/// code, « Plus tard ». tvOS n'installe rien depuis l'appli.
struct UpdateNotice: View {
    let manifest: TvUpdateManifest
    let onLater: () -> Void
    @FocusState private var focused: Bool

    var body: some View {
        HStack(alignment: .top, spacing: 80) {
            VStack(alignment: .leading, spacing: 28) {
                Text("Mise à jour \(manifest.versionName) disponible")
                    .font(Theme.display(64, extraBold: true))
                    .foregroundStyle(Theme.text)
                Text(verbatim: manifest.notes(english: L10n.language == .en))
                    .font(Theme.body(27))
                    .lineSpacing(8)
                    .foregroundStyle(Theme.textSoft)
                    .frame(maxWidth: 1040, alignment: .leading)
                Text("Pour l'installer, ouvre la page du projet sur ton téléphone ou ton ordinateur et suis les mêmes étapes que la première fois.")
                    .font(Theme.body(27))
                    .lineSpacing(8)
                    .foregroundStyle(Theme.textMuted)
                    .frame(maxWidth: 1040, alignment: .leading)
                Button(action: onLater) { Text("Plus tard") }
                    .buttonStyle(PillButtonStyle())
                    .focused($focused)
                    .padding(.top, 12)
            }
            VStack(spacing: 24) {
                QRCodeView(text: manifest.installUrl)
                    .padding(28)
                    .frame(width: 380, height: 380)
                    .background(Theme.text, in: RoundedRectangle(cornerRadius: 28))
                Text("Page d'installation")
                    .font(Theme.body(26))
                    .foregroundStyle(Theme.textMuted)
            }
        }
        .padding(.leading, Theme.Layout.message.x)
        .padding(.top, Theme.Layout.message.y)
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
        .background(Theme.background)
        .ignoresSafeArea()
        .onExitCommand(perform: onLater)
        .task {
            await Task.yield()
            focused = true
        }
    }
}

/// Ligne des réglages : version installée, dernière version connue, bouton
/// « Rechercher une mise à jour ».
struct UpdateSettingsRow: View {
    let checker: UpdateChecker
    /// Montre l'avis (même après « Plus tard »).
    let onShow: (TvUpdateManifest) -> Void
    /// L'échec d'une vérification automatique ne se dit pas.
    @State private var asked = false

    var body: some View {
        VStack(alignment: .leading, spacing: 16) {
            Text("Version installée : \(Self.installedVersion)")
                .font(Theme.body(28))
                .foregroundStyle(Theme.text)
            if let available = checker.available {
                Text("Version \(available.versionName) disponible")
                    .font(Theme.body(26))
                    .foregroundStyle(Theme.accent)
                Button { onShow(available) } label: { Text("Voir la nouvelle version") }
                    .buttonStyle(PillButtonStyle())
            } else {
                if asked, checker.failed, !checker.checking {
                    Text("Le serveur de mise à jour ne répond pas. Vérifie la connexion.")
                        .font(Theme.body(26))
                        .foregroundStyle(Theme.error)
                } else if checker.upToDate {
                    Text("Movix est à jour.")
                        .font(Theme.body(26))
                        .foregroundStyle(Theme.textMuted)
                }
                Button {
                    asked = true
                    Task { await checker.check() }
                } label: {
                    if checker.checking {
                        Text("Recherche… (mise à jour)")
                    } else {
                        Text("Rechercher une mise à jour")
                    }
                }
                .buttonStyle(PillButtonStyle())
                .disabled(checker.checking)
            }
        }
    }

    static var installedVersion: String {
        Bundle.main.object(forInfoDictionaryKey: "CFBundleShortVersionString") as? String ?? "?"
    }
}
