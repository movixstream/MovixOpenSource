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
    /// Prévenu des clés écrites par l'appli, avec leur valeur d'avant (la synchro les met en file d'envoi).
    @ObservationIgnored var onWrite: (([String: String?]) -> Void)?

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
        #if DEBUG
        // Tests d'interface : bibliothèque vide, gardée le temps du lancement.
        if ProcessInfo.processInfo.environment["MOVIX_EMPTY_LIBRARY"] == "1" { return LocalStore(fileURL: nil) }
        #endif
        let caches = FileManager.default.urls(for: .cachesDirectory, in: .userDomainMask)[0]
        let dir = caches.appendingPathComponent("movix", isDirectory: true)
        try? FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
        return LocalStore(fileURL: dir.appendingPathComponent("store.json"))
    }

    subscript(key: String) -> String? { values[key] }

    func set(_ key: String, _ value: String?) {
        let before = values[key]
        values[key] = value
        scheduleSave()
        onWrite?([key: before])
    }

    /// Écriture groupée : un seul enregistrement sur disque. `notify` faux :
    /// valeurs venues du serveur, qui ne repartent pas vers lui.
    func setAll(_ changes: [String: String?], notify: Bool = true) {
        guard !changes.isEmpty else { return }
        let before = Dictionary(uniqueKeysWithValues: changes.keys.map { ($0, values[$0]) })
        for (key, value) in changes { values[key] = value }
        scheduleSave()
        if notify { onWrite?(before) }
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
    /// Clés synchronisées pas encore envoyées au compte (tableau JSON). Dans le
    /// même fichier que la bibliothèque : si tvOS vide le cache, la file part
    /// avec elle et n'efface rien sur le serveur.
    static let syncOutbox = "movix_tv_sync_outbox"
    /// Valeur du serveur dont est partie chaque clé en attente (objet JSON).
    static let syncBase = "movix_tv_sync_base"
    /// Compte et profil à qui appartient la bibliothèque ; absent : télé jamais reliée.
    static let libraryOwner = "movix_tv_library_owner"
}
