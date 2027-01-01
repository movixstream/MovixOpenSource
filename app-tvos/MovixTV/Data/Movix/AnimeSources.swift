import Foundation

/// Œuvre d'anime-sama, telle que la rend `anime/tmdb/{type}/{id}`. Repris de `AnimeApi.kt` d'Android TV.
nonisolated struct AnimeWork: Sendable, Equatable {
    /// Lecteurs d'un épisode dans une langue (`vostfr`, `vf`, `va`…).
    nonisolated struct Links: Sendable, Equatable {
        var language: String
        var players: [String]
    }

    nonisolated struct Episode: Sendable, Equatable {
        /// Rang de l'épisode sur anime-sama (1, 2…), à renvoyer à `anime/episode`.
        var index: Int
        var links: [Links] = []
        var name = ""
    }

    nonisolated struct Season: Sendable, Equatable {
        /// Chemin de la saison sur anime-sama (`saison1`, `saison2-2`, `film`, `oav`…).
        var path: String
        var episodes: [Episode]
        var name = ""
    }

    var slug: String?
    var seasons: [Season]

    static func list(_ root: Any?) -> [AnimeWork] {
        (root as? [[String: Any]] ?? []).map { work in
            AnimeWork(slug: work["slug"] as? String, seasons: (work["seasons"] as? [[String: Any]] ?? []).map { season in
                Season(path: season["path"] as? String ?? "", episodes: (season["episodes"] as? [[String: Any]] ?? []).map {
                    Episode(index: ($0["index"] as? NSNumber)?.intValue ?? 0, links: links($0["streaming_links"]),
                            name: $0["name"] as? String ?? "")
                }, name: season["name"] as? String ?? "")
            })
        }
    }

    static func links(_ raw: Any?) -> [Links] {
        (raw as? [[String: Any]] ?? []).map {
            Links(language: $0["language"] as? String ?? "", players: ($0["players"] as? [Any] ?? []).compactMap { $0 as? String })
        }
    }
}

