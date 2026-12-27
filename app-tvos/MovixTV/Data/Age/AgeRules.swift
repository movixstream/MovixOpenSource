import Foundation

/// Restriction d'âge des profils enfant, mêmes règles que le site
/// (`src/utils/certificationUtils.ts` et `src/utils/contentAgeFilter.ts`) et
/// qu'Android TV (`AgeRules.kt`).
///
/// Restriction d'un profil : 0 = aucune, sinon 7, 12, 16 ou 18 (âge maximal
/// des titres montrés). Âge d'un titre : celui de sa classification TMDB,
/// `nil` quand TMDB n'en a aucune que l'on sache lire.
nonisolated enum AgeRules {
    /// Valeur de restriction illisible : la plus stricte du site, jamais « aucune ».
    static let unreadableLimit = LinkedProfile.unreadableLimit

    /// Sortie d'un film dans un pays (`/movie/{id}/release_dates`). `type` :
    /// type de sortie TMDB (2 et 3 = en salle).
    struct ReleaseDate: Sendable, Equatable {
        var certification: String?
        var type: Int?
    }

    /// Sorties d'un film dans un pays.
    struct ReleaseCountry: Sendable, Equatable {
        var country: String?
        var dates: [ReleaseDate]
    }

    /// Classifications « tous publics » (âge 0).
    private static let allAges: Set<String> = ["TP", "TP+", "G", "PG", "TV-Y", "TV-G", "TV-PG", "U", "0", "T", "ALL", "L", "AA", "A", "ATP"]

    private static let ages: [String: Int] = [
        "6": 6, "6+": 6,
        "7": 7, "TV-Y7": 7,
        "10": 10,
        "12": 12, "12A": 12, "PG12": 12, "IIB": 12,
        "PG-13": 13, "R13": 13, "R-13": 13, "+13": 13,
        "14": 14, "14A": 14, "14+": 14, "TV-14": 14,
        "15": 15, "MA 15+": 15, "M": 15, "R15+": 15, "K15": 15, "B": 15, "B-15": 15,
        "16": 16, "+16": 16, "NC16": 16, "K-16": 16, "N-16": 16, "16+": 16,
        "R": 17, "TV-MA": 17, "NC-17": 17,
        "18": 18, "18+": 18, "18A": 18, "R18+": 18, "M18": 18, "III": 18, "R-18": 18, "18SG": 18, "N-18": 18, "C": 18, "D": 18,
        "19": 19, "21+": 21,
    ]

    /// Pays lus en premier, dans cet ordre ; les autres suivent dans l'ordre de TMDB.
    private static let movieCountries = ["FR", "US", "GB", "CA"]
    private static let tvCountries = ["FR", "US", "GB", "CA", "JP"]

    /// Âge d'une classification (« 12 », « pg-13 », « TV-MA »…) ; `nil` : vide ou inconnue.
    static func certificationAge(_ certification: String?) -> Int? {
        guard let c = certification?.trimmingCharacters(in: .whitespacesAndNewlines).uppercased(), !c.isEmpty else { return nil }
        if allAges.contains(c) { return 0 }
        return ages[c]
    }

    /// Film : premier pays dont la classification se lit, France d'abord. Dans
    /// un pays, la sortie en salle (types 2 et 3) passe avant les autres sorties classées.
    /// Film, depuis la réponse TMDB (`release_dates`).
    static func movieAge(_ countries: [TmdbReleaseCountry]) -> Int? {
        movieAge(countries.map { c in
            ReleaseCountry(country: c.country, dates: (c.dates ?? []).map { ReleaseDate(certification: $0.certification, type: $0.type) })
        })
    }

    static func movieAge(_ countries: [ReleaseCountry]) -> Int? {
        for country in ordered(countries, movieCountries, country: \.country) {
            let classified = country.dates.filter { !($0.certification ?? "").trimmingCharacters(in: .whitespacesAndNewlines).isEmpty }
            let preferred = classified.first { $0.type == 3 || $0.type == 2 } ?? classified.first
            if let age = certificationAge(preferred?.certification) { return age }
        }
        return nil
    }

    /// Série (`/tv/{id}/content_ratings`) : premier pays dont la classification se lit, France d'abord.
    static func tvAge(_ ratings: [TmdbRating]) -> Int? {
        for rating in ordered(ratings, tvCountries, country: \.country) {
            if let age = certificationAge(rating.rating) { return age }
        }
        return nil
    }

    /// Le titre d'âge `age` est-il visible pour la restriction `limit` ? Sans
    /// restriction, tout. Titre sans classification vérifiée : caché pour un
    /// profil mineur, visible seulement à 18 ans. Sinon : âge ≤ restriction.
    static func allows(limit: Int, age: Int?) -> Bool {
        if limit <= 0 { return true }
        guard let age else { return limit >= 18 }
        return age <= limit
    }

    /// Restriction d'un profil de `GET /api/profiles` : absente ou ≤ 0 = aucune (le site lit `ageRestriction || 0`).
    static func profileLimit(_ value: Int?) -> Int {
        guard let value, value > 0 else { return 0 }
        return value
    }

    /// Restriction du profil `profileId` d'après `profiles` ; `nil` s'il n'y figure pas.
    static func limitOf(profileId: String, profiles: [LinkedProfile]) -> Int? {
        profiles.first { $0.id == profileId }.map { profileLimit($0.ageRestriction) }
    }

    // MARK: Mode enfant réglé sur la télé

    /// Limites proposées sur la télé : désactivé (0), puis 7+, 12+ et 16+. Le
    /// serveur n'accepte que 0, 7, 12, 16 et 18 (toute autre valeur y devient 0).
    /// 18+ ne masque rien de plus que « désactivé » : il n'est pas proposé.
    static let choices = [0, 7, 12, 16]

    /// `choices`, plus la restriction `current` si elle a été posée ailleurs (18+ sur le site) : elle reste affichée comme choisie.
    static func choicesFor(_ current: Int?) -> [Int] {
        guard let current, current > 0, !choices.contains(current) else { return choices }
        return (choices + [current]).sorted()
    }

    /// Mode enfant gardé sur la télé (sans compte relié) : absent ou « 0 » =
    /// désactivé. Une valeur abîmée ne vaut jamais « désactivé » : elle prend
    /// la limite la plus stricte.
    static func storedLimit(_ raw: String?) -> Int {
        let text = raw?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
        if text.isEmpty { return 0 }
        guard let value = Int(text), [0, 7, 12, 16, 18].contains(value) else { return unreadableLimit }
        return value
    }

    private static func ordered<T>(_ all: [T], _ preferred: [String], country: (T) -> String?) -> [T] {
        let first = preferred.compactMap { code in all.first { country($0) == code } }
        return first + all.filter { item in !preferred.contains(country(item) ?? "") }
    }
}
