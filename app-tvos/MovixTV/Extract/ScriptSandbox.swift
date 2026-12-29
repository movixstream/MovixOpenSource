import Foundation
import MovixQuickJS

/// Bac à sable des scripts de pages d'hébergeurs (Fsvid, Vidzy) : un QuickJS
/// à part, le moteur que le userscript attend, sans accès à l'appli, aux
/// fichiers ni au réseau. Temps, mémoire et pile sont bornés pour de bon :
/// un script qui dépasse échoue, l'appli continue.
nonisolated final class ScriptSandbox {
    enum Outcome: Equatable {
        /// Valeur en texte ; `nil` pour `undefined` et `null`.
        case value(String?)
        case failure(String)
    }

    private let engine: OpaquePointer

    /// Mémoire accordée quand l'appelant n'en dit rien : pour QuickJS, 0 voudrait dire « sans limite ».
    private static let defaultMemory = 32 << 20

    /// Limites en octets ; `nil` si la mémoire manque.
    init?(memoryLimit: Int, stackLimit: Int) {
        guard let engine = mqjs_create(memoryLimit > 0 ? memoryLimit : Self.defaultMemory, max(0, stackLimit)) else { return nil }
        self.engine = engine
    }

    deinit { mqjs_destroy(engine) }

    /// Exécute `code` dans le contexte, gardé d'un appel à l'autre. Un seul appel à la fois.
    func evaluate(_ code: String, filename: String, milliseconds: Double) -> Outcome {
        var text: UnsafeMutablePointer<CChar>?
        defer { mqjs_free(text) }
        let ok = mqjs_eval(engine, code, code.utf8.count, filename, milliseconds, &text)
        let shown = text.map { String(cString: $0) }
        guard ok else { return .failure(shown.flatMap { $0.isEmpty ? nil : $0 } ?? "error") }
        return .value(shown)
    }
}
