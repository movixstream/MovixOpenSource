import Foundation
import Observation
import os

/// Manifeste publié dans le dépôt (`app-tvos/version.json`), au format de
/// celui d'Android TV adapté à tvOS : pas de fichier à télécharger, seulement
/// la page qui explique l'installation. Un champ manquant rend le manifeste
/// invalide, donc « pas de mise à jour ».
nonisolated struct TvUpdateManifest: Decodable, Sendable, Equatable, Identifiable {
    nonisolated struct Notes: Decodable, Sendable, Equatable {
        var fr: String
        var en: String
    }

    var versionCode: Int
    var versionName: String
    var installUrl: String
    var minTvOS: String
    var notes: Notes

    var id: Int { versionCode }

    /// Notes dans la langue de l'appli (français par défaut).
    func notes(english: Bool) -> String { english ? notes.en : notes.fr }
}

/// Règles sans réseau ni réglages : testées seules.
nonisolated enum UpdateRules {
    static let manifestURL = URL(string: "https://raw.githubusercontent.com/movixstream/MovixOpenSource/main/app-tvos/version.json")!

    /// Vérification automatique au plus une fois par jour.
    static let checkInterval: TimeInterval = 24 * 60 * 60

    /// Hôtes acceptés pour la page d'installation (montrée en QR code).
    static let installHosts: Set<String> = ["github.com"]

    /// Manifeste lu et validé, ou `nil` (champ manquant, valeur absurde, adresse refusée).
    static func parse(_ data: Data) -> TvUpdateManifest? {
        guard let m = try? JSONDecoder().decode(TvUpdateManifest.self, from: data),
              m.versionCode > 0,
              !m.versionName.trimmingCharacters(in: .whitespaces).isEmpty,
              osVersion(m.minTvOS) != nil,
              isAllowedInstallURL(m.installUrl) else { return nil }
        return m
    }

    /// `https`, hôte connu, port par défaut, sans identifiants.
    static func isAllowedInstallURL(_ raw: String) -> Bool {
        guard let url = URLComponents(string: raw), url.scheme == "https",
              let host = url.host, installHosts.contains(host),
              url.port == nil || url.port == 443, url.user == nil, url.password == nil else { return false }
        return true
    }

    /// `17` ou `17.2` ou `17.2.1`.
    static func osVersion(_ raw: String) -> OperatingSystemVersion? {
        let parts = raw.split(separator: ".", omittingEmptySubsequences: false).map { Int($0) }
        guard (1...3).contains(parts.count), parts.allSatisfy({ $0 != nil && $0! >= 0 }) else { return nil }
        let n = parts.map { $0! } + [0, 0]
        return OperatingSystemVersion(majorVersion: n[0], minorVersion: n[1], patchVersion: n[2])
    }

    /// Version strictement plus récente, et installable sur ce système.
    static func isUpdate(_ m: TvUpdateManifest, currentBuild: Int, system: OperatingSystemVersion) -> Bool {
        guard m.versionCode > currentBuild, let min = osVersion(m.minTvOS) else { return false }
        return (system.majorVersion, system.minorVersion, system.patchVersion)
            >= (min.majorVersion, min.minorVersion, min.patchVersion)
    }

    /// L'avis ne revient pas pour une version mise de côté (« Plus tard »).
    static func shouldPrompt(_ m: TvUpdateManifest, ignored: Int?) -> Bool {
        ignored.map { m.versionCode > $0 } ?? true
    }

    /// Horloge reculée : on revérifie.
    static func isCheckDue(last: Date?, now: Date) -> Bool {
        guard let last else { return true }
        return now.timeIntervalSince(last) >= checkInterval || now < last
    }
}

/// Avertit qu'une version plus récente de l'appli est publiée. tvOS ne permet
/// pas de l'installer depuis l'appli : l'avis montre les notes et la page
/// d'installation, sans rien bloquer.
@Observable
final class UpdateChecker {
    /// Dernière version plus récente connue (réglages).
    private(set) var available: TvUpdateManifest?
    /// Vérification en cours (réglages).
    private(set) var checking = false
    /// La dernière vérification a réussi sans rien trouver (réglages).
    private(set) var upToDate = false
    /// La dernière vérification a échoué (réglages, après un appui sur le bouton).
    private(set) var failed = false

