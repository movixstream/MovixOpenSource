import Foundation

// MARK: La carte

nonisolated enum CineKind: String, Sendable, Hashable {
    case movie, tv, person
}

/// Film, série ou artiste ; les images sont des chemins TMDB.
nonisolated struct CineEntity: Hashable, Sendable, Identifiable {
    var kind: CineKind
    var tmdbId: Int
    var title: String
    var image: String?
    var backdrop: String?
    var year: String?
    var rating: Double?
    var overview: String?
    /// Artiste trouvé par la recherche : quelques titres connus.
    var knownFor: String?

    var id: String { "\(kind.rawValue)-\(tmdbId)" }

    /// `nil` pour un artiste.
    var item: MediaItem? {
        guard kind != .person else { return nil }
        return MediaItem(id: tmdbId, type: kind == .tv ? .tv : .movie, title: title, posterPath: image, backdropPath: backdrop,
                         overview: overview ?? "", rating: rating, year: year)
    }

    init(kind: CineKind, tmdbId: Int, title: String, image: String? = nil, backdrop: String? = nil, year: String? = nil, rating: Double? = nil,
         overview: String? = nil, knownFor: String? = nil) {
        self.kind = kind
        self.tmdbId = tmdbId
        self.title = title
        self.image = image
        self.backdrop = backdrop
        self.year = year
        self.rating = rating
        self.overview = overview
        self.knownFor = knownFor
    }

    init(_ item: MediaItem) {
        self.init(kind: item.type == .tv ? .tv : .movie, tmdbId: item.id, title: item.title, image: item.posterPath, backdrop: item.backdropPath,
                  year: item.year, rating: item.rating, overview: item.overview)
    }

    var member: CastMember { CastMember(id: tmdbId, name: title, character: nil, profilePath: image) }
}

nonisolated enum CineZoneKind: Sendable, Hashable {
    /// Autour d'une œuvre.
    case team, saga, director, cast, mood
    /// Autour d'un artiste.
    case roles, crew, partners, directors
}

nonisolated enum CineJob: Sendable, Hashable { case director, creator, writer }

/// Pourquoi un élément est sur la carte.
nonisolated enum CineReason: Sendable, Hashable {
    /// A réalisé, créé ou écrit l'œuvre au centre.
    case crew(CineJob)
    /// Joue dans l'œuvre au centre, ou œuvre où joue l'artiste au centre.
    case plays(String?)
    /// Œuvre que l'artiste au centre a réalisée, créée ou écrite.
    case crewOn(CineJob)
    case saga(name: String, part: Int, parts: Int)
    case sameDirector([CineEntity], CineJob)
    case sharedCast([CineEntity])
    case themes(keywords: [String], genres: [String])
    /// Œuvres faites avec l'artiste au centre.
    case together([CineEntity])
}

nonisolated struct CineItem: Sendable, Identifiable {
    var entity: CineEntity
    var zone: CineZoneKind
    /// La première est celle de la zone, les autres sont des liens en plus.
    var reasons: [CineReason]
    /// Éléments de la carte liés à celui-ci, dans les deux sens.
    var related: [String] = []

    var id: String { entity.id }
}

nonisolated struct CineZone: Sendable, Identifiable {
    var kind: CineZoneKind
    var items: [String]
    /// Personnes qui expliquent la zone, et leur métier.
    var people: [CineEntity] = []
    var job: CineJob?
    var saga: String?

    var id: CineZoneKind { kind }
}

nonisolated struct CineMap: Sendable {
    var root: CineEntity
    var genres: [String] = []
    /// Artiste surtout derrière la caméra : ses partenaires sont les acteurs qu'il dirige.
    var directs = false
    /// Zones dans l'ordre d'affichage, jamais vides.
    var zones: [CineZone]
    var items: [String: CineItem]

    func items(of zone: CineZone) -> [CineItem] { zone.items.compactMap { items[$0] } }
}

// MARK: Réponses de TMDB

/// Liste dont une entrée illisible est sautée.
nonisolated struct CineList<T: Decodable & Sendable>: Decodable, Sendable {
    var values: [T]
    init(_ values: [T] = []) { self.values = values }
    init(from decoder: Decoder) throws { values = try [Lenient<T>](from: decoder).compactMap(\.value) }
}

