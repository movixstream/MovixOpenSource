import SwiftUI

/// « Connecte ta télé » (maquette 6) : code à 5 caractères et QR vers la page
/// `/tv` du site, sur son domaine actuel. Interroge le serveur au rythme qu'il
/// demande ; un nouveau code remplace l'ancien à l'expiration, et un nouvel
/// essai suit de 10 s un échec réseau. Présenté en plein écran : « Plus tard »
/// ou Menu le ferme.
struct LinkScreen: View {
    let onDone: () -> Void

    @Environment(AppModel.self) private var model
    @State private var start: LinkStart?
    @State private var verificationURL: String?
    @State private var expiresAt: Date?
    @State private var failed = false
    /// Chaque nouvelle valeur demande un nouveau code (expiration, échec).
    @State private var generation = 0
    @FocusState private var laterFocused: Bool
    @State private var enteringVip = false

    var body: some View {
        ZStack(alignment: .topLeading) {
            background

            VStack(alignment: .leading, spacing: 0) {
                Wordmark()
                    .padding(.bottom, 64)

                Text("Connecte ta télé à ton compte Movix")
                    .font(Theme.display(80, extraBold: true))
                    .foregroundStyle(Theme.text)
                    .lineSpacing(-6)
                    .fixedSize(horizontal: false, vertical: true)
                    .padding(.bottom, 64)

                VStack(alignment: .leading, spacing: 28) {
                    Step(number: 1, text: Text("Sur ton téléphone, ouvre \(siteText) ou scanne le code à droite."))
                    Step(number: 2, text: Text("Entre ce code. La télé se connecte toute seule."))
                }
                .padding(.bottom, 64)

                CodeBoxes(code: start?.userCode)
                    .padding(.bottom, 40)

                status
            }
            .frame(width: 920, alignment: .leading)
            .padding(.leading, 168)
            .padding(.top, 104)

            VStack(spacing: 0) {
                ZStack {
                    RoundedRectangle(cornerRadius: 36).fill(Theme.text)
                    if let verificationURL {
                        QRCodeView(text: verificationURL)
                            .padding(36)
                    } else {
                        ProgressView().tint(Theme.background)
                    }
                }
                .frame(width: 500, height: 500)
                .padding(.bottom, 28)

                Text("Scanne avec l'appareil photo")
                    .font(Theme.body(26))
                    .foregroundStyle(Theme.textMuted)
                    .padding(.bottom, 60)

                HStack(spacing: 20) {
                    // Comme sur Android : une clé VIP sans relier de compte.
                    Button { enteringVip = true } label: { Text("Utiliser une clé VIP") }
                        .buttonStyle(PillButtonStyle())
                    Button(action: onDone) { Text("Plus tard") }
                        .buttonStyle(PillButtonStyle())
                        .focused($laterFocused)
                }
                .fixedSize()
                .focusSection()
            }
            .frame(width: 500)
            .padding(.top, 240)
            .frame(maxWidth: .infinity, alignment: .trailing)
            .padding(.trailing, 240)
            .sheet(isPresented: $enteringVip, onDismiss: {
                if model.vip.activeKey != nil { onDone() }
            }) {
                VipKeySheet()
            }
        }
        .ignoresSafeArea()
        .onExitCommand(perform: onDone)
        .task {
            // Un tour de boucle : le bouton doit déjà être dans la hiérarchie.
            await Task.yield()
            laterFocused = true
        }
        .task(id: generation) { await requestAndPoll() }
    }

    private var background: some View {
        ZStack {
            Theme.background
            RadialGradient(
                colors: [Theme.accent.opacity(0.16), .clear],
                center: UnitPoint(x: 0.85, y: 0.5),
                startRadius: 0,
                endRadius: 1000
            )
        }
        .ignoresSafeArea()
    }

    /// Adresse à taper, sans `https://` ni le code (`movix.dog/tv`).
    private var siteText: Text {
        guard let verificationURL, let url = URL(string: verificationURL), let host = url.host() else {
            return Text("le site Movix").foregroundStyle(Theme.text)
        }
        return Text(verbatim: host + url.path())
            .font(Theme.body(30, weight: .bold))
            .foregroundStyle(Theme.text)
    }

