import Foundation

// Personne (acteur…) : réponse TMDB de /person/{id} et règles de la
// filmographie. Port de app-tv/.../data/tmdb/PersonModels.kt.

nonisolated struct TmdbPerson: Decodable, Sendable {
    var id: Int
    var name: String?
    var biography: String?
    var profilePath: String?
    var birthday: String?
    var deathday: String?
    var placeOfBirth: String?
    var combinedCredits: TmdbCombinedCredits?
    var translations: TmdbPersonTranslations?

    enum CodingKeys: String, CodingKey {
        case id, name, biography, birthday, deathday, translations
        case profilePath = "profile_path"
        case placeOfBirth = "place_of_birth"
        case combinedCredits = "combined_credits"
    }
}

nonisolated struct TmdbCombinedCredits: Decodable, Sendable {
    var cast: [TmdbPersonCredit] = []

    enum CodingKeys: String, CodingKey { case cast }

    init(cast: [TmdbPersonCredit]) {
        self.cast = cast
    }

    init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        // Un rôle illisible ne fait pas tomber toute la filmographie.
        cast = (try c.decodeIfPresent([Lenient<TmdbPersonCredit>].self, forKey: .cast) ?? []).compactMap(\.value)
    }
}

/// Un rôle de la personne : film ou série, avec son personnage.
nonisolated struct TmdbPersonCredit: Decodable, Sendable {
    var id: Int
    var mediaType: String?
    var title: String?
    var name: String?
    var posterPath: String?
    var backdropPath: String?
    var overview: String?
    var voteAverage: Double?
    var voteCount: Int?
    var popularity: Double?
    var releaseDate: String?
    var firstAirDate: String?
    var adult: Bool?
    var genreIds: [Int]?
    var character: String?
    var episodeCount: Int?
    var order: Int?

    enum CodingKeys: String, CodingKey {
        case id, title, name, overview, popularity, adult, character, order
        case mediaType = "media_type"
        case posterPath = "poster_path"
        case backdropPath = "backdrop_path"
        case voteAverage = "vote_average"
        case voteCount = "vote_count"
        case releaseDate = "release_date"
        case firstAirDate = "first_air_date"
        case genreIds = "genre_ids"
        case episodeCount = "episode_count"
    }
}

nonisolated struct TmdbPersonTranslations: Decodable, Sendable {
    var translations: [TmdbPersonTranslation]?
}

nonisolated struct TmdbPersonTranslation: Decodable, Sendable {
    var language: String?
    var data: Biography?

    struct Biography: Decodable, Sendable {
        var biography: String?
    }

    enum CodingKeys: String, CodingKey {
        case data
        case language = "iso_639_1"
    }
}

// MARK: - Modèle de l'appli

/// Écran d'une personne : qui elle est, et les films et séries où elle joue.
nonisolated struct PersonPage: Sendable, Equatable {
    var id: Int
    var name: String
    var profilePath: String?
    var biography: String
    var birthYear: String?
    var deathYear: String?
    var placeOfBirth: String?
    var movies: [PersonCredit]
    var series: [PersonCredit]
}

/// Un titre de la filmographie et le personnage joué (sans « (voice) »).
nonisolated struct PersonCredit: Sendable, Hashable {
    var item: MediaItem
    var character: String?
}

