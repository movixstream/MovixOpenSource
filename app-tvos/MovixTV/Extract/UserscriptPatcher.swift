import Foundation

/// Seules retouches du userscript amont, faites au chargement (le fichier
/// reste celui de MovixOpenSource). Une retouche qui ne trouve plus sa cible
/// est signalée et ignorée : l'extraction concernée échoue proprement.
/// Port de `UserscriptPatcher.kt` d'Android TV.
nonisolated enum UserscriptPatcher {
    struct Patch: Sendable {
        var name: String
        var find: String
        var replace: String
    }

    static let patches: [Patch] = [
        // Fsvid / Vidzy : second contexte JavaScriptCore au lieu du QuickJS WebAssembly de jsDelivr.
        Patch(
            name: "quickjs-natif",
            find: "quickJsApi = await loadFsvidVidzyQuickJsFromCdn();",
            replace: "quickJsApi = globalThis.__movixNativeQJS || await loadFsvidVidzyQuickJsFromCdn();"
        ),
    ]

    struct Result: Sendable {
        var source: String
        var missing: [String]
    }

    static func apply(_ source: String) -> Result {
        var out = source
        var missing: [String] = []
        for patch in patches {
            if out.contains(patch.find) {
                out = out.replacingOccurrences(of: patch.find, with: patch.replace)
            } else {
                missing.append(patch.name)
            }
        }
        return Result(source: out, missing: missing)
    }
}