    @ViewBuilder
    private var status: some View {
        if failed {
            Text("Le serveur Movix ne répond pas. Nouvel essai dans quelques secondes.")
                .font(Theme.body(26))
                .foregroundStyle(Theme.accent)
        } else if let expiresAt, start != nil {
            TimelineView(.periodic(from: .now, by: 1)) { context in
                let remaining = max(0, Int(expiresAt.timeIntervalSince(context.date).rounded(.up)))
                Text("Nouveau code dans \(remaining / 60) min \(String(format: "%02d", remaining % 60))")
                    .font(Theme.body(26))
                    .foregroundStyle(Theme.textMuted)
                    .monospacedDigit()
            }
        } else {
            Text("Préparation du code…")
                .font(Theme.body(26))
                .foregroundStyle(Theme.textMuted)
        }
    }

    /// Demande un code, puis interroge le serveur jusqu'à la confirmation sur le
    /// site ou l'expiration. Annulé quand l'écran disparaît.
    private func requestAndPoll() async {
        start = nil
        verificationURL = nil
        expiresAt = nil
        let accounts = model.accounts
        let api = accounts.api

        let linkStart: LinkStart
        do {
            linkStart = try await api.start(deviceName: accounts.deviceName, clientId: accounts.clientId())
        } catch {
            guard !Task.isCancelled else { return }
            failed = true
            do { try await Task.sleep(for: .seconds(10)) } catch { return }
            generation += 1
            return
        }
        guard !Task.isCancelled else { return }
        failed = false
        let apiHost = await api.hosts.current()
        guard !Task.isCancelled else { return }
        verificationURL = ApiHostResolver.verificationURL(linkStart, apiHost: apiHost)
        let deadline = Date.now.addingTimeInterval(TimeInterval(linkStart.expiresIn))
        expiresAt = deadline
        start = linkStart

        var interval = max(linkStart.interval, 3)
        polling: while Date.now < deadline {
            do { try await Task.sleep(for: .seconds(interval)) } catch { return }
            // Échec réseau d'un appel : le suivant réessaie.
            guard let poll = try? await api.poll(deviceCode: linkStart.deviceCode) else { continue }
            guard !Task.isCancelled else { return }
            switch poll.status {
            case "approved":
                // Réponse incomplète (remise une seule fois) : un nouveau code.
                guard accounts.onLinked(poll) != nil else { break polling }
                model.sync.onLinked()
                onDone()
                return
            case "slow_down":
                interval += 5
            case "expired":
                break polling
            default:
                continue
            }
        }
        guard !Task.isCancelled else { return }
        generation += 1
    }
}

/// Logo « [Movix] » : le mot entre les crochets de la marque.
private struct Wordmark: View {
    var body: some View {
        Text(verbatim: "Movix")
            .font(Theme.display(76, extraBold: true))
            .foregroundStyle(Theme.text)
            .padding(.horizontal, 6)
            .focusBrackets(true)
            .padding(.leading, BracketShape.gap + BracketShape.thickness)
            .accessibilityLabel(Text(verbatim: "Movix"))
    }
}

/// Étape numérotée : numéro dans un cercle, texte à droite.
private struct Step: View {
    let number: Int
    let text: Text

    var body: some View {
        HStack(alignment: .top, spacing: 28) {
            Text(verbatim: "\(number)")
                .font(Theme.body(24, weight: .bold))
                .foregroundStyle(Theme.text)
                .frame(width: 52, height: 52)
                .overlay(Circle().stroke(Theme.text.opacity(0.18), lineWidth: 3))
            text
                .font(Theme.body(30))
                .foregroundStyle(Theme.textMuted)
                .fixedSize(horizontal: false, vertical: true)
                .padding(.top, 8)
        }
    }
}

/// Les 5 caractères du code, chacun dans sa case ; des points tant qu'il n'est pas là.
private struct CodeBoxes: View {
    let code: String?

    var body: some View {
        let characters = Array((code ?? "").prefix(5)) + Array(repeating: "·", count: max(0, 5 - (code?.count ?? 0)))
        HStack(spacing: 20) {
            ForEach(Array(characters.enumerated()), id: \.offset) { _, character in
                Text(verbatim: String(character))
                    .font(Theme.display(80, extraBold: true))
                    .foregroundStyle(Theme.text)
                    .frame(width: 124, height: 152)
                    .background(RoundedRectangle(cornerRadius: 24).fill(Theme.surface))
                    .overlay(RoundedRectangle(cornerRadius: 24).stroke(Theme.text.opacity(0.12), lineWidth: 3))
            }
        }
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(Text(verbatim: code.map { $0.map(String.init).joined(separator: " ") } ?? ""))
    }
}
