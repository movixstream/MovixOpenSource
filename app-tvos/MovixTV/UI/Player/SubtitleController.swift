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
    /// Répliques du fichier, puis telles qu'elles s'affichent (traduites et décalées).
    @ObservationIgnored private var original: [SubtitleCue] = []
    @ObservationIgnored private var cues: [SubtitleCue] = []
    /// Décalage en secondes ; positif : les répliques arrivent plus tard.
    @ObservationIgnored private(set) var delay: Double = 0
    @ObservationIgnored private(set) var translation: SubtitleTranslation?
    /// Message bref à montrer sur la vidéo.
    @ObservationIgnored var onNotice: ((String) -> Void)?
    @ObservationIgnored private var translationTask: Task<Void, Never>?
    /// Traductions faites pour ce titre, par piste et par langue.
    @ObservationIgnored private var translated: [String: [String: String]] = [:]
    @ObservationIgnored private var position: Double = 0
    @ObservationIgnored private let translator: SubtitleTranslator
    @ObservationIgnored private var source: PlaybackSource?
    /// Choix fait dans le menu : il passe avant la règle automatique.
    @ObservationIgnored private var userChoice: SubtitleTrack??
    @ObservationIgnored private var loadTask: Task<Void, Never>?
    @ObservationIgnored private let session: URLSession
    @ObservationIgnored private let log = Logger(subsystem: "com.movix.tvos", category: "subtitles")

    init(session: URLSession) {
        self.session = session
        translator = SubtitleTranslator(session: session)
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
        delay = 0
        translated = [:]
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
        self.position = position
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
        translationTask?.cancel()
        translation = nil
        original = []
        rebuild()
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
            self.original = parsed
            self.rebuild()
            self.onChange?()
            self.loadTask = nil
            log.info("sous-titres \(track.lang, privacy: .public) : \(parsed.count) réplique(s)")
        }
    }

    // MARK: Décalage et traduction

    private func rebuild() {
        cues = Subtitles.shown(original, delay: delay, translation: translation?.texts ?? [:])
    }

    /// Décalages proposés, d'un seul geste : le menu du lecteur se ferme après chaque choix.
    static let delaySteps: [Double] = [0.5, 1, 1.5, 2, 3, 5, 10]

    func setDelay(_ seconds: Double) {
        delay = Subtitles.clampedDelay(seconds)
        rebuild()
        onNotice?(delayTitle)
        onChange?()
    }

    private var delayTitle: String { String(localized: "Décalage : \(Self.delayLabel(delay, locale: L10n.locale))", bundle: L10n.bundle) }

    /// Traduit la piste affichée, en commençant par les répliques à venir ;
    /// `nil` rend le texte d'origine.
    func translate(to language: String?) {
        translationTask?.cancel()
        translation = nil
        defer {
            rebuild()
            onChange?()
        }
        guard let language, let track = selected, !original.isEmpty else { return }
        let key = "\(track.url)|\(language)"
        let known = translated[key] ?? [:]
        let chunks = SubtitleTranslator.chunks(original.filter { known[$0.text] == nil }, from: position - delay)
        translation = SubtitleTranslation(language: language, texts: known, running: !chunks.isEmpty)
        guard !chunks.isEmpty else { return }
        translationTask = Task { [translator, log] in
            // Trois blocs à la fois, comme sur le site.
            for start in stride(from: 0, to: chunks.count, by: 3) {
                let found = await withTaskGroup(of: [String: String].self) { group in
                    for chunk in chunks[start..<min(start + 3, chunks.count)] {
                        group.addTask { await translator.translate(chunk, to: language) }
                    }
                    var all: [String: String] = [:]
                    for await part in group { all.merge(part) { $1 } }
                    return all
                }
                guard !Task.isCancelled else { return }
                // Tous les services refusent : les blocs suivants le seraient aussi.
                if found.isEmpty { break }
                self.translation?.texts.merge(found) { $1 }
                self.rebuild()
            }
            let texts = self.translation?.texts ?? [:]
            self.translated[key] = texts
            self.translation?.running = false
            log.info("sous-titres traduits : \(texts.count) réplique(s)")
            if texts.isEmpty {
                self.translation = nil
                self.onNotice?(String(localized: "Traduction impossible pour le moment.", bundle: L10n.bundle))
            }
            self.onChange?()
        }
    }

    /// Langues de traduction proposées : celle de l'appli, puis l'autre, sauf celle de la piste.
    static func translationLanguages(track: String, app: String) -> [String] {
        ([app] + ["fr", "en"].filter { $0 != app }).filter { $0 != track }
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
        // Avant les pistes, qui peuvent être nombreuses.
        if selected != nil { children.append(UIMenu(options: .displayInline, children: [delayMenu(), translationMenu()].compactMap { $0 })) }
        if !own.isEmpty { children.append(UIMenu(options: .displayInline, children: own.map(action))) }
        let online = Self.shortlist(searched)
        if !online.isEmpty {
            children.append(UIMenu(title: String(localized: "En ligne", bundle: L10n.bundle), options: .displayInline,
                                   children: online.map(action)))
        }
        return UIMenu(title: String(localized: "Sous-titres", bundle: L10n.bundle),
                      image: UIImage(systemName: "captions.bubble"), children: children)
    }

    /// « +0,5 s », « 0 s », selon la langue de l'appli.
    static func delayLabel(_ seconds: Double, locale: Locale) -> String {
        seconds.formatted(.number.precision(.fractionLength(0...1)).sign(strategy: .always(includingZero: false)).locale(locale)) + " s"
    }

    private func delayMenu() -> UIMenu {
        func row(_ value: Double) -> UIAction {
            UIAction(title: Self.delayLabel(value, locale: L10n.locale), state: value == delay ? .on : .off) { [weak self] _ in self?.setDelay(value) }
        }
        return UIMenu(title: delayTitle, image: UIImage(systemName: "timer"), children: [
            UIMenu(options: .displayInline, children: [row(0)]),
            UIMenu(title: String(localized: "Plus tard", bundle: L10n.bundle), options: .displayInline, children: Self.delaySteps.map(row)),
            UIMenu(title: String(localized: "Plus tôt", bundle: L10n.bundle), options: .displayInline, children: Self.delaySteps.map { row(-$0) }),
        ])
    }

    private func translationMenu() -> UIMenu? {
        guard let selected, !original.isEmpty else { return nil }
        func name(_ code: String) -> String { L10n.locale.localizedString(forLanguageCode: code)?.capitalized(with: L10n.locale) ?? code }
        let app = L10n.locale.language.languageCode?.identifier ?? "fr"
        var rows = [UIAction(title: String(localized: "Texte d'origine", bundle: L10n.bundle), state: translation == nil ? .on : .off) {
            [weak self] _ in self?.translate(to: nil)
        }]
        rows += Self.translationLanguages(track: selected.lang, app: app).map { code in
            let running = translation?.language == code && translation?.running == true
            return UIAction(title: name(code), subtitle: running ? String(localized: "traduction…", bundle: L10n.bundle) : nil,
                            state: translation?.language == code ? .on : .off) { [weak self] _ in self?.translate(to: code) }
        }
        return UIMenu(title: String(localized: "Traduire", bundle: L10n.bundle), image: UIImage(systemName: "translate"), children: rows)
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

/// Traduction en cours ou finie de la piste affichée.
nonisolated struct SubtitleTranslation: Equatable, Sendable {
    var language: String
    /// Traduction de chaque réplique ; absente, elle garde son texte d'origine.
    var texts: [String: String] = [:]
    var running = false
}

/// Réplique en bas de l'image, au-dessus de la vidéo et sous les commandes.
struct SubtitleOverlay: View {
    let controller: SubtitleController
    /// Style choisi dans les réglages (`SubtitleStyle`), suivi en direct.
    @AppStorage(SubtitleStyle.key) private var stored: String?

    var body: some View {
        let style = SubtitleStyle.decode(stored)
        VStack {
            Spacer()
            if let text = controller.text {
                SubtitleLine(text: text, style: style)
                    .padding(.horizontal, 160)
                    .padding(.bottom, style.raised ? 250 : 70)
            }
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity)
        .allowsHitTesting(false)
    }
}
