import Foundation

/// Une liste TMDB à demander : chemin et paramètres.
nonisolated struct ListQuery: Hashable, Sendable {
    let path: String
    let params: [String: String]
}

/// Une page d'une liste : ses titres, et s'il en reste après elle.
nonisolated struct ListPage<T: Sendable>: Sendable {
    let items: [T]
    let hasMore: Bool
}

/// Où chercher les titres d'un profil limité (7+, 12+, 16+), pour que ses
/// rangées et ses grilles soient pleines. Port de `KidCatalog.kt`.
///
/// Le filtre d'âge (`AgeRules`, `ContentAges`) reste le seul juge de ce qui est
/// montré. Mais appliqué à la liste générale d'une rangée, il n'en garde que
/// 2 à 5 titres sur 20 en 7+ (mesuré sur TMDB) : la rangée disparaît. On
/// demande donc à TMDB des listes déjà triées par classification, où presque
/// tout passe, sans rien changer à la règle.
///
/// - `/discover/movie` et `/discover/tv` acceptent `certification_country`,
///   `certification.gte` et `certification.lte` (non documenté pour les séries,
///   mais le filtre répond ; s'il était ignoré, la liste redeviendrait la liste
///   générale, filtrée comme avant).
/// - France d'abord, comme la règle ; États-Unis ensuite, pour les titres que
///   la France n'a pas classés.
/// - Un plancher (`certification.gte`) écarte les titres « NR » (non classés),
///   que TMDB range avant tous les autres.
nonisolated enum KidCatalog {
    /// Titres permis à partir desquels une rangée est pleine : on ne demande
    /// plus rien. Presque une page entière, parce que les rangées d'un profil
    /// limité puisent dans les mêmes titres et que les doublons sont retirés ensuite.
    static let rowEnough = 18

    /// Listes demandées à TMDB pour une rangée, au plus (chacune coûte jusqu'à 20 âges à vérifier).
    static let maxLists = 4

    /// Listes sans aucun titre permis après lesquelles la rangée est abandonnée.
    static let giveUpAfter = 2

    private static let movies = "/discover/movie"
    private static let series = "/discover/tv"

    /// Plafond de classification demandé par pays, selon le palier du profil.
    private struct Ceilings {
        let country: String
        let floor: String
        let at7: String
        let at12: String
        let at16: String

        func at(_ step: Int) -> String {
            switch step {
            case 16: at16
            case 12: at12
            default: at7
            }
        }
    }

    // PG-13 vaut 13 ans et TV-14 vaut 14 ans pour la règle : hors d'un profil 12+.
    private static var movieCeilings: [Ceilings] {
        [Ceilings(country: "FR", floor: "TP", at7: "TP", at12: "12", at16: "16"),
         Ceilings(country: "US", floor: "G", at7: "PG", at12: "PG", at16: "PG-13")]
    }

    private static var seriesCeilings: [Ceilings] {
        [Ceilings(country: "FR", floor: "TP", at7: "TP", at12: "12", at16: "16"),
         Ceilings(country: "US", floor: "TV-Y", at7: "TV-PG", at12: "TV-PG", at16: "TV-14")]
    }

    /// Listes fixes de TMDB, qui n'acceptent aucun filtre, et leur équivalent
    /// « discover » donné par la documentation de TMDB.
    private static var equivalents: [String: ListQuery] {
        [
            "/movie/popular": ListQuery(path: movies, params: ["sort_by": "popularity.desc"]),
            "/movie/top_rated": ListQuery(path: movies, params: ["sort_by": "vote_average.desc", "vote_count.gte": "200", "without_genres": "99,10755"]),
            "/tv/popular": ListQuery(path: series, params: ["sort_by": "popularity.desc"]),
            "/tv/top_rated": ListQuery(path: series, params: ["sort_by": "vote_average.desc", "vote_count.gte": "200"]),
        ]
    }

    /// Listes à interroger, dans l'ordre, pour la rangée (`path`, `params`) et
    /// la restriction `limit`. Sans restriction, ou en 18+ (la règle n'y masque
    /// presque rien) : la rangée telle quelle.
    ///
    /// Les tendances n'acceptent aucun filtre : elles passent d'abord, telles
    /// quelles, puis les titres populaires classés complètent la rangée.
    static func queries(path: String, params: [String: String], limit: Int) -> [ListQuery] {
        let same = [ListQuery(path: path, params: params)]
        if limit <= 0 || limit >= 18 { return same }
        // La rangée choisit déjà ses classifications : on n'y touche pas.
        if params.keys.contains(where: { $0.hasPrefix("certification") }) { return same }
        // Une limite hors des paliers du site est ramenée au palier plus strict.
        let step = limit >= 16 ? 16 : limit >= 12 ? 12 : 7
        let popular = ["sort_by": "popularity.desc"]
        if path.hasPrefix("/trending/movie/") {
            return same + classified(ListQuery(path: movies, params: popular), step)
        }
        if path.hasPrefix("/trending/tv/") {
            return same + classified(ListQuery(path: series, params: popular), step)
        }
        // Films et séries mêlés : la liste française de chacun (une de plus coûterait une page d'âges).
        if path.hasPrefix("/trending/all/") {
            return same + classified(ListQuery(path: movies, params: popular), step).prefix(1)
                + classified(ListQuery(path: series, params: popular), step).prefix(1)
        }
        let base = equivalents[path].map { ListQuery(path: $0.path, params: $0.params.merging(params) { _, row in row }) }
            ?? ListQuery(path: path, params: params)
        let found = classified(base, step)
        return found.isEmpty ? same : found
    }

    /// Type des titres d'une liste « discover », que TMDB ne donne pas dans la
    /// réponse ; `nil` pour les autres listes (le type vient alors de chaque
    /// titre, ou de la rangée). Une liste de séries ajoutée à une rangée de
    /// films doit porter son type : sinon une série s'ouvrirait comme le film
    /// de même numéro.
    static func typeOf(path: String) -> MediaType? {
        switch path {
        case movies: .movie
        case series: .tv
        default: nil
        }
    }

    /// `base` demandée par classification, France puis États-Unis ; vide si la liste n'accepte pas ce filtre.
    private static func classified(_ base: ListQuery, _ step: Int) -> [ListQuery] {
        let ceilings: [Ceilings]
        switch base.path {
        case movies: ceilings = movieCeilings
        case series: ceilings = seriesCeilings
        default: return []
        }
        return ceilings.map { c in
            ListQuery(path: base.path, params: base.params.merging([
                "certification_country": c.country,
                "certification.gte": c.floor,
                "certification.lte": c.at(step),
            ]) { _, new in new })
        }
    }

    /// Remplit une rangée : la page 1 de chaque liste, mélangées un titre à la
    /// fois (`interleave`, comme les grilles, le site et les autres télés), puis la
    /// page 2…, jusqu'à `enough` titres gardés par `keep` (le filtre d'âge) ou
    /// `maxLists` listes.
    ///
    /// - un titre déjà vu (gardé ou refusé) n'est pas revérifié ;
    /// - une source épuisée n'est plus demandée ;
    /// - rien de gardé après `giveUpAfter` listes : la rangée n'a rien pour ce profil ;
    /// - une panne remonte si rien n'est encore trouvé ; sinon la rangée
    ///   s'affiche avec ce qu'elle a. L'annulation remonte toujours.
    ///
    /// Tourne sur l'exécuteur de l'appelant (l'acteur `Catalog`) : `load`,
    /// `keep` et `key` n'ont pas à être `Sendable`.
    nonisolated(nonsending) static func fill<T: Sendable>(
        queries: [ListQuery],
        enough: Int,
        load: (ListQuery, Int) async throws -> ListPage<T>,
        keep: ([T]) async -> [T],
        key: (T) -> String,
        maxLists: Int = KidCatalog.maxLists
    ) async throws -> [T] {
        var kept: [T] = []
        var seen = Set<String>()
        var open = queries
        var lists = 0
        var page = 1
        while !open.isEmpty && kept.count < enough && lists < maxLists {
            var found: [[T]] = []
            var failure: (any Error)?
            for query in open where lists < maxLists {
                do {
                    let list = try await load(query, page)
                    lists += 1
                    if !list.hasMore { open.removeAll { $0 == query } }
                    found.append(list.items)
                } catch is CancellationError {
                    throw CancellationError()
                } catch {
                    if Task.isCancelled { throw error }
                    failure = error
                    break
                }
            }
            let fresh = interleave(found, key: key).filter { seen.insert(key($0)).inserted }
            if !fresh.isEmpty { kept += await keep(fresh) }
            if let failure {
                if kept.isEmpty { throw failure }
                return kept
            }
            if kept.isEmpty && lists >= giveUpAfter { return kept }
            page += 1
        }
        return kept
    }

    /// Une page de grille faite de la même page de plusieurs sources : un titre
    /// de chacune à tour de rôle (elles sont triées de la même façon), sans doublon.
    static func interleave<T>(_ lists: [[T]], key: (T) -> String) -> [T] {
        if lists.count == 1 { return lists[0] }
        var seen = Set<String>()
        var out: [T] = []
        out.reserveCapacity(lists.reduce(0) { $0 + $1.count })
        for i in 0..<(lists.map(\.count).max() ?? 0) {
            for list in lists where i < list.count {
                let item = list[i]
                if seen.insert(key(item)).inserted { out.append(item) }
            }
        }
        return out
    }
}