/// Œuvre d'une liste, d'une filmographie ou d'une recherche.
nonisolated struct CineRawWork: Decodable, Sendable {
    var id: Int
    var mediaType: String?
    var title: String?
    var name: String?
    var posterPath: String?
    var backdropPath: String?
    var profilePath: String?
    var releaseDate: String?
    var firstAirDate: String?
    var voteAverage: Double?
    var voteCount: Int?
    var overview: String?
    var genreIds: [Int]?
    var adult: Bool?
    var character: String?
    var order: Int?
    var episodeCount: Int?
    var job: String?
    var knownFor: CineList<CineRawWork>?

    enum CodingKeys: String, CodingKey {
        case id, title, name, overview, adult, character, order, job
        case mediaType = "media_type", posterPath = "poster_path", backdropPath = "backdrop_path", profilePath = "profile_path"
        case releaseDate = "release_date", firstAirDate = "first_air_date", voteAverage = "vote_average", voteCount = "vote_count"
        case genreIds = "genre_ids", episodeCount = "episode_count", knownFor = "known_for"
    }

    var votes: Int { voteCount ?? 0 }
    var date: String { [releaseDate, firstAirDate].compactMap { $0 }.first { !$0.isEmpty } ?? "" }
    /// Projet annoncé, sans date ni vote : pas encore une œuvre.
    var announced: Bool { date.isEmpty && votes == 0 }

    func kind(_ fallback: CineKind? = nil) -> CineKind? {
        let kind = mediaType.map(CineKind.init(rawValue:)) ?? fallback
        return kind == .person ? nil : kind
    }

    func entity(_ kind: CineKind) -> CineEntity {
        let names = kind == .movie ? [title, name] : [name, title]
        return CineEntity(kind: kind, tmdbId: id, title: names.compactMap { $0 }.first { !$0.isEmpty } ?? "", image: posterPath, backdrop: backdropPath,
                          year: date.count >= 4 ? String(date.prefix(4)) : nil, rating: voteAverage.flatMap { $0 > 0 ? $0 : nil },
                          overview: overview.flatMap { $0.isEmpty ? nil : $0 })
    }
}

/// Personne d'une distribution ou d'une équipe.
nonisolated struct CineRawMember: Decodable, Sendable {
    struct Role: Decodable, Sendable {
        var character: String?
        var episodeCount: Int?
        enum CodingKeys: String, CodingKey { case character, episodeCount = "episode_count" }
    }

    var id: Int
    var name: String
    var profilePath: String?
    var popularity: Double?
    var character: String?
    var order: Int?
    var job: String?
    /// Séries : un rôle par personnage.
    var roles: [Role]?

    enum CodingKeys: String, CodingKey { case id, name, popularity, character, order, job, roles, profilePath = "profile_path" }

    /// Personnage du film, ou celui de la série aux plus d'épisodes.
    var mainCharacter: String? {
        guard let roles else { return character }
        var best: Role?
        for role in roles where best == nil || (role.episodeCount ?? 0) > (best?.episodeCount ?? 0) { best = role }
        return best?.character
    }

    var entity: CineEntity { CineEntity(kind: .person, tmdbId: id, title: name, image: profilePath) }
}

nonisolated struct CineRawCredits: Decodable, Sendable {
    var cast: CineList<CineRawMember>?
    var crew: CineList<CineRawMember>?
}

nonisolated struct CineRawCareer: Decodable, Sendable {
    var cast: CineList<CineRawWork>?
    var crew: CineList<CineRawWork>?
}

nonisolated struct CineRawKeywords: Decodable, Sendable {
    var keywords: [Genre]?
    var results: [Genre]?
    var all: [Genre] { keywords ?? results ?? [] }
}

nonisolated struct CineRawCollection: Decodable, Sendable {
    var id: Int
    var name: String?
    var parts: CineList<CineRawWork>?
}