    /// Avis à montrer : version plus récente que l'utilisateur n'a pas mise de côté.
    var prompt: TvUpdateManifest? {
        guard let available, UpdateRules.shouldPrompt(available, ignored: ignoredVersion) else { return nil }
        return available
    }

    @ObservationIgnored private let fetch: @Sendable () async throws -> Data
    @ObservationIgnored private let defaults: UserDefaults
    @ObservationIgnored private let currentBuild: Int
    @ObservationIgnored private let system: OperatingSystemVersion
    @ObservationIgnored private let now: () -> Date
    private var ignoredVersion: Int?

    private static let lastCheckKey = "movix.update.lastCheck"
    private static let foundKey = "movix.update.found"
    private static let ignoredKey = "movix.update.ignoredVersion"

    init(
        // Fermeture, et non `UpdateChecker.download` : cette forme fait planter le compilateur Swift 6.2.4 (Xcode 26.3).
        fetch: @escaping @Sendable () async throws -> Data = { try await UpdateChecker.download() },
        defaults: UserDefaults = .standard,
        currentBuild: Int = UpdateChecker.bundleBuild,
        system: OperatingSystemVersion = ProcessInfo.processInfo.operatingSystemVersion,
        now: @escaping () -> Date = Date.init
    ) {
        self.fetch = fetch
        self.defaults = defaults
        self.currentBuild = currentBuild
        self.system = system
        self.now = now
        ignoredVersion = defaults.object(forKey: Self.ignoredKey) as? Int
        // Trouvée avant la fermeture de l'appli : montrée tout de suite, sauf si elle est installée depuis.
        available = defaults.data(forKey: Self.foundKey).flatMap(UpdateRules.parse)
            .flatMap { UpdateRules.isUpdate($0, currentBuild: currentBuild, system: system) ? $0 : nil }
    }

    /// Au lancement et au retour au premier plan : vérifie si la dernière date d'un jour ou plus.
    func checkIfDue() async {
        let last = defaults.object(forKey: Self.lastCheckKey) as? Date
        guard UpdateRules.isCheckDue(last: last, now: now()) else { return }
        await check()
    }

    /// Vérifie tout de suite (bouton des réglages). Réseau ou manifeste en
    /// erreur : rien ne change, la prochaine vérification réessaiera.
    @discardableResult
    func check() async -> TvUpdateManifest? {
        guard !checking else { return available }
        checking = true
        defer { checking = false }
        let log = Logger(subsystem: "com.movix.tvos", category: "update")
        guard let data = try? await fetch(), let manifest = UpdateRules.parse(data) else {
            log.warning("manifeste injoignable ou invalide")
            failed = true
            return available
        }
        defaults.set(now(), forKey: Self.lastCheckKey)
        available = UpdateRules.isUpdate(manifest, currentBuild: currentBuild, system: system) ? manifest : nil
        if available == nil { defaults.removeObject(forKey: Self.foundKey) } else { defaults.set(data, forKey: Self.foundKey) }
        upToDate = available == nil
        failed = false
        return available
    }

    /// « Plus tard » : l'avis ne revient qu'avec une version encore plus récente.
    func later() {
        guard let available else { return }
        ignoredVersion = available.versionCode
        defaults.set(available.versionCode, forKey: Self.ignoredKey)
    }

    nonisolated static var bundleBuild: Int {
        (Bundle.main.object(forInfoDictionaryKey: "CFBundleVersion") as? String).flatMap(Int.init) ?? 0
    }

    @concurrent
    nonisolated static func download() async throws -> Data {
        var request = URLRequest(url: UpdateRules.manifestURL, cachePolicy: .reloadIgnoringLocalCacheData, timeoutInterval: 15)
        request.setValue("application/json", forHTTPHeaderField: "Accept")
        let (data, response) = try await URLSession.shared.data(for: request)
        guard (response as? HTTPURLResponse)?.statusCode == 200 else { throw URLError(.badServerResponse) }
        return data
    }
}
