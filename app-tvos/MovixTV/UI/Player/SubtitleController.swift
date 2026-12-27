import Foundation
import Observation
import os
import SwiftUI
import UIKit

/// Sous-titres externes du lecteur : ceux de la source, puis Shegu et
/// OpenSubtitles. Dessinés par l'appli au-dessus de la vidéo ; les pistes
/// intégrées au flux restent dans le menu du système.
@Observable
final class SubtitleController {
    /// Texte à afficher maintenant, `nil` s'il n'y en a pas.
    private(set) var text: String?
    private(set) var selected: SubtitleTrack?
    private(set) var searched: [SubtitleTrack] = []

    /// Appelé quand le menu doit être reconstruit (pistes ou choix changés).
    @ObservationIgnored var onChange: (() -> Void)?
    /// Préférences du profil : sous-titres voulus pour chaque version.
    @ObservationIgnored var prefs = PlaybackPrefs()
    /// Langue du son lu (« fr », « en »…), `nil` si inconnue.
    @ObservationIgnored private(set) var audioLanguage: String?
    /// Choix fait dans le menu, à retenir pour la version lue (code de langue ou `off`).
    @ObservationIgnored var onRemember: ((Lang, String) -> Void)?
    @ObservationIgnored private var cues: [SubtitleCue] = []
    @ObservationIgnored private var source: PlaybackSource?
    /// Choix fait dans le menu : il passe avant la règle automatique.
    @ObservationIgnored private var userChoice: SubtitleTrack??
    @ObservationIgnored private var loadTask: Task<Void, Never>?
    @ObservationIgnored private let session: URLSession
    @ObservationIgnored private let log = Logger(subsystem: "com.movix.tvos", category: "subtitles")

    init(session: URLSession) {
        self.session = session
    }

    /// Pistes de la source lue, puis celles trouvées en ligne.
    var tracks: [SubtitleTrack] { (source?.subtitles ?? []) + searched }

    /// Nouveau titre ou nouvel épisode : tout repart de zéro.
    func reset() {
        loadTask?.cancel()
        searched = []
        source = nil
        userChoice = nil
        audioLanguage = nil
        apply(nil)
    }

    /// Piste audio changée : la préférence de sous-titres de sa version s'applique, sauf choix manuel.
    func audioChanged(_ language: String?) {
        guard language != audioLanguage else { return }
        audioLanguage = language
        autoPick()
        onChange?()
    }

    /// Version (VF, VOSTFR, VO) qui sert de clé aux préférences : le son lu, sinon la source.
    var version: Lang { SubtitleAuto.version(source: source?.language, audioLang: audioLanguage) }

    /// Shegu et OpenSubtitles ; une piste dans la langue voulue peut arriver après le début.
    func search(_ request: PlayRequest, imdbId: String?, language: String) async {
        let found = await ExternalSubtitles(session: session).search(
            tmdbId: request.tmdbId, imdbId: imdbId,
            season: request.isTv ? request.season ?? 1 : nil, episode: request.isTv ? request.episode ?? 1 : nil,
            preferredLang: language)
        guard !Task.isCancelled else { return }
        searched = found
        log.info("\(found.count) sous-titre(s) Shegu/OpenSubtitles")
        #if DEBUG
        // Développement : `MOVIX_SUBS=fr` choisit d'office une piste en ligne de cette langue.
        if let lang = ProcessInfo.processInfo.environment["MOVIX_SUBS"], let track = found.first(where: { $0.lang == lang }) {
            userChoice = .some(track)
        }
        #endif
        autoPick()
        onChange?()
    }

    /// Source changée : ses sous-titres remplacent ceux de l'autre.
    func sourceChanged(_ source: PlaybackSource) {
        self.source = source
        autoPick()
        onChange?()
    }

    func choose(_ track: SubtitleTrack?) {
        userChoice = .some(track)
        apply(track)
        if let lang = track == nil ? PlaybackPrefs.off : SubtitleAuto.langOf(track?.lang) {
            onRemember?(version, lang)
        }
        onChange?()
    }

    func update(position: Double) {
        let now = cues.isEmpty ? nil : Subtitles.text(cues, at: position)
        if now != text { text = now }
    }

    // MARK: Choix