/// Relie un épisode TMDB à un épisode d'anime-sama. Port de `AnimeMatch.kt`.
///
/// Les deux catalogues découpent rarement de la même façon (Jujutsu Kaisen :
/// une saison de 59 épisodes sur TMDB, trois sur anime-sama). La suite
/// principale d'anime-sama (`saison1`, `saison2`, `saison2-2`…) sert de référence :
/// - autant de saisons des deux côtés (hors-séries comptés s'il le faut) : même saison, même rang ;
/// - sinon : numéro absolu de l'épisode sur TMDB, compté dans la suite principale.
nonisolated enum AnimeMatch {
    nonisolated struct Target: Sendable, Equatable {
        var slug: String
        var season: AnimeWork.Season
        var episode: AnimeWork.Episode
    }

    private static func seasons(_ work: AnimeWork, _ pattern: String) -> [AnimeWork.Season] {
        work.seasons.filter { !$0.episodes.isEmpty && $0.path.lowercased().range(of: pattern, options: .regularExpression) != nil }
    }

    /// `tmdbCounts` : nombre d'épisodes de chaque saison TMDB ; vide s'il est
    /// inconnu (seule la correspondance saison par saison reste possible).
    static func episode(_ work: AnimeWork, tmdbCounts: [Int: Int], season: Int, episode: Int) -> Target? {
        guard let slug = work.slug, !slug.isEmpty, season >= 1, episode >= 1 else { return nil }
        let main = seasons(work, #"^saison\d+(-\d+)?$"#)
        guard !main.isEmpty else { return nil }
        // Demon Slayer range l'arc du train (saison 2 sur TMDB) en `saison1hs`.
        let withSpecials = seasons(work, #"^saison\d+(-\d+)?(hs)?$"#)
        let tmdb = tmdbCounts.filter { $0.key > 0 }
        let sameShape = tmdb.isEmpty || tmdb.count == main.count ? main : tmdb.count == withSpecials.count ? withSpecials : nil
        if let sameShape {
            guard season <= sameShape.count, episode <= sameShape[season - 1].episodes.count else { return nil }
            let found = sameShape[season - 1]
            return Target(slug: slug, season: found, episode: found.episodes[episode - 1])
        }
        var left = tmdb.filter { $0.key < season }.values.reduce(0, +) + episode
        for s in main {
            if left <= s.episodes.count { return Target(slug: slug, season: s, episode: s.episodes[left - 1]) }
            left -= s.episodes.count
        }
        return nil
    }

    /// Film : une œuvre à plusieurs films ou épisodes est ambiguë.
    static func movie(_ work: AnimeWork) -> Target? {
        let all = work.seasons.flatMap { s in s.episodes.map { (s, $0) } }
        guard let slug = work.slug, !slug.isEmpty, all.count == 1 else { return nil }
        return Target(slug: slug, season: all[0].0, episode: all[0].1)
    }
}

/// Sources anime-sama d'un film ou d'un épisode TMDB, comme la page de lecture
/// anime du site : l'œuvre reliée à l'ID TMDB par le serveur, l'épisode
/// retrouvé par `AnimeMatch`, puis ses lecteurs demandés à `anime/episode`
/// (adresses à jour). En mode anime, la demande porte déjà les numéros
/// d'anime-sama. Port de `AnimeSources.kt`.
actor AnimeSources {
    /// Site d'où viennent les lecteurs (`ANIME_SAMA_URL` de la Main API).
    static let siteReferer = "https://anime-sama.to/"
    private static let cacheTTL: TimeInterval = 20 * 60
    private static let cacheSize = 6

    private let api: MovixApi
    /// Fiche TMDB : inutile d'interroger le serveur pour un titre en prises de vue réelles.
    private let details: @Sendable (MediaType, Int) async throws -> Details
    /// Œuvres déjà lues : l'épisode suivant ne les redemande pas.
    private var cache: [String: (at: Date, works: [AnimeWork])] = [:]

    init(api: MovixApi, details: @escaping @Sendable (MediaType, Int) async throws -> Details) {
        self.api = api
        self.details = details
    }

    func load(_ req: PlayRequest) async -> [PlaybackSource] {
        guard let target = await target(req) else { return [] }
        let slug = target.slug.addingPercentEncoding(withAllowedCharacters: .alphanumerics.union(CharacterSet(charactersIn: "-_.~"))) ?? target.slug
        let fresh = await get("anime/episode/\(slug)", ["season": target.season.path, "episode": String(target.episode.index)]) as? [String: Any]
        let links = AnimeWork.links(fresh?["streaming_links"])
        return Self.sources(links.contains { !$0.players.isEmpty } ? links : target.episode.links)
    }

    private func target(_ req: PlayRequest) async -> AnimeMatch.Target? {
        if req.isAnimeMode {
            return await series(req.tmdbId).flatMap { AnimeMode.episode($0, season: req.season ?? 1, episode: req.episode ?? 1) }
        }
        guard let facts = try? await details(req.type, req.tmdbId), facts.animation else { return nil }
        return await works(req.type, req.tmdbId).lazy.compactMap { work in
            req.isTv
                ? AnimeMatch.episode(work, tmdbCounts: facts.episodeCounts, season: req.season ?? 1, episode: req.episode ?? 1)
                : AnimeMatch.movie(work)
        }.first
    }

    /// Œuvre du mode anime d'une série ; `nil` si anime-sama ne l'a pas.
    func series(_ tvId: Int) async -> AnimeWork? { AnimeMode.work(await works(.tv, tvId)) }

    /// Mode d'une reprise lancée de l'accueil, le même que sur la fiche.
    func startsInAnimeMode(_ req: PlayRequest) async -> Bool {
        guard req.isTv, AnimeMode.onByDefault(req.tmdbId), let facts = try? await details(.tv, req.tmdbId), facts.animation,
              let work = await series(req.tmdbId) else { return false }
        return AnimeMode.episode(work, season: req.season ?? 1, episode: req.episode ?? 1) != nil
    }

    /// Numéros d'anime-sama ? TMDB donnerait alors un autre épisode.
    func resumesInAnimeMode(_ entry: ContinueEntry) async -> Bool {
        if let known = entry.animeMode { return known }
        return await startsInAnimeMode(PlayRequest(type: entry.type, tmdbId: entry.id, season: entry.season, episode: entry.episode))
    }

    private func works(_ type: MediaType, _ id: Int) async -> [AnimeWork] {
        let key = "\(type.path):\(id)"
        if let hit = cache[key], Date().timeIntervalSince(hit.at) < Self.cacheTTL { return hit.works }
        guard let root = await get("anime/tmdb/\(key.replacingOccurrences(of: ":", with: "/"))") else { return [] }
        let works = AnimeWork.list(root)
        cache[key] = (Date(), works)
        if cache.count > Self.cacheSize, let oldest = cache.min(by: { $0.value.at < $1.value.at })?.key { cache[oldest] = nil }
        return works
    }

    /// Une œuvre jamais lue par le serveur peut le faire attendre 12 s : délai des routes de sources.
    private func get(_ path: String, _ query: [String: String] = [:]) async -> Any? {
        guard let (data, code) = try? await api.request("GET", path, query: query, timeout: MovixApi.sourceTimeout),
              (200..<300).contains(code) else { return nil }
        return try? JSONSerialization.jsonObject(with: data)
    }

    /// `vostfr` → VOSTFR ; `vf`, `vf1`, `vf2`, `vqc` → VF ; les autres doublages (`va`, `vkr`…) → VO.
    static func language(_ raw: String) -> Lang {
        let s = raw.trimmingCharacters(in: .whitespaces).lowercased()
        if s.hasPrefix("vostfr") { return .vostfr }
        return s.hasPrefix("vf") || s == "vqc" ? .vf : .vo
    }

    static func sources(_ links: [AnimeWork.Links]) -> [PlaybackSource] {
        var seen = Set<String>()
        return links.flatMap { l -> [PlaybackSource] in
            let lang = language(l.language)
            // « VF2 », « VA »… gardés tels quels, comme sur le site.
            let raw = l.language.trimmingCharacters(in: .whitespaces).uppercased()
            let tag = raw.isEmpty || raw == lang.label ? nil : raw
            return l.players.filter { $0.hasPrefix("http") && seen.insert($0).inserted }.map { url in
                let host = SourceParsers.hoster(url)
                let site = SourceParsers.hostnameOf(url).map { $0.hasPrefix("www.") ? String($0.dropFirst(4)) : $0 }
                let name = host.map(SourceParsers.hosterLabel) ?? site ?? "Lecteur"
                return PlaybackSource(provider: .anime, label: [name, tag ?? lang.label].compactMap { $0 }.joined(separator: " "),
                                      language: lang, host: host, embedUrl: url, langTag: tag, pageReferer: siteReferer)
            }
        }
    }
}
