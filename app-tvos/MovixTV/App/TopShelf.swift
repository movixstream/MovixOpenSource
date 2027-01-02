import Foundation
import os
import TVServices

/// Rangée « Reprendre » du Top Shelf (extension `MovixTVTopShelf`).
nonisolated enum TopShelf {
    static let maxItems = 10

    /// Une carte : titre et image gardés à la lecture, sinon ceux de la fiche.
    struct Known: Sendable {
        var title: String
        var backdropPath: String?
    }

    /// Liste du Top Shelf, dans l'ordre de « Reprendre » ; les entrées sans titre sont sautées.
    static func feed(_ entries: [ContinueEntry], sectionTitle: String,
                         known: (ContinueEntry) -> Known?) -> TopShelfFeed {
        let items: [TopShelfFeed.Item] = entries.compactMap { entry in
            guard let info = known(entry), !info.title.isEmpty else { return nil }
            var title = info.title
            if let s = entry.season, let e = entry.episode {
                title += " · " + String(localized: "S\(s) É\(e)", bundle: L10n.bundle)
            }
            let request = PlayRequest(type: entry.type, tmdbId: entry.id, season: entry.season, episode: entry.episode)
            return TopShelfFeed.Item(
                id: entry.key,
                title: title,
                imageURL: TmdbImage.landscape(info.backdropPath)?.absoluteString,
                displayURL: DeepLink.title(entry.type, entry.id).url.absoluteString,
                playURL: DeepLink.play(request).url.absoluteString,
                progress: min(1, max(0, entry.ratio))
            )
        }
        return TopShelfFeed(sectionTitle: sectionTitle, items: Array(items.prefix(maxItems)))
    }
}

extension AppModel {
    /// Écrit « Reprendre » du profil en cours pour le Top Shelf (restriction
    /// d'âge comprise), et prévient le système s'il a changé.
    func publishTopShelf() async {
        await verifyNext()
        let all = continueWatching
        let entries = accounts.ageLimit == 0
            ? all
            : await catalog.allowedOnly(all) { TitleRef(type: $0.type, id: $0.id) }
        var known: [String: TopShelf.Known] = [:]
        for entry in entries.prefix(TopShelf.maxItems) {
            var title = entry.meta?.title
            var backdrop = entry.meta?.backdropPath
            // Entrée venue du site : titre et image de la fiche (en cache le plus souvent).
            if title?.isEmpty != false || backdrop == nil,
               let details = try? await catalog.details(type: entry.type, id: entry.id) {
                if title?.isEmpty != false { title = details.item.title }
                backdrop = backdrop ?? details.item.backdropPath
            }
            if let title { known[entry.key] = TopShelf.Known(title: title, backdropPath: backdrop) }
        }
        let feed = TopShelf.feed(entries, sectionTitle: String(localized: "Reprendre (rangée)", bundle: L10n.bundle)) { known[$0.key] }
        let log = Logger(subsystem: "com.movix.tvos", category: "topshelf")
        // Prévenir même sans changement : tvOS garde sinon une image fixe en cache.
        if feed == TopShelfStore.read() || TopShelfStore.write(feed) {
            TVTopShelfContentProvider.topShelfContentDidChange()
            log.info("Top Shelf : \(feed.items.count) titre(s)")
        } else {
            log.warning("Top Shelf : trousseau partagé indisponible")
        }
    }
}