nonisolated struct CineRawDetails: Decodable, Sendable {
    var work: CineRawWork
    var genres: [Genre]?
    var collection: CineRawCollection?
    var credits: CineRawCredits?
    var aggregateCredits: CineRawCredits?
    var createdBy: CineList<CineRawMember>?
    var keywords: CineRawKeywords?
    var similar: CineRawResults?
    var recommendations: CineRawResults?

    enum CodingKeys: String, CodingKey {
        case genres, credits, keywords, similar, recommendations
        case collection = "belongs_to_collection", aggregateCredits = "aggregate_credits", createdBy = "created_by"
    }

    init(from decoder: Decoder) throws {
        work = try CineRawWork(from: decoder)
        let c = try decoder.container(keyedBy: CodingKeys.self)
        genres = try? c.decodeIfPresent([Genre].self, forKey: .genres)
        collection = try? c.decodeIfPresent(CineRawCollection.self, forKey: .collection)
        credits = try? c.decodeIfPresent(CineRawCredits.self, forKey: .credits)
        aggregateCredits = try? c.decodeIfPresent(CineRawCredits.self, forKey: .aggregateCredits)
        createdBy = try? c.decodeIfPresent(CineList<CineRawMember>.self, forKey: .createdBy)
        keywords = try? c.decodeIfPresent(CineRawKeywords.self, forKey: .keywords)
        similar = try? c.decodeIfPresent(CineRawResults.self, forKey: .similar)
        recommendations = try? c.decodeIfPresent(CineRawResults.self, forKey: .recommendations)
    }
}

nonisolated struct CineRawResults: Decodable, Sendable {
    var results: CineList<CineRawWork>?
}

nonisolated struct CineRawPerson: Decodable, Sendable {
    var id: Int
    var name: String
    var profilePath: String?
    var biography: String?
    var department: String?
    var career: CineRawCareer?

    enum CodingKeys: String, CodingKey {
        case id, name, biography, profilePath = "profile_path", department = "known_for_department", career = "combined_credits"
    }
}

// MARK: Construction

