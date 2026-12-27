import os
import TVServices

/// Rangée « Reprendre » du haut de l'écran d'accueil de l'Apple TV. Sans
/// liste (rien en cours, trousseau indisponible), l'image fixe de l'appli.
final class ContentProvider: TVTopShelfContentProvider {
    private let log = Logger(subsystem: "com.movix.tvos", category: "topshelf")

    override func loadTopShelfContent(completionHandler: @escaping ((any TVTopShelfContent)?) -> Void) {
        let (feed, problem) = TopShelfStore.lookup()
        let outcome = problem ?? "\(feed?.items.count ?? 0) titre(s)"
        log.notice("Top Shelf demandé : \(outcome, privacy: .public)")
        guard let feed, !feed.items.isEmpty else {
            completionHandler(nil)
            return
        }
        let items = feed.items.map { entry in
            let item = TVTopShelfSectionedItem(identifier: entry.id)
            item.title = entry.title
            item.imageShape = .hdtv
            if let image = entry.imageURL.flatMap(URL.init(string:)) {
                item.setImageURL(image, for: [.screenScale1x, .screenScale2x])
            }
            if let url = URL(string: entry.displayURL) { item.displayAction = TVTopShelfAction(url: url) }
            if let url = URL(string: entry.playURL) { item.playAction = TVTopShelfAction(url: url) }
            item.playbackProgress = entry.progress
            return item
        }
        let section = TVTopShelfItemCollection(items: items)
        section.title = feed.sectionTitle
        completionHandler(TVTopShelfSectionedContent(sections: [section]))
    }
}
