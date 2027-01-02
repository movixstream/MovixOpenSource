import Foundation

/// Mode anime des fiches série, comme sur le site : les saisons et épisodes
/// d'anime-sama remplacent ceux de TMDB. Une saison porte son rang dans
/// l'œuvre (saisons vides retirées), un épisode son `index` : la reprise est
/// donc la même que sur le site. Port de `AnimeMode.kt`.
nonisolated enum AnimeMode {
    /// Séries où le site ne propose jamais le mode anime (`ANIME_MODE_HIDDEN_IDS`).
    private static let hidden: Set<Int> = [132123, 94954, 114478, 456, 2190, 45950, 45854, 79141, 2085, 78173, 110316, 105248]
    /// Séries ouvertes en mode standard, le mode anime restant au choix (`ANIME_MODE_DEFAULT_OFF_IDS`).
    private static let defaultOff: Set<Int> = [94605, 92885, 291904, 271607, 132005]

    static func allowed(_ tvId: Int) -> Bool { !hidden.contains(tvId) }
    static func onByDefault(_ tvId: Int) -> Bool { allowed(tvId) && !defaultOff.contains(tvId) }

    /// Œuvre du mode anime : la première qui a un nom d'adresse et des épisodes, sans ses saisons vides.
    static func work(_ works: [AnimeWork]) -> AnimeWork? {
        works.lazy.map { work in
            var shown = work
            shown.seasons = work.seasons.filter { !$0.episodes.isEmpty }
            return shown
        }.first { !$0.seasons.isEmpty && $0.slug?.isEmpty == false }
    }

    static func season(_ work: AnimeWork, _ rank: Int) -> AnimeWork.Season? {
        work.seasons.indices.contains(rank - 1) ? work.seasons[rank - 1] : nil
    }

    /// Rangs des saisons, et leurs noms sur anime-sama.
    static func ranks(_ work: AnimeWork) -> [Int] { work.seasons.indices.map { $0 + 1 } }
    static func names(_ work: AnimeWork) -> [Int: String] {
        Dictionary(uniqueKeysWithValues: zip(ranks(work), work.seasons.map(\.name))).filter { !$0.value.isEmpty }
    }

    /// Par `index`, sinon par rang dans la liste, comme le lecteur du site.
    static func episode(_ work: AnimeWork, season rank: Int, episode index: Int) -> AnimeMatch.Target? {
        guard let slug = work.slug, !slug.isEmpty, let s = season(work, rank) else { return nil }
        let byRank = s.episodes.indices.contains(index - 1) ? s.episodes[index - 1] : nil
        guard let e = s.episodes.first(where: { $0.index == index }) ?? byRank else { return nil }
        return AnimeMatch.Target(slug: slug, season: s, episode: e)
    }

    /// Épisode à reprendre ou à enchaîner : tel quel s'il existe ; après la fin
    /// d'une saison, le premier de la suivante ; sinon rien.
    static func resume(_ work: AnimeWork, season rank: Int, episode index: Int) -> (season: Int, episode: Int)? {
        if episode(work, season: rank, episode: index) != nil { return (rank, index) }
        guard let last = season(work, rank)?.episodes.map(\.index).max(), index > last,
              let first = season(work, rank + 1)?.episodes.first else { return nil }
        return (rank + 1, first.index)
    }

    /// Épisodes au format de la fiche : titre d'anime-sama (« Episode 62 », ici avec son accent), versions en guise de résumé.
    static func episodes(_ work: AnimeWork, season rank: Int) -> [Episode] {
        var seen = Set<Int>()
        return (season(work, rank)?.episodes ?? []).enumerated().map { i, e in
            Episode(number: e.index > 0 ? e.index : i + 1, title: e.name.isEmpty ? "\(e.index)" : e.name.replacing(/^Episode\b/, with: "Épisode"), overview: versions(e))
        }.filter { seen.insert($0.number).inserted }
    }

    /// « VOSTFR · VF », dans l'ordre du site.
    static func versions(_ episode: AnimeWork.Episode) -> String {
        var seen = Set<String>()
        return episode.links.map { $0.language.trimmingCharacters(in: .whitespaces).uppercased() }
            .filter { !$0.isEmpty && seen.insert($0).inserted }.joined(separator: " · ")
    }
}