/// Range les réponses de TMDB en zones et attache à chaque élément la raison de
/// sa présence. Mêmes règles que le site (src/services/cineGraph/build.ts), sans réseau.
nonisolated enum CineGraph {
    /// En dessous, l'œuvre est trop confidentielle pour la carte.
    static let minVotes = 50

    private static func limit(_ zone: CineZoneKind) -> Int {
        switch zone {
        case .team, .mood, .crew, .partners: 8
        case .saga, .director, .cast, .roles: 10
        case .directors: 6
        }
    }

    private static let selfPlaying = PersonRules.nonFictionGenres
    /// Pour les métiers, un documentaire réalisé reste une vraie œuvre.
    private static let talk: Set<Int> = [10767, 10763, 10764]

    // MARK: Choix faits avant les requêtes secondaires

    struct Team {
        /// Réalisateurs d'un film ou créateurs d'une série, deux au plus.
        var directors: [CineRawMember]
        /// Six têtes d'affiche.
        var actors: [CineRawMember]
        var job: CineJob

        var people: [CineRawMember] { (directors + actors).unique(by: \.id) }
    }

    static func team(_ kind: CineKind, _ details: CineRawDetails) -> Team {
        let directors = kind == .movie ? (details.credits?.crew?.values ?? []).filter { $0.job == "Director" } : details.createdBy?.values ?? []
        // Séries : la liste est triée par présence à l'écran ; `order` y reflète la première saison.
        let cast = kind == .movie
            ? (details.credits?.cast?.values ?? []).ranked { $0.order ?? .max < $1.order ?? .max }
            : (details.aggregateCredits?.cast?.values ?? []).map { var member = $0; member.order = nil; return member }
        return Team(directors: Array(directors.unique(by: \.id).prefix(2)), actors: Array(cast.unique(by: \.id).prefix(6)),
                    job: kind == .movie ? .director : .creator)
    }

    struct Candidate {
        var kind: CineKind
        var raw: CineRawWork
        var key: String { "\(kind.rawValue)-\(raw.id)" }
    }

    /// Dix recommandations puis dix œuvres similaires, sans doublon.
    static func moodCandidates(_ kind: CineKind, _ details: CineRawDetails) -> [Candidate] {
        var seen: Set<String> = ["\(kind.rawValue)-\(details.work.id)"]
        var out: [Candidate] = []
        for list in [details.recommendations, details.similar] {
            var taken = 0
            for raw in list?.results?.values ?? [] where taken < 10 {
                guard let kind = raw.kind(kind), raw.adult != true, raw.votes >= minVotes else { continue }
                let candidate = Candidate(kind: kind, raw: raw)
                guard seen.insert(candidate.key).inserted else { continue }
                out.append(candidate)
                taken += 1
            }
        }
        return out
    }

    /// Œuvres dont lire la distribution pour la carte d'un artiste.
    static func sources(_ person: CineRawPerson) -> [Candidate] { career(person).sources }

    // MARK: Rôles et métiers

    private static func label(_ character: String?, _ name: String, _ order: Int?) -> String? {
        PersonRules.isNotARole(character: character, personName: name, order: order) ? nil : PersonRules.cleanCharacter(character)
    }

    /// Un vrai rôle de fiction : ni talk-show ni documentaire, ni simple passage.
    private static func isRealRole(_ credit: CineRawWork, _ kind: CineKind, _ name: String) -> Bool {
        if credit.adult == true || credit.genreIds?.contains(where: selfPlaying.contains) == true { return false }
        // Un seul épisode : rôle invité. Aucun genre : cérémonie ou émission spéciale.
        if kind == .tv, (credit.episodeCount ?? 0) < 2 || credit.genreIds?.isEmpty == true { return false }
        return !PersonRules.isNotARole(character: credit.character, personName: name, order: credit.order)
    }

    private static func job(_ credit: CineRawWork, _ kind: CineKind) -> CineJob? {
        switch (credit.job, kind) {
        case ("Director", .movie): .director
        case ("Writer", .movie), ("Screenplay", .movie): .writer
        case ("Creator", .tv): .creator
        case ("Director", .tv): (credit.episodeCount ?? 0) >= 2 ? .director : nil
        default: nil
        }
    }

    /// Plus petit : plus fort. Créer une série compte plus qu'en réaliser des épisodes.
    private static func rank(_ job: CineJob, _ kind: CineKind) -> Int {
        job == (kind == .movie ? .director : .creator) ? 0 : 1
    }

    private struct Role { var work: Candidate; var characters: [String] }
    private struct Craft { var work: Candidate; var job: CineJob }

    private struct Career {
        var roles: [Role]
        var crew: [Craft]
        var crewFirst: Bool

        /// Un cinéaste joue peu : on lit alors la distribution de ses œuvres.
        var sources: [Candidate] {
            let played = roles.map(\.work), made = crew.map(\.work)
            let first = crewFirst ? made : played
            return Array((first.isEmpty ? (crewFirst ? played : made) : first).prefix(12))
        }
    }

    private static func career(_ person: CineRawPerson) -> Career {
        var roles = Ordered<Role>(), crew = Ordered<Craft>()
        for credit in person.career?.cast?.values ?? [] {
            guard let kind = credit.kind(), !credit.announced, isRealRole(credit, kind, person.name) else { continue }
            let work = Candidate(kind: kind, raw: credit), character = label(credit.character, person.name, credit.order)
            var role = roles[work.key] ?? Role(work: work, characters: [])
            if let character, !role.characters.contains(character) { role.characters.append(character) }
            roles[work.key] = role
        }
        for credit in person.career?.crew?.values ?? [] {
            guard let kind = credit.kind(), credit.adult != true, !credit.announced,
                  credit.genreIds?.contains(where: talk.contains) != true, let job = job(credit, kind) else { continue }
            let work = Candidate(kind: kind, raw: credit)
            if let known = crew[work.key], rank(known.job, kind) <= rank(job, kind) { continue }
            crew[work.key] = Craft(work: work, job: job)
        }
        return Career(roles: roles.values.ranked { $0.work.raw.votes > $1.work.raw.votes },
                      crew: crew.values.ranked { $0.work.raw.votes > $1.work.raw.votes },
                      crewFirst: ["Directing", "Writing", "Creator"].contains(person.department ?? ""))
    }

    // MARK: Carte d'une œuvre

    private struct Linked { var work: Candidate; var people: [Int] }

    private static func link(_ map: inout Ordered<Linked>, _ work: Candidate, _ person: Int) {
        var entry = map[work.key] ?? Linked(work: work, people: [])
        if !entry.people.contains(person) { entry.people.append(person) }
        map[work.key] = entry
    }

    /// Chaque œuvre n'apparaît qu'une fois, dans la zone la plus forte ; ses autres liens sont des raisons en plus.
    static func map(_ kind: CineKind, _ details: CineRawDetails, collection: CineRawCollection?, careers: [Int: CineRawCareer],
                    keywords: [String: [Genre]], language: String) -> CineMap {
        let team = team(kind, details), root = details.work.entity(kind)
        var items: [String: CineItem] = [:], zones: [CineZone] = []
        func isFree(_ key: String) -> Bool { key != root.id && items[key] == nil }
        func add(_ work: Candidate, _ zone: CineZoneKind, _ reason: CineReason) -> String {
            items[work.key] = CineItem(entity: work.raw.entity(work.kind), zone: zone, reasons: [reason])
            return work.key
        }
        func add(_ zone: CineZone) { if !zone.items.isEmpty { zones.append(zone) } }
        func people(_ ids: [Int], _ members: [CineRawMember]) -> [CineEntity] { members.filter { ids.contains($0.id) }.map(\.entity) }

        var teamKeys: [String] = []
        func addMember(_ member: CineRawMember, _ reason: CineReason) {
            let key = member.entity.id
            // Qui réalise et joue garde une seule fiche, avec deux raisons.
            if items[key] != nil { items[key]?.reasons.append(reason); return }
            items[key] = CineItem(entity: member.entity, zone: .team, reasons: [reason])
            teamKeys.append(key)
        }
        for member in team.directors { addMember(member, .crew(team.job)) }
        for member in team.actors { addMember(member, .plays(label(member.mainCharacter, member.name, member.order))) }
        add(CineZone(kind: .team, items: Array(teamKeys.prefix(limit(.team)))))

        if kind == .movie, let collection, let raws = collection.parts?.values, !raws.isEmpty {
            var parts = raws.filter { $0.adult != true && $0.kind(.movie) == .movie }.unique(by: \.id)
            if !parts.contains(where: { $0.id == details.work.id }) { parts.append(details.work) }
            // Volet annoncé sans date : en dernier.
            func date(_ raw: CineRawWork) -> String { raw.releaseDate.flatMap { $0.isEmpty ? nil : $0 } ?? "9999" }
            let sorted = parts.ranked { date($0) < date($1) }
            let name = collection.name ?? ""
            let keys = sorted.enumerated().filter { $0.element.id != details.work.id }.prefix(limit(.saga)).map { index, part in
                add(Candidate(kind: .movie, raw: part), .saga, .saga(name: name, part: index + 1, parts: sorted.count))
            }
            add(CineZone(kind: .saga, items: keys, saga: name))
        }

        var made = Ordered<Linked>()
        for director in team.directors {
            for credit in careers[director.id]?.crew?.values ?? [] {
                guard let work = credit.kind(), credit.adult != true, !credit.announced,
                      // Un épisode réalisé ne fait pas de la série une œuvre du cinéaste.
                      kind == .movie ? credit.job == "Director" && work == .movie : credit.job == "Creator" else { continue }
                link(&made, Candidate(kind: work, raw: credit), director.id)
            }
        }
        let madeKeys = made.values.filter { isFree($0.work.key) }.ranked { $0.work.raw.votes > $1.work.raw.votes }.prefix(limit(.director))
            .map { add($0.work, .director, .sameDirector(people($0.people, team.directors), team.job)) }
        let makers = team.directors.filter { director in madeKeys.contains { made[$0]?.people.contains(director.id) == true } }
        add(CineZone(kind: .director, items: madeKeys, people: makers.map(\.entity), job: team.job))

        var played = Ordered<Linked>()
        for actor in team.actors {
            for credit in careers[actor.id]?.cast?.values ?? [] {
                guard let work = credit.kind(), isRealRole(credit, work, actor.name) else { continue }
                link(&played, Candidate(kind: work, raw: credit), actor.id)
            }
        }
        let playedKeys = played.values.filter { isFree($0.work.key) && $0.work.raw.votes >= minVotes }
            .ranked { ($0.people.count, $0.work.raw.votes) > ($1.people.count, $1.work.raw.votes) }.prefix(limit(.cast))
            .map { add($0.work, .cast, .sharedCast(people($0.people, team.actors))) }
        add(CineZone(kind: .cast, items: playedKeys))

        // Ambiance : des thèmes et des genres partagés, jamais un simple « similaire » sans explication.
        let genres = (details.genres ?? []).map { Genre(id: $0.id, name: GenreNames.name($0.id, tmdb: $0.name)) }
        let themes = (details.keywords?.all ?? []).filter { !CineKeywords.isMeta($0.name) }.unique(by: \.id)
        struct Match { var work: Candidate; var themes: [Genre]; var genres: [Genre]; var score: Int { 3 * themes.count + genres.count } }
        let matches = moodCandidates(kind, details).compactMap { candidate -> Match? in
            guard isFree(candidate.key), let found = keywords[candidate.key] else { return nil }
            let ids = Set(found.map(\.id)), genreIds = Set(candidate.raw.genreIds ?? [])
            let match = Match(work: candidate, themes: themes.filter { ids.contains($0.id) }, genres: genres.filter { genreIds.contains($0.id) })
            return !match.themes.isEmpty || match.genres.count >= 2 ? match : nil
        }
        let moodKeys = matches.ranked { ($0.score, $0.work.raw.votes) > ($1.score, $1.work.raw.votes) }.prefix(limit(.mood)).map { match in
            // « dream » et « dreams » donnent le même libellé.
            let labels = match.themes.map { CineKeywords.label($0.name, language: language) }.unique { $0.lowercased() }
            return add(match.work, .mood, .themes(keywords: Array(labels.prefix(3)), genres: match.genres.prefix(3).map(\.name)))
        }
        add(CineZone(kind: .mood, items: moodKeys))

        let works = zones.filter { $0.kind != .team }.flatMap(\.items)
        for key in works {
            let zone = items[key]?.zone
            if zone != .director, let found = made[key] { items[key]?.reasons.append(.sameDirector(people(found.people, team.directors), team.job)) }
            if zone != .cast, let found = played[key] { items[key]?.reasons.append(.sharedCast(people(found.people, team.actors))) }
        }
        for member in team.people where items[member.entity.id] != nil {
            let linked = linkedWorks(careers[member.id], member.name)
            for key in works where linked.contains(key) { relate(&items, member.entity.id, key) }
        }
        return CineMap(root: root, genres: genres.map(\.name), zones: zones, items: items)
    }

    private static func linkedWorks(_ career: CineRawCareer?, _ name: String) -> Set<String> {
        let played = (career?.cast?.values ?? []).compactMap { credit in
            credit.kind().flatMap { isRealRole(credit, $0, name) ? Candidate(kind: $0, raw: credit).key : nil }
        }
        let made = (career?.crew?.values ?? []).compactMap { credit in
            credit.kind().flatMap { kind in [.director, .creator].contains(job(credit, kind)) ? Candidate(kind: kind, raw: credit).key : nil }
        }
        return Set(played + made)
    }

    private static func relate(_ items: inout [String: CineItem], _ first: String, _ second: String) {
        items[first]?.related.append(second)
        items[second]?.related.append(first)
    }

    // MARK: Carte d'un artiste

    private struct Shared { var member: CineRawMember; var works: [Candidate] }

    /// Têtes d'affiche seulement, pas la figuration.
    private static let billing = 15

    static func map(_ person: CineRawPerson, credits: [String: CineRawCredits]) -> CineMap {
        let career = career(person)
        var items: [String: CineItem] = [:]
        func add(_ role: Role) -> String {
            var reasons: [CineReason] = [plays(role)]
            if let craft = career.crew.first(where: { $0.work.key == role.work.key }) { reasons.append(.crewOn(craft.job)) }
            items[role.work.key] = CineItem(entity: role.work.raw.entity(role.work.kind), zone: .roles, reasons: reasons)
            return role.work.key
        }
        func add(_ craft: Craft) -> String {
            var reasons: [CineReason] = [.crewOn(craft.job)]
            if let role = career.roles.first(where: { $0.work.key == craft.work.key }) { reasons.append(plays(role)) }
            items[craft.work.key] = CineItem(entity: craft.work.raw.entity(craft.work.kind), zone: .crew, reasons: reasons)
            return craft.work.key
        }
        func plays(_ role: Role) -> CineReason { .plays(role.characters.isEmpty ? nil : role.characters.joined(separator: " / ")) }

        // Le métier principal ouvre la carte et garde les œuvres communes ; l'autre ne montre que des œuvres connues.
        func isSecondary(_ work: Candidate) -> Bool { items[work.key] == nil && work.raw.votes >= minVotes }
        var zones: [CineZone]
        if career.crewFirst {
            let crew = career.crew.prefix(limit(.crew)).map { add($0) }
            let roles = career.roles.filter { isSecondary($0.work) }.prefix(limit(.roles)).map { add($0) }
            zones = [CineZone(kind: .crew, items: crew), CineZone(kind: .roles, items: roles)]
        } else {
            let roles = career.roles.prefix(limit(.roles)).map { add($0) }
            let crew = career.crew.filter { isSecondary($0.work) }.prefix(limit(.crew)).map { add($0) }
            zones = [CineZone(kind: .roles, items: roles), CineZone(kind: .crew, items: crew)]
        }
        // Fond du centre : l'œuvre la plus connue du métier principal.
        let backdrop = zones.flatMap(\.items).lazy.compactMap { items[$0]?.entity.backdrop }.first

        var partners = Ordered<Shared>(), directors = Ordered<Shared>()
        func share(_ map: inout Ordered<Shared>, _ member: CineRawMember, _ work: Candidate) {
            var entry = map[member.entity.id] ?? Shared(member: member, works: [])
            if !entry.works.contains(where: { $0.key == work.key }) { entry.works.append(work) }
            map[member.entity.id] = entry
        }
        for source in career.sources {
            guard let found = credits[source.key] else { continue }
            let movie = source.kind == .movie, cast = found.cast?.values ?? []
            for (index, member) in cast.enumerated() where (movie ? member.order ?? index : index) < billing && member.id != person.id {
                if PersonRules.isNotARole(character: member.mainCharacter, personName: member.name, order: movie ? member.order : nil) { continue }
                share(&partners, member, source)
            }
            guard movie else { continue }
            for member in found.crew?.values ?? [] where member.job == "Director" && member.id != person.id { share(&directors, member, source) }
        }
        for (map, zone) in [(partners, CineZoneKind.partners), (directors, .directors)] {
            // Au moins deux œuvres ensemble ; partenaire avant réalisateur.
            let faithful = map.values.filter { $0.works.count >= 2 && items[$0.member.entity.id] == nil }
                .ranked { ($0.works.count, $0.member.popularity ?? 0) > ($1.works.count, $1.member.popularity ?? 0) }.prefix(limit(zone))
            for shared in faithful {
                let key = shared.member.entity.id, works = shared.works.ranked { $0.raw.votes > $1.raw.votes }
                items[key] = CineItem(entity: shared.member.entity, zone: zone, reasons: [.together(works.map { $0.raw.entity($0.kind) })])
                for work in works where items[work.key] != nil { relate(&items, key, work.key) }
            }
            zones.append(CineZone(kind: zone, items: faithful.map(\.member.entity.id)))
        }
        let root = CineEntity(kind: .person, tmdbId: person.id, title: person.name, image: person.profilePath, backdrop: backdrop,
                              overview: person.biography.flatMap { $0.isEmpty ? nil : $0 })
        return CineMap(root: root, directs: career.crewFirst, zones: zones.filter { !$0.items.isEmpty }, items: items)
    }

    // MARK: Recherche et tendances

    static func hits(_ results: [CineRawWork]) -> [CineEntity] {
        results.compactMap { result in
            guard result.adult != true else { return nil }
            guard result.mediaType == "person" else { return result.kind().map { result.entity($0) } }
            let known = (result.knownFor?.values ?? []).map { $0.entity($0.kind() ?? .movie).title }.filter { !$0.isEmpty }.prefix(2)
            return CineEntity(kind: .person, tmdbId: result.id, title: result.name ?? "", image: result.profilePath,
                              knownFor: known.isEmpty ? nil : known.joined(separator: ", "))
        }
    }
}

// MARK: Outils

/// Dictionnaire qui garde l'ordre d'arrivée.
private nonisolated struct Ordered<Value> {
    private var keys: [String] = []
    private var found: [String: Value] = [:]

    var values: [Value] { keys.compactMap { found[$0] } }

    subscript(key: String) -> Value? {
        get { found[key] }
        set {
            if found[key] == nil { keys.append(key) }
            found[key] = newValue
        }
    }
}

nonisolated extension Sequence {
    /// Tri qui garde l'ordre d'origine à égalité.
    func ranked(_ before: (Element, Element) -> Bool) -> [Element] {
        enumerated().sorted { before($0.element, $1.element) || (!before($1.element, $0.element) && $0.offset < $1.offset) }.map(\.element)
    }

    func unique<Key: Hashable>(by key: (Element) -> Key) -> [Element] {
        var seen = Set<Key>()
        return filter { seen.insert(key($0)).inserted }
    }
}
