import Foundation

/// Types de passage de `api/segments` (Main API, `mediaSegments/constants.js`).
nonisolated enum SegmentKind: String, CaseIterable, Sendable {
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
    /// Générique de fin (pas celui d'ouverture) : il commence dans la seconde moitié.
    static func isClosing(_ s: MediaSegment, duration: Double) -> Bool {
        s.kind.isEnd && duration > 0 && s.start >= duration / 2
    }

    /// Début du générique de fin, s'il est annoncé.
    static func creditsStart(_ segments: [MediaSegment], duration: Double) -> Double? {
        segments.first { isClosing($0, duration: duration) }?.start
    }

    /// Passage en cours à proposer de sauter, s'il en reste plus d'une seconde.
    static func activeSegment(_ segments: [MediaSegment], at t: Double) -> MediaSegment? {
        segments.first { $0.contains(t) && $0.end - t > 1 }
    }

    /// Fin d'épisode : générique de fin annoncé, ou à défaut les 25 dernières secondes.
    static func nearEnd(_ segments: [MediaSegment], at t: Double, duration: Double) -> Bool {
        guard duration > 0, duration - t > 1 else { return false }
        if let start = creditsStart(segments, duration: duration) { return t >= start }
        return duration - t <= 25
    }
}

/// Au bout de la vidéo, hors salon : mêmes cas que les autres télés (`tests/fixtures/fin-video.json`).
nonisolated enum VideoEnd: String, Sendable {
    /// Lancer l'épisode suivant.
    case advance = "suite"
    /// Garder sa carte à l'écran : la suite automatique est coupée.
    case card = "carte"
    /// Rien après : fermer le lecteur.
    case close = "ferme"

    init(hasNext: Bool, autoplay: Bool) { self = !hasNext ? .close : autoplay ? .advance : .card }
}

/// Suite automatique : décompte au générique, puis « Tu regardes toujours ? »
/// après plusieurs épisodes sans toucher la télécommande.
nonisolated struct NextUp: Equatable, Sendable {
    static let countdownSeconds = 10
    static let stillWatchingAfter = 3

    /// Secondes avant l'épisode suivant ; nil : pas de décompte.
    private(set) var countdown: Int?
    private(set) var stillWatching = false
    /// « Regarder le générique » : plus de décompte pour cette fin d'épisode.
    private(set) var creditsKept = false
    /// Épisodes lancés sans toucher la télécommande.
    private var chained = 0

    /// Appelé chaque seconde. Vrai quand le décompte est fini.
    /// `choosing` : commandes ou menu des épisodes à l'écran, le décompte attend.
    mutating func second(ending: Bool, playing: Bool, autoplay: Bool, choosing: Bool = false) -> Bool {
        guard ending, autoplay, !creditsKept, !stillWatching else {
            countdown = nil
            return false
        }
        guard let left = countdown else {
            countdown = Self.countdownSeconds
            return false
        }
        if playing, !choosing { countdown = max(0, left - 1) }
        return countdown == 0
    }

    /// Fin du décompte ou de la vidéo. Vrai : lancer la suite ; faux : la question est posée.
    mutating func advance() -> Bool {
        countdown = nil
        guard chained < Self.stillWatchingAfter else {
            stillWatching = true
            return false
        }
        chained += 1
        return true
    }

    mutating func keepCredits() {
        creditsKept = true
        countdown = nil
    }

    /// Télécommande touchée.
    mutating func touched() { chained = 0 }

    mutating func episodeStarted() { self = NextUp(chained: chained) }

    init() {}
    private init(chained: Int) { self.chained = chained }
}
