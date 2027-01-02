import Foundation

/// Avancement de « Vérifier la qualité » : sources mesurées sur le total.
nonisolated struct QualityProgress: Equatable, Sendable {
    var done: Int
    var total: Int

    var running: Bool { done < total }
}

/// Textes et lignes des menus du lecteur (Source, Épisodes, vitesse) :
/// fonctions pures, reprises de `PlayerPanel.kt` d'Android TV.
nonisolated enum PlayerMenuRules {
    /// Lecteurs encore à extraire montrés au plus dans le menu Source.
    static let maxDeviceRows = 30

    /// Vitesses proposées dans la barre de lecture, celles du site.
    static let speeds: [Float] = [0.25, 0.5, 0.75, 1, 1.25, 1.5, 1.75, 2]

    /// « ×0,75 » (virgule ou point selon la langue) et « Normale », comme sur les autres télés.
    static func speedLabel(_ rate: Float, locale: Locale) -> String {
        guard rate != 1 else { return String(localized: "Normale", bundle: L10n.bundle) }
        return "×" + Double(rate).formatted(.number.precision(.fractionLength(0...2)).locale(locale))
    }

    /// Lignes « Extraction sur la télé », dans l'ordre des lecteurs trouvés :
    /// un lecteur extrait garde sa place, sa version lisible remplaçant
    /// l'autre (les lignes ne bougent pas sous le focus). Au plus `max`
    /// lecteurs encore à extraire.
    static func deviceRows(device: [PlaybackSource], sources: [PlaybackSource], max: Int = maxDeviceRows) -> [PlaybackSource] {
        var done: [String: PlaybackSource] = [:]
        for s in sources where s.extracted { done[s.id] = done[s.id] ?? s }
        let listed = Set(device.map(\.id))
        var pending = 0
        let extraOrder = sources.filter { $0.extracted && !listed.contains($0.id) }
        return (device.map { done[$0.id] ?? $0 } + extraOrder).filter { s in
            if s.playable { return true }
            pending += 1
            return pending <= max
        }
    }

    /// Sources à mesurer : celles du serveur puis les lignes d'extraction, chacune une fois.
    static func qualityTargets(sources: [PlaybackSource], deviceRows: [PlaybackSource]) -> [PlaybackSource] {
        var seen = Set<String>()
        return (sources.filter { !$0.extracted } + deviceRows).filter { seen.insert($0.id).inserted }
    }

    /// Note d'une ligne : l'état de l'extraction passe avant celui de la mesure.
    /// `failed` : source tombée en panne pendant cette lecture.
    static func note(result: QualityResult?, extraction: ExtractionState?, playable: Bool, failed: Bool = false) -> String? {
        if extraction == .running, !playable { return String(localized: "extraction…", bundle: L10n.bundle) }
        if failed, result != .checking { return String(localized: "ne répond pas", bundle: L10n.bundle) }
        switch result {
        case .checking:
            return String(localized: "vérification…", bundle: L10n.bundle)
        case .unavailable:
            return String(localized: "ne répond pas", bundle: L10n.bundle)
        case .unknown:
            return String(localized: "qualité non annoncée", bundle: L10n.bundle)
        case .measured(let rating):
            if !rating.playableHere {
                let codecs = rating.unsupported.map { Codecs.displayName($0) }.joined(separator: " + ")
                return String(localized: "illisible sur cette télé (\(codecs))", bundle: L10n.bundle)
            }
            if rating.height == nil { return String(localized: "qualité non annoncée", bundle: L10n.bundle) }
            return nil
        case nil:
            // Extraction ratée : la ligne reste, la choisir refait un essai.
            if extraction == .failed, !playable { return String(localized: "ne répond pas", bundle: L10n.bundle) }
            return nil
        }
    }

    /// Titre d'une ligne du menu Source : langue, qualité (mesurée, sinon
    /// annoncée), fournisseur, puis la note. Une source du serveur se nomme par
    /// sa route, un lecteur à extraire par son hébergeur.
    static func title(_ s: PlaybackSource, device: Bool, result: QualityResult?, note: String?) -> String {
        let lang = s.langLabel
        // « Voe VF » : la langue est déjà dite.
        let name = device || s.extracted ? lang.map { s.label.hasSuffix(" \($0)") ? String(s.label.dropLast($0.count + 1)) : s.label } ?? s.label : s.provider.label
        var measured: String?
        if case .measured(let rating) = result, let h = rating.height { measured = qualityLabel(width: 0, height: h) }
        let quality = measured ?? s.quality.flatMap { $0.trimmingCharacters(in: .whitespaces).isEmpty ? nil : $0 }
        let base = [lang, quality, name].compactMap { $0 }.joined(separator: " · ")
        return note.map { "\(base) · \($0)" } ?? base
    }

    /// Ligne « Vérifier la qualité » en tête du menu Source : titre et texte
    /// d'après l'avancement, puis la meilleure qualité trouvée.
    static func checkRow(progress: QualityProgress?, results: [String: QualityResult]) -> (title: String, subtitle: String) {
        let best = QualityCheck.bestHeight(results).flatMap { qualityLabel(width: 0, height: $0) }
        let check = String(localized: "Vérifier la qualité", bundle: L10n.bundle)
        guard let progress else {
            return (check, String(localized: "Mesure la vraie qualité d'image de chaque source", bundle: L10n.bundle))
        }
        if progress.total == 0 { return (check, String(localized: "Aucune source à vérifier", bundle: L10n.bundle)) }
        if progress.running {
            return (String(localized: "Vérification… \(progress.done)/\(progress.total)", bundle: L10n.bundle),
                    best.map { String(localized: "Meilleure pour l'instant : \($0)", bundle: L10n.bundle) }
                        ?? String(localized: "La qualité s'affiche sur chaque source", bundle: L10n.bundle))
        }
        return (String(localized: "Vérifier à nouveau", bundle: L10n.bundle),
                best.map { String(localized: "Meilleure qualité trouvée : \($0)", bundle: L10n.bundle) }
                    ?? String(localized: "Aucune source n'a donné sa qualité", bundle: L10n.bundle))
    }

    /// Titre d'un épisode dans le menu Épisodes.
    static func episodeTitle(_ e: Episode) -> String {
        e.title.isEmpty ? String(localized: "Épisode \(e.number)", bundle: L10n.bundle) : "\(e.number). \(e.title)"
    }
}
