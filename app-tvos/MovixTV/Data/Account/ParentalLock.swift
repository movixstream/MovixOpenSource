import CryptoKit
import Foundation
import Observation

/// Quand le code parental est demandé.
nonisolated enum ParentalRules {
    static let length = 4

    static func isValid(_ code: String) -> Bool {
        code.count == length && code.allSatisfy { ("0"..."9").contains($0) }
    }

    /// Passer de la limite `current` à `target` montre-t-il plus de titres ?
    /// Limite inconnue (`nil`) : oui, par prudence. 0 : aucune limite.
    static func loosens(from current: Int?, to target: Int) -> Bool {
        guard let current else { return true }
        return current > 0 && (target <= 0 || target > current)
    }

    /// Limite à garder sur la télé quand le compte relié disparaît : la plus
    /// stricte entre celle du profil (inconnue : la plus stricte du site) et celle de la télé.
    static func limitAfterSignOut(profile: Int?, local: Int) -> Int {
        let profile = profile ?? AgeRules.unreadableLimit
        guard profile > 0 else { return local }
        return local > 0 ? min(profile, local) : profile
    }
}

/// Code parental de la télé, propre à l'Apple TV : ni Android TV ni le site
/// n'en ont. Sous une limite d'âge, il est demandé pour lever la limite, passer
/// sur un profil moins limité, gérer les profils, relier ou délier un compte.
///
/// Rangé avec le réglage du mode enfant (UserDefaults) et non dans le
/// Trousseau, qui survit à une désinstallation : réinstaller l'appli est le
/// recours en cas d'oubli.
@Observable
final class ParentalLock {
    enum Outcome: Equatable { case ok, wrong, wait }

    static let codeKey = "movix_tv_parental_code"
    static let failuresKey = "movix_tv_parental_failures"
    static let blockedKey = "movix_tv_parental_blocked_until"
    static let maxFailures = 5
    static let pause: TimeInterval = 60

    private(set) var hasCode: Bool

    @ObservationIgnored private let defaults: UserDefaults
    @ObservationIgnored private let now: () -> Date

    init(defaults: UserDefaults = .standard, now: @escaping () -> Date = { .now }) {
        self.defaults = defaults
        self.now = now
        hasCode = defaults.string(forKey: Self.codeKey) != nil
    }

    /// Le profil est limité : réglages du compte et des profils sous code.
    func locks(limit: Int?) -> Bool { hasCode && limit != 0 }

    /// Ce changement de limite demande-t-il le code ?
    func guards(from current: Int?, to target: Int) -> Bool {
        hasCode && ParentalRules.loosens(from: current, to: target)
    }

    @discardableResult
    func set(_ code: String) -> Bool {
        guard ParentalRules.isValid(code) else { return false }
        let salt = UUID().uuidString
        defaults.set("\(salt):\(Self.digest(code, salt: salt))", forKey: Self.codeKey)
        forgetFailures()
        hasCode = true
        return true
    }

    func remove() {
        defaults.removeObject(forKey: Self.codeKey)
        forgetFailures()
        hasCode = false
    }

    /// Cinq erreurs, puis une minute d'attente après chaque nouvelle erreur.
    /// Le compte est gardé : relancer l'appli ne le remet pas à zéro.
    func check(_ code: String) -> Outcome {
        guard !isBlocked else { return .wait }
        let parts = (defaults.string(forKey: Self.codeKey) ?? "").split(separator: ":", maxSplits: 1).map(String.init)
        if parts.count == 2, Self.digest(code, salt: parts[0]) == parts[1] {
            forgetFailures()
            return .ok
        }
        let failures = defaults.integer(forKey: Self.failuresKey) + 1
        defaults.set(failures, forKey: Self.failuresKey)
        guard failures >= Self.maxFailures else { return .wrong }
        defaults.set(now().addingTimeInterval(Self.pause).timeIntervalSince1970, forKey: Self.blockedKey)
        return .wait
    }

    private var isBlocked: Bool {
        let left = defaults.double(forKey: Self.blockedKey) - now().timeIntervalSince1970
        // Plus long que la pause : l'horloge a reculé, l'attente n'a plus de sens.
        return left > 0 && left <= Self.pause
    }

    private func forgetFailures() {
        defaults.removeObject(forKey: Self.failuresKey)
        defaults.removeObject(forKey: Self.blockedKey)
    }

    private static func digest(_ code: String, salt: String) -> String {
        SHA256.hash(data: Data((salt + code).utf8)).map { String(format: "%02x", $0) }.joined()
    }
}
