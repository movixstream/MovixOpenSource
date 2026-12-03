import SwiftUI

struct SettingsView: View {
  @EnvironmentObject private var container: AppContainer
  @EnvironmentObject private var library: LocalLibraryStore

  @State private var vipStatusText: String?
  @State private var checkingVip = false
  @State private var tmdbStatusText: String?
  @State private var checkingTmdb = false
  @State private var refreshingMirror = false

  var body: some View {
    Form {
      Section {
        HStack(spacing: 12) {
          MovixMarkView(size: 28)
          VStack(alignment: .leading, spacing: 2) {
            Text("Movix iOS natif")
              .font(MovixFonts.display(17, extraBold: false))
              .foregroundColor(MovixColors.text)
            Text("Catalogue TMDB, sources VIP & lecteur AVPlayer")
              .font(MovixFonts.body(12))
              .foregroundColor(MovixColors.muted)
          }
        }
        .padding(.vertical, 4)
      }

      Section("Lecture & Langue") {
        Picker("Version préférée", selection: $library.preferredLang) {
          Text("VF").tag(Lang.vf)
          Text("VOSTFR").tag(Lang.vostfr)
          Text("VO").tag(Lang.vo)
        }
      }

      Section("Clé VIP Movix") {
        SecureField("Clé d'accès VIP", text: $library.vipKey)
          .autocorrectionDisabled()
          .textInputAutocapitalization(.never)

        Button {
          Task { await verifyVip() }
        } label: {
          HStack {
            Text("Vérifier la clé VIP")
            Spacer()
            if checkingVip {
              ProgressView().tint(MovixColors.red)
            }
          }
        }
        .disabled(checkingVip || library.effectiveVipKey == nil)

        if let vipStatusText {
          Text(vipStatusText)
            .font(MovixFonts.body(12.5))
            .foregroundColor(MovixColors.soft)
        }
      }

      Section("Clé API TMDB") {
        SecureField("Clé TMDB v3 (optionnelle si intégrée)", text: $library.userTmdbKey)
          .autocorrectionDisabled()
          .textInputAutocapitalization(.never)

        Button {
          Task { await verifyTmdb() }
        } label: {
          HStack {
            Text("Tester la clé TMDB")
            Spacer()
            if checkingTmdb {
              ProgressView().tint(MovixColors.red)
            }
          }
        }
        .disabled(checkingTmdb || library.effectiveTmdbKey == nil)

        if let tmdbStatusText {
          Text(tmdbStatusText)
            .font(MovixFonts.body(12.5))
            .foregroundColor(MovixColors.soft)
        }
      }

      Section("Réseau & DNS 1.1.1.1") {
        DnsToggleRow(dns: container.dns)

        HStack {
          Text("Miroir API actif")
          Spacer()
          Text(container.activeApiHost)
            .font(MovixFonts.body(13, weight: .medium))
            .foregroundColor(MovixColors.muted)
        }

        Button {
          Task {
            refreshingMirror = true
            await container.refreshApiHost()
            refreshingMirror = false
          }
        } label: {
          HStack {
            Text("Rechercher un miroir actif")
            Spacer()
            if refreshingMirror {
              ProgressView().tint(MovixColors.red)
            }
          }
        }
        .disabled(refreshingMirror)
      }
    }
    .navigationTitle("Réglages")
  }

  private func verifyVip() async {
    guard let key = library.effectiveVipKey else { return }
    checkingVip = true
    vipStatusText = nil
    do {
      let result = try await container.movixApi.checkVip(key: key)
      if result.vip {
        vipStatusText = "VIP actif" + (result.expiresAt.map { " (expire le \($0))" } ?? " (à vie)")
      } else {
        vipStatusText = result.reason ?? "Clé VIP invalide ou expirée."
      }
    } catch {
      vipStatusText = error.localizedDescription
    }
    checkingVip = false
  }

  private func verifyTmdb() async {
    guard let key = library.effectiveTmdbKey else { return }
    checkingTmdb = true
    let valid = await container.tmdb.validateKey(key)
    tmdbStatusText = valid ? "Clé TMDB valide." : "Clé TMDB refusée par TMDB."
    checkingTmdb = false
  }
}

private struct DnsToggleRow: View {
  @ObservedObject var dns: DnsSettingsService

  var body: some View {
    Toggle("DNS-over-HTTPS 1.1.1.1", isOn: Binding(
      get: { dns.isEnabled },
      set: { newValue in
        Task { await dns.setEnabled(newValue) }
      }
    ))
    .disabled(dns.isBusy)

    if let msg = dns.statusMessage {
      Text(msg)
        .font(MovixFonts.body(12))
        .foregroundColor(MovixColors.muted)
    }
  }
}
