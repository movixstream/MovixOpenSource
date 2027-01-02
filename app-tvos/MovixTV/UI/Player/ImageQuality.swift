import AVFoundation

/// Définition proposée par le flux lu, pour le menu « Qualité d'image ».
nonisolated struct ImageLevel: Equatable, Sendable, Identifiable {
    /// Classe de qualité : 2160, 1080, 720…
    var id: Int
    /// Plus grande image de cette classe.
    var size: CGSize

    var label: String { "\(id)p" }

    /// Une ligne par classe, de la plus haute à la plus basse ; vide s'il n'y a pas de choix.
    static func levels(_ sizes: [CGSize]) -> [ImageLevel] {
        var best: [Int: CGSize] = [:]
        for size in sizes where size.width > 0 && size.height > 0 {
            let id = qualityClass(HlsMaster.equivalentHeight(width: Int(size.width), height: Int(size.height)))
            if size.width > best[id]?.width ?? 0 { best[id] = size }
        }
        guard best.count > 1 else { return [] }
        return best.map { ImageLevel(id: $0.key, size: $0.value) }.sorted { $0.id > $1.id }
    }
}

extension PlayerController {
    /// Lit les définitions du flux. Un MP4 n'en a qu'une : pas de menu.
    func loadImageLevels(_ item: AVPlayerItem) async {
        guard let asset = item.asset as? AVURLAsset, let variants = try? await asset.load(.variants),
              player.currentItem === item else { return }
        imageLevels = ImageLevel.levels(variants.compactMap { $0.videoAttributes?.presentationSize })
        log.info("définitions du flux : \(self.imageLevels.map(\.label).joined(separator: ", "), privacy: .public)")
        limitImage(item)
        refreshControls()
    }

    /// Définition à ne pas dépasser ; `nil` : le lecteur suit le débit. Le choix
    /// reste d'un épisode et d'une source à l'autre.
    func chooseImage(_ level: ImageLevel?) {
        imageLimit = level?.id
        if let item = player.currentItem { limitImage(item) }
        refreshControls()
    }

    /// Définition choisie parmi celles du flux : la plus haute qui ne dépasse pas la limite.
    var imageLevel: ImageLevel? {
        guard let imageLimit, let highest = imageLevels.first, imageLimit < highest.id || imageLevels.contains(where: { $0.id == imageLimit }) else { return nil }
        return imageLevels.first { $0.id <= imageLimit } ?? imageLevels.last
    }

    /// La définition choisie dans le lecteur, sinon la qualité maximale des réglages.
    func limitImage(_ item: AVPlayerItem) {
        let limit = PlaybackSettings.maxQuality()
        let height = Double(SourceSelector.ceiling(limit))
        item.preferredMaximumResolution = imageLevel?.size ?? (limit == 0 ? .zero : CGSize(width: height * 16 / 9, height: height))
    }
}
