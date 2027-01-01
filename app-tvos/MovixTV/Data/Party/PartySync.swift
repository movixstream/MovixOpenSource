import Foundation

/// Écart entre l'horloge de l'appareil et celle du serveur, en millisecondes.
nonisolated struct PartyClock: Sendable {
    private var samples: [(offset: Double, trip: Double)] = []

    /// La mesure à l'aller-retour le plus court est la plus juste.
    var offset: Double { samples.min { $0.trip < $1.trip }?.offset ?? 0 }
    var calibrated: Bool { samples.count >= 3 }
    /// Aller-retour médian : le serveur règle dessus le délai de ses ordres.
    var trip: Double? { samples.isEmpty ? nil : samples.map(\.trip).sorted()[samples.count / 2] }

    mutating func add(sent: Double, received: Double, server: Double) {
        let trip = max(0, received - sent)
        samples.append((server - (sent + trip / 2), trip))
        if samples.count > 8 { samples.removeFirst() }
    }
}

/// Que faire d'un écart avec le salon, selon le mode (règles de `watchpartySync.ts`).
nonisolated enum PartySync {
    enum Move: Equatable, Sendable {
        /// Vitesse à garder, autour de celle du salon.
        case rate(Double, correcting: Bool)
        /// Trop loin : se replacer.
        case jump
        /// Synchro : en avance, attendre le salon sur place.
        case hold
        /// Synchro : en retard, demander au salon d'attendre.
        case wait
    }

    /// Au-delà, ce n'est plus un retard mais un lecteur à placer.
    static let placing = 10.0

    /// `drift` : secondes de retard sur le salon ; négatif, en avance.
    static func move(_ mode: PartyMode, drift: Double, roomRate: Double, correcting: Bool) -> Move {
        let late = drift / roomRate
        func toward(_ gain: Double, _ most: Double) -> Double { roomRate * (1 + min(most, max(-most, late * gain))) }
        switch mode {
        case .synchro:
            if abs(late) >= placing { return .jump }
            if late >= 1 { return .wait }
            if late <= -1 { return .hold }
            return abs(late) < 0.05 ? .rate(roomRate, correcting: false) : .rate(toward(0.2, 0.05), correcting: true)
        case .fluid, .classic:
            if abs(late) >= (mode == .fluid ? 5 : 3) { return .jump }
            guard abs(late) >= 0.5 || (correcting && abs(late) >= 0.1) else { return .rate(roomRate, correcting: false) }
            return .rate(toward(0.06, 0.03), correcting: true)
        }
    }

    enum Gesture: Equatable, Sendable { case play, pause, seek, speed(Double) }

    /// Ce que le lecteur montrait au dernier passage, et ce que l'appli lui avait demandé.
    struct Seen: Sendable {
        var at: Double
        var position: Double
        var playing: Bool
        var rate: Double
    }

    /// Geste de la personne, d'où qu'il vienne (écran, clavier, casque, système) :
    /// l'état du lecteur a changé sans que le salon l'ait demandé.
    static func gesture(_ seen: Seen, at now: Double, position: Double, rate: Double) -> Gesture? {
        let playing = rate != 0
        if playing != seen.playing { return playing ? .play : .pause }
        let moved = position - seen.position
        let most = seen.playing ? (now - seen.at) / 1000 * max(rate, seen.rate) : 0
        // Une vidéo qui charge avance moins ; seul un vrai saut recule ou dépasse.
        if moved < -0.75 || moved > most + 0.75 { return .seek }
        if playing, abs(rate - seen.rate) > 0.1 { return .speed((rate * 4).rounded() / 4) }
        return nil
    }
}
