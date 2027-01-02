import Foundation

/// Langue choisie dans les réglages, appliquée sans relancer l'appli. Les
/// `Text` la lisent dans l'environnement (`\.locale`) ; les chaînes calculées
/// passent par `L10n.bundle`.
nonisolated enum L10n {
    static var language: AppLanguage { Settings.language.resolved }

    static var bundle: Bundle {
        let code = language == .en ? "en" : "fr"
        if let path = Bundle.main.path(forResource: code, ofType: "lproj"), let bundle = Bundle(path: path) {
            return bundle
        }
        return .main
    }

    static var locale: Locale { Settings.language.locale }

    /// « A et B », « A, B et C ». L'anglais britannique n'a pas de virgule avant « and », comme sur les autres plateformes.
    static func names(_ list: [String], in language: AppLanguage = language) -> String {
        list.formatted(.list(type: .and).locale(Locale(identifier: language == .en ? "en_GB" : "fr")))
    }
}
