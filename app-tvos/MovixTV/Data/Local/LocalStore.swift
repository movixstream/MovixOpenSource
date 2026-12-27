import Foundation
import Observation

/// Stockage clé → chaîne, au format du localStorage du site (`progress_*`,
/// `watchlist_*`, `watched_episodes_tv_*`). La synchronisation n'aura qu'à
/// copier ces paires dans `/api/sync`.
///
/// tvOS n'offre pas de stockage local garanti : le fichier vit dans Caches et
/// peut être vidé par le système. Le compte Movix (phase 4) en est la copie sûre.
@Observable
final class LocalStore {
    private(set) var values: [String: String]

    @ObservationIgnored private let fileURL: URL?
    @ObservationIgnored private var saveTask: Task<Void, Never>?

    /// `fileURL` nil : en mémoire seulement (tests).
    init(fileURL: URL?) {
        self.fileURL = fileURL
        if let fileURL, let data = try? Data(contentsOf: fileURL),
           let decoded = try? JSONDecoder().decode([String: String].self, from: data) {
            values = decoded
        } else {
            values = [:]
        }
    }

    static func onDisk() -> LocalStore {
        let caches = FileManager.default.urls(for: .cachesDirectory, in: .userDomainMask)[0]
        let dir = caches.appendingPathComponent("movix", isDirectory: true)
        try? FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
        return LocalStore(fileURL: dir.appendingPathComponent("store.json"))
    }

    subscript(key: String) -> String? { values[key] }

    func set(_ key: String, _ value: String?) {
        values[key] = value
        scheduleSave()
    }

    /// Écriture groupée : un seul enregistrement sur disque.
    func setAll(_ changes: [String: String?]) {
        for (key, value) in changes { values[key] = value }
        scheduleSave()
    }

    /// Écrit tout de suite (passage en arrière-plan).
    func flush() {
        saveTask?.cancel()
        write(values)
    }

    private func scheduleSave() {
        saveTask?.cancel()
        let snapshot = values
        saveTask = Task { [weak self] in
            try? await Task.sleep(for: .milliseconds(400))
            guard !Task.isCancelled else { return }
            self?.write(snapshot)
        }
    }

    private func write(_ snapshot: [String: String]) {
        guard let fileURL, let data = try? JSONEncoder().encode(snapshot) else { return }
        try? data.write(to: fileURL, options: .atomic)
    }
}

/// Clés propres à la télé, jamais synchronisées.
nonisolated enum TvKeys {
    /// Titre et images des cartes « Reprendre », par clé de progression.
    static let watchMeta = "movix_tv_watch_meta"
}
