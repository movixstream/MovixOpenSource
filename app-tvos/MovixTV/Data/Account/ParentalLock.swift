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

    /// Refus du serveur, d'après le `code` de sa réponse.
    static func outcome(refusal: String?) -> ParentalLock.Outcome {
        switch refusal {
        case "PARENTAL_CODE_WRONG", "PARENTAL_CODE_REQUIRED": .wrong
        case "PARENTAL_CODE_WAIT": .wait
        default: .offline
        }
    }

    /// Limite à garder sur la télé quand le compte relié disparaît : la plus
    /// stricte entre celle du profil (inconnue : la plus stricte du site) et celle de la télé.
    static func limitAfterSignOut(profile: Int?, local: Int) -> Int {
        let profile = profile ?? AgeRules.unreadableLimit
        guard profile > 0 else { return local }
        return local > 0 ? min(profile, local) : profile
    }
}

/// Code parental, facultatif. Télé reliée : celui du compte, gardé et vérifié
/// par le serveur (`ask`). Télé sans compte : le sien. Sous une limite d'âge, il
/// est demandé pour lever la limite, passer sur un profil moins limité, gérer
/// les profils, relier ou délier un compte.
///
/// Rangé avec le réglage du mode enfant (UserDefaults) et non dans le
/// Trousseau, qui survit à une désinstallation : réinstaller l'appli est le
/// recours en cas d'oubli sur une télé sans compte.
@Observable
final class ParentalLock {
    /// `offline` : le serveur n'a pas pu répondre.
    nonisolated enum Outcome: String, Equatable, Sendable { case ok, wrong, wait, offline }

    static let codeKey = "movix_tv_parental_code"
    static let failuresKey = "movix_tv_parental_failures"
    static let blockedKey = "movix_tv_parental_blocked_until"
    static let failedAtKey = "movix_tv_parental_failed_at"
    /// Le compte relié a un code.
    static let accountKey = "movix_tv_parental_account"
    static let maxFailures = 5
    static let pause: TimeInterval = 60
    /// Erreurs oubliées après un jour, comme pour le code du compte.
    static let memory: TimeInterval = 24 * 60 * 60

    private(set) var hasCode: Bool
    /// Le compte relié a un code.
    private(set) var ofAccount: Bool
    /// Change avec le code : une réponse demandée avant ne compte plus.
    @ObservationIgnored private(set) var version = 0
    /// Demande au serveur du compte ; `nil` sans compte relié.
    @ObservationIgnored var ask: (_ method: String, _ current: String?, _ code: String?) async -> Outcome? = { _, _, _ in nil }

    @ObservationIgnored private let defaults: UserDefaults
    @ObservationIgnored private let now: () -> Date

    init(defaults: UserDefaults = .standard, now: @escaping () -> Date = { .now }) {
        self.defaults = defaults
        self.now = now
        ofAccount = defaults.bool(forKey: Self.accountKey)
        hasCode = defaults.bool(forKey: Self.accountKey) || defaults.string(forKey: Self.codeKey) != nil
    }

    /// Le serveur répond : le compte a-t-il un code ? Celui de la télé reste tant
    /// que le compte n'en a pas eu. `seen` : `version` au moment de la demande.
    func noteAccountCode(_ has: Bool, seen: Int? = nil) {
        guard (seen ?? version) == version, has != ofAccount else { return }
        if has { setOfAccount(true) } else { forget() }
    }

    /// Compte délié : le dernier code donné, s'il y en a un, reste celui de la télé.
    func noteUnlinked() { setOfAccount(false) }

    private func setOfAccount(_ value: Bool) {
        defaults.set(value, forKey: Self.accountKey)
        ofAccount = value
        hasCode = value || defaults.string(forKey: Self.codeKey) != nil
    }

    /// Le profil est limité : réglages du compte et des profils sous code.
    func locks(limit: Int?) -> Bool { hasCode && limit != 0 }

    /// Ce changement de limite demande-t-il le code ?
    func guards(from current: Int?, to target: Int) -> Bool {
        hasCode && ParentalRules.loosens(from: current, to: target)
    }

    /// Télé reliée : le code devient celui du compte, qui demande l'actuel (`current`) s'il en a un.
    @discardableResult
    func set(_ code: String, replacing current: String? = nil) async -> Outcome {
        guard ParentalRules.isValid(code) else { return .wrong }
        let outcome = await ask("PUT", current, code)
        if let outcome, outcome != .ok { return outcome }
        version += 1
        keep(code)
        if outcome != nil { setOfAccount(true) }
        return .ok
    }

    /// Garde l'empreinte de `code` sur la télé.
    private func keep(_ code: String) {
        let salt = UUID().uuidString
        defaults.set("\(salt):\(Self.digest(code, salt: salt))", forKey: Self.codeKey)
        forgetFailures()
        hasCode = true
    }

    func remove(_ current: String) async -> Outcome {
        let outcome = ofAccount ? await ask("DELETE", current, nil) ?? .ok : .ok
        if outcome == .ok { forget() }
        return outcome
    }

    private func forget() {
        version += 1
        defaults.removeObject(forKey: Self.codeKey)
        forgetFailures()
        setOfAccount(false)
    }

    /// Cinq erreurs, puis une minute d'attente après chaque nouvelle erreur.
    /// Le compte est gardé : relancer l'appli ne le remet pas à zéro.
    /// `trustingCopy` : serveur muet, le dernier code donné sur la télé suffit.
    func check(_ code: String, trustingCopy: Bool = false) async -> Outcome {
        if ofAccount, let outcome = await ask("POST", code, nil) {
            if outcome == .ok { keep(code) }
            if outcome != .offline || !trustingCopy || defaults.string(forKey: Self.codeKey) == nil { return outcome }
        }
        guard !isBlocked else { return .wait }
        let parts = (defaults.string(forKey: Self.codeKey) ?? "").split(separator: ":", maxSplits: 1).map(String.init)
        if parts.count == 2, Self.digest(code, salt: parts[0]) == parts[1] {
            forgetFailures()
            return .ok
        }
        let at = now().timeIntervalSince1970
        let recent = at - defaults.double(forKey: Self.failedAtKey) < Self.memory
        let failures = (recent ? defaults.integer(forKey: Self.failuresKey) : 0) + 1
        defaults.set(failures, forKey: Self.failuresKey)
        defaults.set(at, forKey: Self.failedAtKey)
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
        defaults.removeObject(forKey: Self.failedAtKey)
        defaults.removeObject(forKey: Self.blockedKey)
    }

    private static func digest(_ code: String, salt: String) -> String {
        SHA256.hash(data: Data((salt + code).utf8)).map { String(format: "%02x", $0) }.joined()
    }
}
