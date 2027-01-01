import Foundation

/// Écart entre l'horloge de l'appareil et celle du serveur, en millisecondes.
nonisolated struct PartyClock: Sendable {
    private var samples: [(offset: Double, trip: Double)] = []

    /// La mesure à l'aller-retour le plus court est la plus juste.
    var offset: Double { samples.min { $0.trip < $1.trip }?.offset ?? 0 }
    var calibrated: Bool { samples.count >= 3 }
    /// Aller-retour médian : le serveur règle dessus le délai de ses ordres.
    var trip: Double? {
        let trips = samples.map(\.trip).sorted(), middle = trips.count / 2
        guard !trips.isEmpty else { return nil }
        return (trips.count.isMultiple(of: 2) ? (trips[middle - 1] + trips[middle]) / 2 : trips[middle]).rounded()
    }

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
        /// Fluide, loin : la vitesse corrige, et la personne peut rejoindre.
        case ask(Double, correcting: Bool)
        /// Synchro : en avance, attendre le salon sur place.
        case hold
        /// Synchro : en retard, demander au salon d'attendre.
        case wait
    }

    /// `drift` : secondes de retard sur le salon ; négatif, en avance.
    /// Salon ou lecteur arrêté : aucune vitesse corrigée.
    static func move(_ mode: PartyMode, drift: Double, roomRate: Double, correcting: Bool, roomPlaying: Bool = true, playing: Bool = true) -> Move {
        let late = drift / roomRate, moving = roomPlaying && playing
        func toward(_ gain: Double, _ most: Double) -> Double { roomRate * (1 + min(most, max(-most, late * gain))) }
        switch mode {
        case .synchro:
            if late >= 1 { return .wait }
            if late <= -1 { return .hold }
            return .rate(moving && abs(late) >= 0.05 ? toward(0.2, 0.05) : roomRate, correcting: false)
        case .classic:
            // La règle du site (`classicSyncThreshold`) : un saut au-delà du seuil, jamais de vitesse corrigée.
            return abs(drift) > (roomPlaying ? 1.5 : 0.5) ? .jump : .rate(roomRate, correcting: false)
        case .fluid:
            let corrects = moving && (abs(late) >= 0.5 || (correcting && abs(late) >= 0.1))
            let rate = corrects ? toward(0.06, 0.03) : roomRate
            return abs(late) >= 5 ? .ask(rate, correcting: corrects) : .rate(rate, correcting: corrects)
        }
    }

    /// Vrai saut dans la lecture du salon, et non sa simple progression (`isTimelineJump` du site).
    static func roomJump(from before: PartyPlayback?, to after: PartyPlayback) -> Bool {
        guard let before else { return true }
        let elapsed = before.isPlaying ? (after.updatedAt - before.updatedAt) / 1000 * before.rate : 0
        return abs(after.position - (before.position + elapsed)) > 1
    }

    /// Secondes entières, bornées : la position vient du salon, et `Int` arrête l'appli sur un nombre démesuré.
    static func wholeGap(_ seconds: Double) -> Int? {
        seconds.isNaN ? nil : Int(min(359_999, max(-359_999, seconds)).rounded())
    }

    /// Écart avec le salon, écrit comme sur le site.
    static func gapText(_ seconds: Double) -> String {
        let total = Int(abs(seconds).rounded()), minutes = total / 60
        if total < 60 { return "\(total) s" }
        let (whole, rest) = minutes < 60 ? ("\(minutes) min", total % 60) : ("\(minutes / 60) h", minutes % 60)
        return rest == 0 ? whole : "\(whole) \(rest < 10 ? "0" : "")\(rest)"
    }

    /// Secondes restantes avant `end`, à l'heure du serveur `now`, en millisecondes.
    static func secondsLeft(until end: Double, now: Double) -> Int {
        max(0, Int(min(359_999, ((end - now) / 1000).rounded(.up))))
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
