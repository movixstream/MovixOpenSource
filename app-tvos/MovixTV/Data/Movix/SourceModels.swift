import Foundation

/// Route de la Main API d'où vient une source, avec le nom de son groupe sur
/// le site. Repris de `SourceModels.kt` d'Android TV.
nonisolated enum Provider: String, Sendable, CaseIterable {
    case links, coflix, omega, purstream, fstream, wiflix, j1f, swiftflow, swiftflux, voltaflux, viper, kisskh, vox, anime, vodix

    var label: String {
        switch self {
        case .links: "Movix"
        // `api/tmdb` : « Lecteurs Multi » sur le site, jamais le nom de la source.
        case .coflix: "Multi"
        case .omega: "Omega"
        case .purstream: "Bravo"
        case .fstream: "FStream"
        case .wiflix: "Lynx"
        case .j1f: "1J1F"
        case .swiftflow: "SwiftFlow"
        case .swiftflux: "SwiftFlux"
        case .voltaflux: "MiamMiam"
        case .viper: "Viper"
        case .kisskh: "KissKH"
        case .vox: "Vox"
        case .anime: "Anime"
        case .vodix: "Vodix"
        }
    }
}

nonisolated enum Lang: String, Sendable, CaseIterable {
    case vf = "VF", vostfr = "VOSTFR", vo = "VO", unknown

    var label: String? { self == .unknown ? nil : rawValue }

    /// Vrai s'il faut dire « Pas de VF, lecture en VOSTFR. », avec la règle du site (`missingLanguage.ts`) :
    /// une source qui ne dit pas sa langue est peut-être dans la bonne.
    static func missing(_ wanted: Lang, launched: Lang, known: [Lang]) -> Bool {
        launched != wanted && launched != .unknown && !known.contains(wanted) && !known.contains(.unknown)
    }
}

nonisolated enum StreamKind: Sendable { case hls, file }

nonisolated struct SubtitleTrack: Sendable, Hashable {
    var url: String
    var label: String
    var lang: String
    var format: String
    var isDefault = false
    /// « Shegu », « OpenSubtitles » pour les sous-titres cherchés à part ; `nil` s'ils viennent de la source.
    var source: String?
    var downloads: Int?
    /// En-têtes exigés par l'hôte du fichier (`Referer` de Vodix).
    var headers: [String: String] = [:]
    /// Sous-titres « forcés » : seuls les passages en langue étrangère sont traduits.
    var forced = false

    /// Rang d'une piste contenue dans la vidéo, donné par le lecteur seul ; `nil` pour un fichier.
    var embeddedIndex: Int?
}

/// Une source de lecture. `streamUrl` est un flux que le lecteur sait lire tout
/// de suite (URL signée du relais Movix pour un VIP, fichier direct, Vodix) ;
/// sinon seule `embedUrl` existe, à extraire sur la télé (phase 3).
nonisolated struct PlaybackSource: Sendable, Hashable, Identifiable {
    var provider: Provider
    var label: String
    var language: Lang
    var quality: String?
    var host: String?
    var embedUrl: String?
    var streamUrl: String?
    var kind: StreamKind = .hls
    var subtitles: [SubtitleTrack] = []
    /// En-têtes de lecture exigés par l'hôte du flux (Referer…).
    var headers: [String: String] = [:]
    /// Flux obtenu par le userscript sur la télé (et non par le serveur).
    var extracted = false
    /// Fichier SwiftFlux annoncé (bloc `mp4`), dont l'URL reste à demander au serveur.
    var mp4Index: Int?
    /// URL à demander au serveur au moment exact de lire (MiamMiam) : à ouvrir
    /// dans la minute, liée au réseau, valable pour cet épisode seulement.
    /// Jamais gardée dans `streamUrl`, jamais sondée avant lecture.
    var onDemand = false
    /// Version exacte quand `language` la résume mal : « VF2 », « VA », « VOSTENG »…
    var langTag: String?
    /// `Referer` de la page embed dans le lecteur web (anime-sama).
    var pageReferer: String?
    /// Version affichée seulement, sans effet sur le rang (« MULTI » de Vodix).
    var shownLang: String?

    /// Version affichée : `langTag`, sinon `shownLang`, sinon celle de `language`.
    var langLabel: String? { langTag ?? shownLang ?? language.label }
    var playable: Bool { streamUrl != nil || onDemand }
    var id: String {
        if onDemand { return "\(provider.rawValue)|on-demand" }
        return "\(provider.rawValue)|\(extracted ? embedUrl ?? "" : streamUrl ?? embedUrl ?? "")"
    }
}

/// Ce qu'on lit : un film, ou un épisode d'une série.
nonisolated struct PlayRequest: Sendable, Hashable {
    var type: MediaType
    var tmdbId: Int
    var season: Int?
    var episode: Int?
    var imdbId: String?
    /// Mode anime : `true` = numérotation d'anime-sama ; `false` = TMDB ; `nil` = à décider.
    var anime: Bool?

    var isTv: Bool { type == .tv }
    var isAnimeMode: Bool { isTv && anime == true }
}