extension TmdbPerson {
    nonisolated func toPersonPage() -> PersonPage {
        let personName = name ?? ""
        // Un titre revient une fois par crédit (personnage, saison…) : on le garde
        // une fois, avec son premier vrai personnage et son plus grand nombre d'épisodes.
        var order: [String] = []
        var groups: [String: [PersonRole]] = [:]
        for (index, credit) in (combinedCredits?.cast ?? []).enumerated() {
            guard let role = credit.toRole(personName: personName, index: index) else { continue }
            if groups[role.item.key] == nil { order.append(role.item.key) }
            groups[role.item.key, default: []].append(role)
        }
        let roles: [PersonRole] = order.compactMap { key in
            guard let same = groups[key], var first = same.first else { return nil }
            first.character = same.lazy.compactMap(\.character).first
            first.votes = same.map(\.votes).max() ?? 0
            first.episodes = same.compactMap(\.episodes).max()
            return first
        }
        // Les plus connus d'abord (votes TMDB, plus stables que la popularité du moment).
        func known(_ a: PersonRole, _ b: PersonRole) -> Bool {
            if a.votes != b.votes { return a.votes > b.votes }
            if a.popularity != b.popularity { return a.popularity > b.popularity }
            return a.index < b.index
        }
        let movies = roles.filter { $0.item.type == .movie }.sorted(by: known)
        // Séries : les rôles récurrents avant les passages d'un épisode, même dans une série célèbre.
        let series = roles.filter { $0.item.type == .tv }.sorted { a, b in
            a.isGuest != b.isGuest ? !a.isGuest : known(a, b)
        }
        let own = biography?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
        // Biographie souvent absente en français : l'anglais, déjà reçu, la remplace.
        let english = translations?.translations?.first { $0.language == "en" }?.data?.biography?
            .trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
        let place = placeOfBirth?.trimmingCharacters(in: .whitespacesAndNewlines)
        return PersonPage(
            id: id,
            name: personName,
            profilePath: profilePath,
            biography: own.isEmpty ? english : own,
            birthYear: TmdbItem.year(birthday),
            deathYear: TmdbItem.year(deathday),
            placeOfBirth: place?.isEmpty == false ? place : nil,
            movies: movies.map(\.credit),
            series: series.map(\.credit)
        )
    }
}

private nonisolated struct PersonRole {
    var item: MediaItem
    var character: String?
    var votes: Int
    var popularity: Double
    var episodes: Int?
    /// Rang dans la réponse : départage les égalités sans changer l'ordre reçu.
    var index: Int

    /// Un seul épisode : rôle invité. Nombre inconnu : on ne suppose rien.
    var isGuest: Bool { episodes.map { $0 < 2 } ?? false }
    var credit: PersonCredit { PersonCredit(item: item, character: character) }
}

extension TmdbPersonCredit {
    fileprivate nonisolated func toRole(personName: String, index: Int) -> PersonRole? {
        let type: MediaType
        switch mediaType {
        case "movie": type = .movie
        case "tv": type = .tv
        default: return nil
        }
        if adult == true || posterPath == nil { return nil }
        if let genreIds {
            if genreIds.contains(where: PersonRules.nonFictionGenres.contains) { return nil }
            // Série sans aucun genre : cérémonie ou émission spéciale (Oscars…), où
            // l'acteur « joue » son personnage le temps d'un sketch.
            if type == .tv && genreIds.isEmpty { return nil }
        }
        let date = [releaseDate, firstAirDate].compactMap { $0 }.first { !$0.trimmingCharacters(in: .whitespaces).isEmpty }
        let votes = voteCount ?? 0
        // Projet seulement annoncé (« Untitled… ») : ni date ni vote.
        if date == nil && votes == 0 { return nil }
        if PersonRules.isNotARole(character: character, personName: personName, order: order) { return nil }
        let label = (type == .movie ? title ?? name : name ?? title)?.trimmingCharacters(in: .whitespaces) ?? ""
        guard !label.isEmpty else { return nil }
        let item = MediaItem(
            id: id,
            type: type,
            title: label,
            posterPath: posterPath,
            backdropPath: backdropPath,
            overview: overview ?? "",
            rating: voteAverage.flatMap { $0 > 0 ? $0 : nil },
            year: TmdbItem.year(date)
        )
        return PersonRole(item: item, character: PersonRules.cleanCharacter(character), votes: votes,
                          popularity: popularity ?? 0, episodes: episodeCount, index: index)
    }
}

