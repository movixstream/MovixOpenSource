import Foundation

/// « Vérifier la qualité » : qualité d'image réelle de chaque source du menu,
/// gardée jusqu'au changement d'épisode. Repris de `checkQuality` d'Android TV.
final class QualityChecker {
    /// Sondes à la fois.
    private static let probes = 3

    /// Résultat par source (`PlaybackSource.id`).
    private(set) var results: [String: QualityResult] = [:]
    /// `nil` tant que la vérification n'a pas été lancée sur cet épisode.
    private(set) var progress: QualityProgress?
    private var task: Task<Void, Never>?

    /// Une vérification tourne.
    var isRunning: Bool { task != nil }

    /// Autre épisode : tout repart de zéro.
    func reset() {
        cancel()
        task = nil
        results = [:]
        progress = nil
    }

    func cancel() { task?.cancel() }

    /// Mesure `targets`, quelques-unes à la fois ; chaque résultat est annoncé
    /// (`onChange`) dès qu'il arrive. S'arrête quand `isCurrent` devient faux.
    func run(
        _ targets: [PlaybackSource],
        isCurrent: @escaping @MainActor () -> Bool,
        measure: @escaping @MainActor (PlaybackSource) async -> QualityResult,
        onChange: @escaping @MainActor () -> Void,
        onEnd: @escaping @MainActor () -> Void
    ) {
        results = [:]
        for s in targets { results[s.id] = .checking }
        progress = QualityProgress(done: 0, total: targets.count)
        onChange()
        guard !targets.isEmpty else { return }
        task = Task {
            await withTaskGroup(of: (String, QualityResult).self) { group in
                var pending = targets[...]
                func launchNext() {
                    guard let s = pending.popFirst() else { return }
                    group.addTask { await (s.id, measure(s)) }
                }
                for _ in 0..<Self.probes { launchNext() }
                while let (id, result) = await group.next() {
                    guard !Task.isCancelled, isCurrent() else {
                        group.cancelAll()
                        return
                    }
                    results[id] = result
                    progress?.done += 1
                    onChange()
                    launchNext()
                }
            }
            guard !Task.isCancelled, isCurrent() else { return }
            task = nil
            onEnd()
        }
    }
}
