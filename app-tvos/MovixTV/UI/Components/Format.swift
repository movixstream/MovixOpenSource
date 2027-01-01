import Foundation

/// Textes calculés des cartes et de la bannière.
enum Format {
    static func rating(_ value: Double, locale: Locale) -> String {
        value.formatted(.number.precision(.fractionLength(1)).locale(locale))
    }

    /// « 42 min », « 1 h 12 », « 2 h ».
    static func duration(minutes: Int) -> String {
        // Même écriture en français et en anglais.
        if minutes < 60 { return "\(minutes) min" }
        let h = minutes / 60, m = minutes % 60
        return m == 0 ? "\(h) h" : "\(h) h \(String(format: "%02d", m))"
    }

    /// Sous-titre d'une carte « Reprendre » : « S2 É3, il reste 42 min ».
    static func continueSubtitle(_ entry: ContinueEntry) -> String {
        let remaining = max(1, entry.remainingSeconds / 60)
        let hasTime = entry.progress.duration > 0
        if let s = entry.season, let e = entry.episode {
            return hasTime
                ? String(localized: "S\(s) É\(e), il reste \(duration(minutes: remaining))", bundle: L10n.bundle)
                : String(localized: "S\(s) É\(e)", bundle: L10n.bundle)
        }
        return hasTime ? String(localized: "Il reste \(duration(minutes: remaining))", bundle: L10n.bundle) : String(localized: "Film", bundle: L10n.bundle)
    }

    /// « 58 min. Résumé de l'épisode. », avec sa date devant s'il n'est pas sorti.
    static func episodeSummary(_ episode: Episode) -> String {
        let runtime = episode.runtime.map { "\($0) min" }
        return [ReleaseCalendar.scheduled(episode.airDate), runtime, episode.overview.isEmpty ? nil : episode.overview].compactMap { $0 }.joined(separator: ". ")
    }
}
