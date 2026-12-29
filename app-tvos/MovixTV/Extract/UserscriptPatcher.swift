import Foundation

/// Seules retouches du userscript commun (`userscript/movix.user.js`, embarqué
/// tel quel par le projet Xcode), faites au chargement. Une retouche qui ne
/// trouve plus sa cible est signalée et ignorée ; un test vérifie qu'elles
/// s'appliquent toutes au script actuel.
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
        // Le script s'arrête hors des domaines du site ; ici il n'y a pas de page, l'hôte est fictif.
        Patch(
            name: "domaine-du-site",
            find: "if (typeof GM_info !== \"undefined\" && !isSiteHost(siteDomainsHostname)) {",
            replace: "if (false) {"
        ),
        // Liste des domaines du site relue toutes les heures : sans objet sur la télé.
        Patch(
            name: "liste-des-domaines",
            find: "  refreshSiteDomainsWhenDue();\n  if (typeof setInterval === \"function\") {",
            replace: "  if (false) {"
        ),
        // 3 s suffisent à un navigateur, pas à JavaScriptCore sans JIT : le délai de `ExtractorRuntime` décide.
        Patch(
            name: "delai-d-extraction",
            find: "const EXTRACT_TIMEOUT_MS = 3000;",
            replace: "const EXTRACT_TIMEOUT_MS = 60000;"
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
