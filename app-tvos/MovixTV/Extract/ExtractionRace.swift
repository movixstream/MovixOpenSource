import Foundation

/// Course entre des extractions lancées en parallèle, rangées de la préférée
/// à la moins bonne. Port d'`ExtractionRace.kt` d'Android TV.
nonisolated enum ExtractionRace {
    private static let poll: Duration = .milliseconds(40)

    /// Une tâche de la course : son résultat une fois finie, `nil` avant.
    final class Entry<T: Sendable>: @unchecked Sendable {
        private let lock = NSLock()
        private var result: T?
        private var finished = false
        private var task: Task<Void, Never>?

        /// Lance `work` tout de suite.
        init(_ work: @escaping @Sendable () async -> T) {
            let task = Task { [self] in finish(await work()) }
            lock.withLock { self.task = task }
        }

        /// Entrée déjà finie (résultat en cache).
        init(done: T) {
            result = done
            finished = true
        }

        private func finish(_ value: T) {
            lock.lock(); defer { lock.unlock() }
            result = value
            finished = true
        }

        /// Résultat si la tâche est finie, sinon `nil`.
        var done: T? {
            lock.lock(); defer { lock.unlock() }
            return result
        }

        /// Finie, ou annulée (elle ne rendra alors peut-être rien).
        var isFinished: Bool {
            lock.lock(); defer { lock.unlock() }
            return finished || task?.isCancelled == true
        }

        /// Attend la fin et rend le résultat.
        func value() async -> T? {
            let task = lock.withLock { self.task }
            await task?.value
            return done
        }

        func cancel() {
            lock.withLock { self.task }?.cancel()
        }
    }

    /// Rang de la meilleure tâche réussie (`ok`), sans attendre les lentes :
    /// dès qu'une tâche réussit, celles mieux classées encore en cours ont
    /// `grace` pour finir. Seules les tâches à partir de `graceFrom` donnent
    /// droit à ce sursis : les plus anciennes ont déjà eu leur temps, mais
    /// comptent toujours si elles finissent.
    ///
    /// `nil` si toutes ont échoué, ou si rien n'a réussi au bout de `wait`
    /// (les tâches continuent alors : un nouvel appel les reprend).
    static func firstGood<T: Sendable>(
        _ entries: [Entry<T>],
        ok: (T) -> Bool,
        wait: Duration? = nil,
        grace: Duration = .milliseconds(800),
        graceFrom: Int = 0
    ) async -> Int? {
        let clock = ContinuousClock()
        let started = clock.now
        var firstSuccessAt: ContinuousClock.Instant?
        while true {
            let now = clock.now
            let best = entries.indices.first { entries[$0].done.map(ok) == true }
            if let best {
                if firstSuccessAt == nil { firstSuccessAt = now }
                let betterPending = (min(graceFrom, best)..<best).contains { !entries[$0].isFinished }
                if !betterPending || now - firstSuccessAt! >= grace { return best }
            } else if entries.allSatisfy(\.isFinished) || (wait.map { now - started >= $0 } ?? false) {
                return nil
            }
            do { try await Task.sleep(for: poll) } catch { return nil }
        }
    }
}
