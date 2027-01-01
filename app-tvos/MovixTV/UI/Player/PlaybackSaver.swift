import Foundation

/// Ce que la lecture écrit dans la bibliothèque : progression, épisodes vus,
/// carte et liste « Reprendre », au format du site.
final class PlaybackSaver {
    private let store: LocalStore
    private var metaWritten = false
    /// Titre enregistré comme fini (générique sauté) : la fermeture ou la suite n'y remet pas la position réelle.
    private var finished = false

    init(store: LocalStore) {
        self.store = store
    }

    /// La recherche de sources d'un titre commence : sa carte « Reprendre » est à écrire.
    func titleStarted() { metaWritten = false }

    /// Un autre épisode remplace celui en cours.
    func episodeChanged() { finished = false }

    /// Position enregistrée, sauf si le titre était fini.
    func resumePosition(_ target: PlayTarget) -> Double {
        guard let p = Library.progress(store.values, target.progressKey), !Library.isFinished(p) else { return 0 }
        return p.position
    }

    /// Progression au format du site ; titre fini : film ou épisode marqué vu.
    func save(_ target: PlayTarget, position: Double, duration: Double, ended: Bool, creditsStart: Double? = nil) {
        guard position.isFinite || ended, duration > 0, ended || !finished else { return }
        finished = ended
        guard let pos = Library.positionToSave(position, duration: duration, ended: ended, creditsStart: creditsStart) else { return }
        let r = target.request
        let crossed = Library.crossesFinish(store.values, key: target.progressKey, position: pos, duration: duration)
        store.set(target.progressKey, Library.encodeProgress(position: pos, duration: duration))
        guard crossed else { return }
        if r.isTv {
            store.set(Library.watchedEpisodesKey(r.tmdbId),
                      Library.markWatched(store.values, tvId: r.tmdbId, season: r.season ?? 1, episode: r.episode ?? 1))
        } else {
            store.setAll(Library.mark(store.values, MediaItem(id: r.tmdbId, type: .movie, title: target.title, posterPath: nil,
                                                              backdropPath: nil, overview: "", rating: nil, year: nil)))
        }
    }

    /// Carte « Reprendre » (titre, image, épisode) et liste « Reprendre » du site, une fois par titre.
    func writeMetaOnce(_ target: PlayTarget) {
        guard !metaWritten else { return }
        metaWritten = true
        let key = target.progressKey
        let known = Library.watchMeta(store.values)[key]
        var meta = known ?? WatchMeta(title: target.title)
        meta.title = target.title.isEmpty ? meta.title : target.title
        meta.backdropPath = target.backdropPath ?? known?.backdropPath
        meta.episodeName = target.episodeTitle ?? known?.episodeName
        meta.language = Settings.language.tmdbCode
        store.set(TvKeys.watchMeta, Library.putWatchMeta(store.values, key: key, meta: meta))
        let r = target.request
        guard !Library.historyDisabled(store.values) else { return }
        store.set(Library.continueKey, Library.touchContinue(store.values, type: r.type, id: r.tmdbId, season: r.season, episode: r.episode))
    }
}
