import Foundation
import os

/// Où en est l'extraction d'un lecteur, pour le menu Source.
nonisolated enum ExtractionState: Equatable, Sendable {
    case running
    case ok
    case failed
}

/// Extractions des lecteurs embed d'un titre sur la télé : une seule par lien,
/// gardée pour les bascules suivantes. Repris d'`extractAsync` de
/// `PlayerController.kt` d'Android TV.
final class DeviceExtractions {
    /// Une extraction a ce temps pour finir, quel que soit le temps qu'on l'attend.
    static let timeout: Duration = .seconds(25)

    private var entries: [String: ExtractionRace.Entry<Extraction>] = [:]
    private let runtime: ExtractorRuntime
    private let log = Logger(subsystem: "com.movix.tvos", category: "extract")

    init(runtime: ExtractorRuntime = .shared) {
        self.runtime = runtime
    }

    /// Nouveau titre : les liens de l'ancien ne servent plus.
    func reset() {
        entries.values.forEach { $0.cancel() }
        entries = [:]
    }

    /// Prépare le moteur pendant que les routes répondent.
    func warmUp() {
        let runtime = runtime
        Task { await runtime.warmUp() }
    }

    /// Hébergeur reconnu par le userscript pour chaque lien ; `nil` si le moteur ne démarre pas.
    func embedTypes(_ urls: [String]) async -> [String: String]? {
        await runtime.embedTypes(urls)
    }

    /// Extraction du lecteur de `source`, lancée une seule fois par lien.
    func entry(_ source: PlaybackSource) -> ExtractionRace.Entry<Extraction> {
        guard let embed = source.embedUrl else { return .init(done: Extraction(embedUrl: "", url: nil, error: "no_embed")) }
        if let known = entries[embed] { return known }
        let runtime = runtime
        let log = log
        let host = source.host ?? "?"
        let entry = ExtractionRace.Entry<Extraction> {
            let result = await runtime.extract(embedUrl: embed, timeout: Self.timeout)
            log.info("\(host, privacy: .public) \(result.ok ? "ok" : "échec (\(result.error ?? "?"))", privacy: .public) en \(result.elapsed.components.seconds) s")
            return result
        }
        entries[embed] = entry
        return entry
    }

    /// Où en est l'extraction d'un lecteur ; `nil` tant qu'elle n'a pas été lancée.
    func state(_ source: PlaybackSource) -> ExtractionState? {
        guard let embed = source.embedUrl, let entry = entries[embed] else { return nil }
        guard entry.isFinished else { return .running }
        return entry.done?.ok == true ? .ok : .failed
    }

    /// Nouvel essai demandé : l'échec d'avant est oublié, l'extraction repart.
    func retry(_ source: PlaybackSource) -> ExtractionRace.Entry<Extraction> {
        if let embed = source.embedUrl, let known = entries[embed], known.isFinished, known.done?.ok != true {
            entries[embed] = nil
        }
        return entry(source)
    }

    /// Source lisible tirée d'une extraction réussie.
    static func playable(_ source: PlaybackSource, _ e: Extraction) -> PlaybackSource {
        var s = source
        s.streamUrl = e.url
        s.headers = e.headers
        s.kind = e.isHls == false ? .file : .hls
        s.subtitles += e.subtitles.map {
            SubtitleTrack(url: $0.url, label: $0.label, lang: $0.lang, format: $0.format, isDefault: $0.isDefault, headers: e.headers)
        }
        s.extracted = true
        return s
    }
}
