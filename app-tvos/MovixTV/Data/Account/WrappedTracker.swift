import Foundation

/// Ce que la télé regarde, au format de `POST /api/wrapped/track`.
nonisolated struct WrappedView: Equatable, Sendable {
    var contentType: String
    var contentId: String
    var title: String?
    var season: Int?
    var episode: Int?

    /// `anime` absent : l'Apple TV ne propose que la numérotation TMDB.
    static func of(_ request: PlayRequest) -> WrappedView {
        guard request.isTv else { return WrappedView(contentType: "movie", contentId: String(request.tmdbId)) }
        return WrappedView(contentType: request.isAnimeMode ? "anime" : "tv", contentId: String(request.tmdbId),
                           season: request.season ?? 1, episode: request.episode ?? 1)
    }

    static func of(_ channel: LiveChannel) -> WrappedView {
        WrappedView(contentType: "live-tv", contentId: channel.id, title: channel.name)
    }
}

/// Cumul du temps regardé, pour le bilan de l'année : même règle que
/// `wrappedTrackerCore.ts` du site, cas partagés `tests/fixtures/temps-regarde.json`.
final class WrappedTracker<Target: Equatable> {
    /// En dessous, un envoi périodique ne vaut pas une requête.
    private let minSeconds = 5.0
    /// Un trou aussi long entre deux relevés : télé en veille, rien n'est compté.
    private let maxGap = 60.0
    /// Durée maximale d'un envoi côté serveur.
    private let maxSeconds = 60.0

    /// Horloge, en secondes.
    private let now: () -> Double
    private let collects: () -> Bool
    /// `false` : à retenter.
    private let send: (Target, Int) async -> Bool

    private var target: Target?
    private var active = false
    private var visible = true
    private var pending = 0.0
    /// Début de la tranche en cours ; `nil` tant que rien ne doit être compté.
    private var since: Double?
    private var sending = false

    init(now: @escaping () -> Double, collects: @escaping () -> Bool, send: @escaping (Target, Int) async -> Bool) {
        self.now = now
        self.collects = collects
        self.send = send
    }

    // Sans lui, Xcode 26.3 plante en optimisant le `deinit` implicite.
    deinit {}

    private func restart() {
        since = active && visible && target != nil && collects() ? now() : nil
    }

    /// Verse la tranche écoulée dans le cumul, puis repart de maintenant.
    private func harvest() {
        if !collects() {
            pending = 0
        } else if let since {
            let elapsed = now() - since
            if elapsed > 0, elapsed < maxGap { pending = min(maxSeconds, pending + elapsed) }
        }
        restart()
    }

    /// Un autre titre : le reste part à l'ancien. Sans effet si le titre ne change pas.
    func setTarget(_ next: Target?) {
        guard next != target else { return }
        harvest()
        let previous = target, seconds = Int(pending)
        target = next
        pending = 0
        restart()
        if let previous, seconds >= 1 { Task { [send] in _ = await send(previous, seconds) } }
    }

    func setActive(_ next: Bool) {
        guard next != active else { return }
        harvest()
        active = next
        restart()
    }

    func setVisible(_ next: Bool) {
        guard next != visible else { return }
        harvest()
        visible = next
        restart()
        // Appli en arrière-plan : elle peut être fermée, le temps compté part tout de suite.
        if !next { Task { await tick() } }
    }

    /// Envoi périodique. `true` : envoi raté, à retenter vite.
    @discardableResult
    func tick() async -> Bool {
        harvest()
        guard !sending, let sent = target, pending >= minSeconds else { return false }
        let seconds = Int(pending)
        pending -= Double(seconds)
        sending = true
        let delivered = await send(sent, seconds)
        sending = false
        // La cible a pu changer pendant l'envoi : ce temps ne lui appartient pas.
        if !delivered, target == sent { pending = min(maxSeconds, pending + Double(seconds)) }
        return !delivered
    }

    /// Envoi toutes les 30 s, jusqu'à l'annulation. Un envoi raté est retenté une
    /// fois, vite : le serveur ne crédite que le temps réel récent.
    func run() async {
        while !Task.isCancelled {
            try? await Task.sleep(for: .seconds(30))
            guard !Task.isCancelled, await tick() else { continue }
            try? await Task.sleep(for: .seconds(4))
            if !Task.isCancelled { await tick() }
        }
    }
}

extension AccountApi {
    /// `true` : livré, ou refus définitif (4xx hors 429). `false` : à retenter.
    func track(_ account: Account, _ view: WrappedView, seconds: Int, now: Date = .now) async -> Bool {
        let date = Calendar(identifier: .gregorian).dateComponents([.year, .month, .hour], from: now)
        var body: [String: Any] = [
            "userId": account.userId, "profileId": account.profileId, "type": "viewing",
            "month": date.month!, "year": date.year!, "hourOfDay": date.hour!, "duration": seconds,
            "contentType": view.contentType, "contentId": view.contentId,
        ]
        body["contentTitle"] = view.title
        body["seasonNumber"] = view.season
        body["episodeNumber"] = view.episode
        do {
            _ = try await send("POST", "api/wrapped/track", body: body, token: account.token)
            return true
        } catch AccountError.sessionRevoked {
            // La synchronisation s'occupe de déconnecter la télé.
            return true
        } catch AccountError.http(let code) {
            return (400..<500).contains(code) && code != 429
        } catch {
            return false
        }
    }
}