    private func autoPick() {
        if let choice = userChoice {
            // La langue choisie suit les changements de source.
            guard let wanted = choice else { return apply(nil) }
            if tracks.contains(wanted) { return apply(wanted) }
            return apply(Self.pick(language: wanted.lang, source: source, searched: searched) ?? selected)
        }
        switch SubtitleAuto.pick(pref: prefs.subtitles(for: version), source: source, searched: searched, audioLang: audioLanguage) {
        case .track(let track): apply(track)
        case .off: apply(nil)
        // Langue voulue pas encore trouvée : une piste d'une autre source ne reste pas.
        case .wait: if let selected, !tracks.contains(selected) { apply(nil) }
        }
    }

    static func pick(language: String, source: PlaybackSource?, searched: [SubtitleTrack]) -> SubtitleTrack? {
        let own = (source?.subtitles ?? []).filter { $0.lang.hasPrefix(language) }
        return own.first(where: \.isDefault) ?? own.first ?? searched.first { $0.lang == language }
    }

    private func apply(_ track: SubtitleTrack?) {
        guard track != selected else { return }
        selected = track
        cues = []
        text = nil
        loadTask?.cancel()
        loadTask = nil
        guard let track, let url = URL(string: track.url) else { return }
        loadTask = Task { [session, log] in
            var request = URLRequest(url: url, timeoutInterval: 15)
            request.setValue(ExternalSubtitles.userAgent, forHTTPHeaderField: "User-Agent")
            for (name, value) in track.headers { request.setValue(value, forHTTPHeaderField: name) }
            guard let (data, _) = try? await session.data(for: request), !Task.isCancelled else { return }
            let parsed = await Task.detached { Subtitles.parse(Subtitles.decode(data)) }.value
            guard !Task.isCancelled, self.selected == track else { return }
            self.cues = parsed
            self.loadTask = nil
            log.info("sous-titres \(track.lang, privacy: .public) : \(parsed.count) réplique(s)")
        }
    }

    // MARK: Menu

    /// Menu « Sous-titres » de la barre de lecture : désactivés, ceux de la
    /// source, puis ceux trouvés en ligne (les plus utiles, par langue).
    func menu() -> UIMenu? {
        let own = source?.subtitles ?? []
        guard !own.isEmpty || !searched.isEmpty else { return nil }
        let off = UIAction(title: String(localized: "Désactivés", bundle: L10n.bundle),
                           state: selected == nil ? .on : .off) { [weak self] _ in self?.choose(nil) }
        func action(_ t: SubtitleTrack) -> UIAction {
            UIAction(title: Self.title(t), subtitle: t.source, state: t == selected ? .on : .off) { [weak self] _ in
                self?.choose(t)
            }
        }
        var children: [UIMenuElement] = [off]
        if !own.isEmpty { children.append(UIMenu(options: .displayInline, children: own.map(action))) }
        let online = Self.shortlist(searched)
        if !online.isEmpty {
            children.append(UIMenu(title: String(localized: "En ligne", bundle: L10n.bundle), options: .displayInline,
                                   children: online.map(action)))
        }
        return UIMenu(title: String(localized: "Sous-titres", bundle: L10n.bundle),
                      image: UIImage(systemName: "captions.bubble"), children: children)
    }

    /// Trois pistes au plus par langue, dans l'ordre de la recherche, 24 en tout.
    static func shortlist(_ tracks: [SubtitleTrack]) -> [SubtitleTrack] {
        var count: [String: Int] = [:]
        return Array(tracks.filter { t in
            count[t.lang, default: 0] += 1
            return count[t.lang]! <= 3
        }.prefix(24))
    }

    static func title(_ t: SubtitleTrack) -> String {
        let name = L10n.locale.localizedString(forLanguageCode: t.lang)?.capitalized(with: L10n.locale) ?? t.lang.uppercased()
        return t.source == nil && t.label != t.lang && t.label != t.lang.uppercased() ? t.label : name
    }
}

/// Réplique en bas de l'image, au-dessus de la vidéo et sous les commandes.
struct SubtitleOverlay: View {
    let controller: SubtitleController

    var body: some View {
        VStack {
            Spacer()
            if let text = controller.text {
                Text(verbatim: text)
                    .font(.system(size: 46, weight: .semibold))
                    .foregroundStyle(.white)
                    .multilineTextAlignment(.center)
                    .shadow(color: .black, radius: 2)
                    .shadow(color: .black.opacity(0.8), radius: 6)
                    .padding(.horizontal, 24)
                    .padding(.vertical, 8)
                    .background(.black.opacity(0.35), in: RoundedRectangle(cornerRadius: 8))
                    .padding(.horizontal, 160)
                    .padding(.bottom, 70)
            }
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity)
        .allowsHitTesting(false)
    }
}
