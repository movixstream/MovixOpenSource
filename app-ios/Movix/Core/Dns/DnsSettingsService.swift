import Foundation
import NetworkExtension

/// Gestion du profil DNS-over-HTTPS 1.1.1.1 via `NEDNSSettingsManager` (iOS 14+),
/// sans dépendance React Native.
@MainActor
final class DnsSettingsService: ObservableObject {
  @Published private(set) var isEnabled = false
  @Published private(set) var isBusy = false
  @Published private(set) var statusMessage: String?

  private static let dohEndpoint = URL(string: "https://cloudflare-dns.com/dns-query")!
  private static let primaryDNS = "1.1.1.1"
  private static let secondaryDNS = "1.0.0.1"

  func refresh() async {
    let manager = NEDNSSettingsManager.shared()
    do {
      try await loadPreferences(manager)
      isEnabled = manager.isEnabled && (manager.dnsSettings is NEDNSOverHTTPSSettings)
    } catch {
      isEnabled = false
    }
  }

  func setEnabled(_ enable: Bool) async {
    guard !isBusy else { return }
    isBusy = true
    statusMessage = nil
    defer { isBusy = false }

    let manager = NEDNSSettingsManager.shared()
    do {
      try await loadPreferences(manager)
      if enable {
        let settings = NEDNSOverHTTPSSettings(servers: [Self.primaryDNS, Self.secondaryDNS])
        settings.serverURL = Self.dohEndpoint
        manager.dnsSettings = settings
        try await savePreferences(manager)
        try await loadPreferences(manager)
        isEnabled = manager.isEnabled
        if !manager.isEnabled {
          statusMessage = "Profil installé : active-le dans Réglages iOS › Général › VPN et gestion de l'appareil › DNS."
        }
      } else {
        try await removePreferences(manager)
        isEnabled = false
      }
    } catch {
      statusMessage = "Impossible de modifier les réglages DNS (\(error.localizedDescription))."
      await refresh()
    }
  }

  private func loadPreferences(_ manager: NEDNSSettingsManager) async throws {
    try await withCheckedThrowingContinuation { (cont: CheckedContinuation<Void, Error>) in
      manager.loadFromPreferences { error in
        if let error { cont.resume(throwing: error) } else { cont.resume() }
      }
    }
  }

  private func savePreferences(_ manager: NEDNSSettingsManager) async throws {
    try await withCheckedThrowingContinuation { (cont: CheckedContinuation<Void, Error>) in
      manager.saveToPreferences { error in
        if let error { cont.resume(throwing: error) } else { cont.resume() }
      }
    }
  }

  private func removePreferences(_ manager: NEDNSSettingsManager) async throws {
    try await withCheckedThrowingContinuation { (cont: CheckedContinuation<Void, Error>) in
      manager.removeFromPreferences { error in
        if let error { cont.resume(throwing: error) } else { cont.resume() }
      }
    }
  }
}
