import SwiftUI

/// Couleur, icône et phrases de chaque zone : la couleur suffit à dire « pourquoi ».
extension CineZoneKind {
    var color: Color {
        switch self {
        case .team, .crew: Color(hex: 0xF59E0B)
        case .saga, .directors: Color(hex: 0xA78BFA)
        case .director, .roles: Color(hex: 0xF43F5E)
        case .cast, .partners: Color(hex: 0x38BDF8)
        case .mood: Color(hex: 0x2DD4BF)
        }
    }

    var icon: String {
        switch self {
        case .team, .partners: "person.2.fill"
        case .saga: "square.stack.3d.up.fill"
        case .director, .crew: "movieclapper.fill"
        case .cast, .roles: "theatermasks.fill"
        case .mood: "sparkles"
        case .directors: "video.fill"
        }
    }
}

/// Phrases du CinéGraph, dans la langue de l'appli.
enum CineText {
    private static func text(_ value: String.LocalizationValue) -> String { String(localized: value, bundle: L10n.bundle) }

    /// « A et B », « A, B et C » ; quatre noms au plus, puis « et 2 autres ».
    static func names(_ people: [CineEntity]) -> String {
        let more = people.count - 4
        guard more > 0 else { return L10n.names(people.map(\.title)) }
        let shown = people.prefix(4).map(\.title).joined(separator: ", ")
        return more == 1 ? text("\(shown) et 1 autre") : text("\(shown) et \(more) autres")
    }

    static func title(_ zone: CineZone, _ map: CineMap) -> String {
        switch zone.kind {
        case .team: text("L'équipe")
        case .saga: text("Même saga")
        case .director: zone.job == .creator ? text("Même créateur") : text("Même réalisateur")
        case .cast: text("Mêmes acteurs")
        case .mood: text("Même ambiance")
        case .roles: text("Rôles marquants")
        case .crew: text("Derrière la caméra")
        case .partners: map.directs ? text("Acteurs fidèles") : text("Partenaires fréquents")
        case .directors: text("Réalisateurs fidèles")
        }
    }

    static func about(_ zone: CineZone, _ map: CineMap) -> String {
        let root = map.root.title
        switch zone.kind {
        case .team: return text("Les personnes qui ont fait « \(root) »")
        case .saga: return text("Les autres volets de \(zone.saga ?? root)")
        case .director:
            let names = names(zone.people)
            return zone.job == .creator ? text("Les autres créations de \(names)") : text("Les autres réalisations de \(names)")
        case .cast: return text("Au moins un acteur en commun avec « \(root) »")
        case .mood: return text("Des thèmes ou des genres en commun avec « \(root) »")
        case .roles: return text("Les films et séries où joue \(root)")
        case .crew: return text("Ce que \(root) réalise, crée ou écrit")
        case .partners:
            return map.directs ? text("Les acteurs qui reviennent le plus souvent dans les œuvres de \(root)")
                : text("Les acteurs qui jouent le plus souvent avec \(root)")
        case .directors: return text("Ceux qui dirigent le plus souvent \(root)")
        }
    }

    private static func job(_ job: CineJob) -> String {
        switch job {
        case .director: text("Réalisation")
        case .creator: text("Création")
        case .writer: text("Scénario")
        }
    }

    /// Raison courte, sous chaque vignette.
    static func chip(_ item: CineItem) -> String {
        switch item.reasons[0] {
        case .crew(let craft), .crewOn(let craft): return job(craft)
        case .plays(let character): return character.map { text("joue \($0)") } ?? text("à l'affiche")
        case .saga(_, let part, let parts): return text("volet \(part) sur \(parts)")
        case .sameDirector(let people, _): return text("de \(people.first?.title ?? "")")
        case .sharedCast(let people):
            let first = people.first?.title ?? ""
            return people.count > 1 ? text("avec \(first) +\(people.count - 1)") : text("avec \(first)")
        case .themes(let keywords, let genres): return (keywords.isEmpty ? genres : keywords).prefix(2).joined(separator: ", ")
        case .together(let works): return text("\(works.count) titres ensemble")
        }
    }

    /// Toutes les raisons d'un élément, en phrases complètes.
    static func reasons(_ item: CineItem, _ map: CineMap) -> [String] {
        let root = map.root.title
        return item.reasons.flatMap { reason -> [String] in
            switch reason {
            case .crew(.director): return [text("A réalisé « \(root) »")]
            case .crew(.creator): return [text("A créé « \(root) »")]
            case .crew(.writer): return [text("A écrit « \(root) »")]
            case .crewOn(let craft): return ["\(job(craft)) : \(root)"]
            case .plays(let character):
                if map.root.kind == .person {
                    return [character.map { text("\(root) y joue \($0)") } ?? text("\(root) fait partie de la distribution")]
                }
                return [character.map { text("Joue \($0) dans « \(root) »") } ?? text("Joue dans « \(root) »")]
            case .saga(let name, let part, let parts): return [text("Volet \(part) sur \(parts) de la saga \(name)")]
            case .sameDirector(let people, let craft):
                return [craft == .creator ? text("Même créateur que « \(root) » : \(names(people))") : text("Même réalisateur que « \(root) » : \(names(people))")]
            case .sharedCast(let people): return [text("Casting en commun avec « \(root) » : \(names(people))")]
            case .themes(let keywords, let genres):
                return (keywords.isEmpty ? [] : [text("Thèmes en commun : \(keywords.joined(separator: ", "))")])
                    + (genres.isEmpty ? [] : [text("Genres en commun : \(genres.joined(separator: ", "))")])
            case .together(let works):
                let titles = works.prefix(3).map(\.title).joined(separator: ", ")
                if item.zone == .directors { return [text("A dirigé \(root) dans \(works.count) titres : \(titles)")] }
                return [map.directs ? text("Joue dans \(works.count) titres de \(root) : \(titles)") : text("A joué avec \(root) dans \(works.count) titres : \(titles)")]
            }
        }
    }

    /// Ce qui relie le centre et l'élément : des visages, des affiches, ou un mot.
    static func bridge(_ item: CineItem) -> (entities: [CineEntity], label: String) {
        switch item.reasons[0] {
        case .sameDirector(let people, _), .sharedCast(let people): (people, names(people))
        case .together(let works): (works, "")
        case .plays(let character?): ([], character)
        case .themes(let keywords, let genres): ([], keywords.first ?? genres.first ?? "")
        default: ([], chip(item))
        }
    }
}
