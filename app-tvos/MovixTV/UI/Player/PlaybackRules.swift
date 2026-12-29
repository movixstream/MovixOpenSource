import Foundation

/// Types de passage de `api/segments` (Main API, `mediaSegments/constants.js`).
nonisolated enum SegmentKind: String, Sendable {
    case intro, recap, outro, credits, preview

    /// Générique de fin (outro ou crédits) : mène à l'épisode suivant.
    var isEnd: Bool { self == .outro || self == .credits }
}

/// Un passage, en secondes : `start` compris, `end` exclu.
nonisolated struct MediaSegment: Sendable, Equatable {
    var kind: SegmentKind
    var start: Double
    var end: Double

    func contains(_ t: Double) -> Bool { t >= start && t < end }
}

/// Règles du lecteur, reprises de `PlayerController.kt` d'Android TV.
nonisolated enum PlaybackRules {
    /// Passages de la réponse `api/segments`, pour un flux de `duration` secondes.
    /// Un relevé fait sur une autre version (intro d'une heure, passage qui
    /// couvre la moitié du flux) est écarté.
    static func segments(from data: Data, duration: Double) -> [MediaSegment] {
        guard let root = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
              let list = root["segments"] as? [[String: Any]] else { return [] }
        var found: [MediaSegment] = []
        for seg in list {
            guard let type = seg["type"] as? String, let kind = SegmentKind(rawValue: type),
                  let start = number(seg["start"]), let end = number(seg["end"]), end > start else { continue }
            if (kind == .intro || kind == .recap) && end - start > 600 { continue }
            if duration > 0 && end - start > duration / 2 { continue }
            found.append(MediaSegment(kind: kind, start: start, end: end))
        }
        return found.sorted { $0.start < $1.start }
    }

    /// Générique de fin (pas celui d'ouverture) : il commence dans la seconde moitié.
    static func isClosing(_ s: MediaSegment, duration: Double) -> Bool {
        s.kind.isEnd && duration > 0 && s.start >= duration / 2
    }

    /// Passage en cours à proposer de sauter, s'il en reste plus d'une seconde.
    static func activeSegment(_ segments: [MediaSegment], at t: Double) -> MediaSegment? {
        segments.first { $0.contains(t) && $0.end - t > 1 }
    }

    /// Fin d'épisode : générique de fin annoncé, ou à défaut les 25 dernières secondes.
    static func nearEnd(_ segments: [MediaSegment], at t: Double, duration: Double) -> Bool {
        guard duration > 0, duration - t > 1 else { return false }
        if let outro = segments.first(where: { isClosing($0, duration: duration) }) { return t >= outro.start }
        return duration - t <= 25
    }

    /// Épisode qui suit `episode` de `season` : le suivant de la saison, sinon
    /// le premier de la saison suivante qui en a. `episodes` donne les numéros
    /// d'une saison (déjà chargés ou demandés à TMDB).
    static func nextEpisode(season: Int, episode: Int, seasons: [Int],
                            episodes: (Int) async -> [Int]) async -> (season: Int, episode: Int)? {
        let current = await episodes(season)
        if let next = current.sorted().first(where: { $0 > episode }) { return (season, next) }
        for s in seasons.sorted() where s > season {
            if let first = await episodes(s).sorted().first { return (s, first) }
        }
        return nil
    }

    private static func number(_ value: Any?) -> Double? {
        switch value {
        case let n as NSNumber: n.doubleValue
        case let s as String: Double(s)
        default: nil
        }
    }
}