/// Règles des rôles, les mêmes que la carte des liens du site
/// (src/services/cineGraph/build.ts) et l'appli Android TV.
nonisolated enum PersonRules {
    /// Talk-shows, journaux, télé-réalité, documentaires : on y est soi-même, on n'y joue pas.
    static let nonFictionGenres: Set<Int> = [10767, 10763, 10764, 99]

    static let selfRoles: Set<String> = [
        "self", "himself", "herself", "themselves", "themself", "myself", "yourself",
        "host", "co-host", "guest", "guest host", "presenter", "interviewee", "contestant",
        "lui-même", "elle-même", "eux-mêmes", "elles-mêmes", "soi-même",
        "présentateur", "présentatrice", "invité", "invitée",
    ]
    static let narratorRoles: Set<String> = ["narrator", "narration", "narrateur", "narratrice"]

    /// Apparitions qui ne sont pas un rôle : non créditées, images d'archives, caméos.
    private static let notARole = #"uncredited|non crédité|archive footage|archival footage|archive sound|\(archive\)|images d'archives?|\bcameo\b"#
    private static let voice = #"\b(?:voice|voix)\b"#
    private static let voiceMention = #"\s*\((?:voice|voix)\)"#
    private static let parentheses = #"\([^)]*\)"#
    private static let segments = #"\s+[-–—]\s+|\s*[/:]\s*"#

    /// Personnage sans la mention « (voice) » ; vide : aucun.
    static func cleanCharacter(_ character: String?) -> String? {
        guard let character else { return nil }
        let clean = character.replacingOccurrences(of: voiceMention, with: "", options: [.regularExpression, .caseInsensitive])
            .trimmingCharacters(in: .whitespacesAndNewlines)
        return clean.isEmpty ? nil : clean
    }

    /// Vrai quand le « personnage » n'en est pas un : la personne joue son propre
    /// rôle (Self, Lui-même, son propre nom), présente, raconte hors champ, ou
    /// n'apparaît qu'en caméo non crédité ou en images d'archives.
    static func isNotARole(character: String?, personName: String, order: Int?) -> Bool {
        guard let character, !character.trimmingCharacters(in: .whitespaces).isEmpty else { return false }
        if matches(character, notARole) { return true }
        let name = personName.trimmingCharacters(in: .whitespaces).lowercased()
        let voiced = matches(character, voice)
        let parts = character.lowercased()
            .replacingOccurrences(of: parentheses, with: " ", options: .regularExpression)
            .replacingOccurrences(of: segments, with: "\u{1}", options: .regularExpression)
            .split(separator: "\u{1}")
            .map { $0.trimmingCharacters(in: .whitespaces) }
            .filter { !$0.isEmpty }
        return parts.contains { segment in
            selfRoles.contains(segment) || (!name.isEmpty && segment == name) ||
                // Un narrateur hors champ ne joue pas… sauf le héros qui raconte
                // en tête d'affiche (le « Narrator » d'Edward Norton dans Fight Club).
                (narratorRoles.contains(segment) && (voiced || order == nil || order! > 2))
        }
    }

    private static func matches(_ text: String, _ pattern: String) -> Bool {
        text.range(of: pattern, options: [.regularExpression, .caseInsensitive]) != nil
    }
}

/// Réponse de /find/{imdb_id} : le titre TMDB d'un identifiant IMDb.
nonisolated struct TmdbFind: Decodable, Sendable {
    var movies: [TmdbItem] = []
    var tv: [TmdbItem] = []

    enum CodingKeys: String, CodingKey {
        case movies = "movie_results"
        case tv = "tv_results"
    }

    init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        movies = (try c.decodeIfPresent([Lenient<TmdbItem>].self, forKey: .movies) ?? []).compactMap(\.value)
        tv = (try c.decodeIfPresent([Lenient<TmdbItem>].self, forKey: .tv) ?? []).compactMap(\.value)
    }

    /// Premier titre montrable (avec affiche, pas pour adultes), type compris.
    var firstTitle: TmdbItem? {
        let typed = movies.map { var m = $0; m.mediaType = "movie"; return m } + tv.map { var t = $0; t.mediaType = "tv"; return t }
        return typed.first { $0.adult != true && $0.posterPath != nil }
    }
}
