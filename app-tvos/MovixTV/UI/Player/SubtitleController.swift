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
    /// Commandes du lecteur à l'écran : le texte monte au-dessus d'elles.
    var controlsShown = false
    private(set) var selected: SubtitleTrack?
    private(set) var searched: [SubtitleTrack] = []
    /// Pistes de la vidéo elle-même : dessinées et listées par le lecteur du système, mais la règle d'office les compte.
    @ObservationIgnored private(set) var embedded: [SubtitleTrack] = []
    /// Piste de la vidéo à allumer (son rang), `nil` pour l'éteindre.
    @ObservationIgnored var onEmbedded: ((Int?) -> Void)?
    /// Fichiers qui n'ont pas chargé : plus choisis d'office.
    @ObservationIgnored private var broken: Set<String> = []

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
    /// Langue de traduction choisie : gardée à l'épisode suivant.
    @ObservationIgnored private var translatesTo: String?
    /// Vidéo en cours : le décalage n'est repris que pour elle, comme sur le site.
    @ObservationIgnored private var video = ""
    private static let delayKey = "movix_tv_subtitle_delay"
    /// Style changé dans le menu : il suit le compte.
    @ObservationIgnored var onStyle: ((SubtitleStyle) -> Void)?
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
    var tracks: [SubtitleTrack] { (known?.subtitles ?? []) + searched }

    /// La source, avec les pistes de la vidéo et sans les fichiers en panne.
    private var known: PlaybackSource? {
        var known = source
        known?.subtitles = (source?.subtitles ?? []).filter { !broken.contains($0.url) } + embedded
        return known
    }

    /// Nouveau titre ou nouvel épisode : tout repart de zéro.
    func reset(for video: String) {
        loadTask?.cancel()
        searched = []
        embedded = []
        broken = []
        source = nil
        userChoice = nil
        audioLanguage = nil
        self.video = video
        let kept = UserDefaults.standard.dictionary(forKey: Self.delayKey)
        delay = kept?["video"] as? String == video ? Subtitles.clampedDelay(kept?["delay"] as? Double ?? 0) : 0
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
        // Les pistes de l'ancienne vidéo partent avec elle.
        embedded = []
        if selected?.embeddedIndex != nil { selected = nil }
        autoPick()
        onChange?()
    }

    /// Pistes trouvées dans la vidéo qui vient de s'ouvrir.
    func embeddedFound(_ tracks: [SubtitleTrack]) {
        guard !tracks.isEmpty else { return }
        embedded = tracks
        autoPick()
        onChange?()
    }

    /// Piste choisie ou éteinte dans le menu du système.
    func embeddedChanged(_ index: Int?) {
        guard index != selected?.embeddedIndex else { return }
        choose(index.flatMap { embedded.indices.contains($0) ? embedded[$0] : nil })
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
            return apply(Self.pick(language: wanted.lang, source: known, searched: online) ?? selected)
        }
        switch SubtitleAuto.pick(pref: prefs.subtitles(for: version), source: known, searched: online, audioLang: audioLanguage) {
        case .track(let track): apply(track)
        case .off: apply(nil)
        // Langue voulue pas encore trouvée : une piste d'une autre source ne reste pas.
        case .wait: if let selected, !tracks.contains(selected) { apply(nil) }
        }
    }

    private var online: [SubtitleTrack] { searched.filter { !broken.contains($0.url) } }

    static func pick(language: String, source: PlaybackSource?, searched: [SubtitleTrack]) -> SubtitleTrack? {
        let own = (source?.subtitles ?? []).filter { $0.lang.hasPrefix(language) }
        return own.first(where: \.isDefault) ?? own.first ?? searched.first { $0.lang == language }
    }

    private func apply(_ track: SubtitleTrack?) {
        guard track != selected else { return }
        if track != nil || selected?.embeddedIndex != nil { onEmbedded?(track?.embeddedIndex) }
        selected = track
        translationTask?.cancel()
        translation = nil
        original = []
        rebuild()
        text = nil
        loadTask?.cancel()
        loadTask = nil
        guard let track, track.embeddedIndex == nil, let url = URL(string: track.url) else { return }
        loadTask = Task { [session, log] in
            var request = URLRequest(url: url, timeoutInterval: 15)
            request.setValue(ExternalSubtitles.userAgent, forHTTPHeaderField: "User-Agent")
            for (name, value) in track.headers { request.setValue(value, forHTTPHeaderField: name) }
            let data = try? await session.data(for: request).0
            guard !Task.isCancelled else { return }
            let parsed = await Task.detached { data.map { Subtitles.parse(Subtitles.decode($0)) } ?? [] }.value
            guard !Task.isCancelled, self.selected == track else { return }
            guard !parsed.isEmpty else {
                log.warning("sous-titres \(track.lang, privacy: .public) illisibles")
                self.broken.insert(track.url)
                if self.userChoice == .some(.some(track)) { self.userChoice = .some(nil) }
                self.apply(nil)
                self.onNotice?(String(localized: "Ces sous-titres ne se chargent pas.", bundle: L10n.bundle))
                self.onChange?()
                return
            }
            self.original = parsed
            self.rebuild()
            if let language = self.translatesTo, language != track.lang { self.translate(to: language) }
            self.onChange?()
            self.loadTask = nil
            log.info("sous-titres \(track.lang, privacy: .public) : \(parsed.count) réplique(s)")
        }
    }

    // MARK: Décalage et traduction

    private func rebuild() {
        cues = Subtitles.shown(original, delay: delay, translation: translation?.texts ?? [:])
    }

    /// Pas proposés, ajoutés au décalage en cours, comme sur le site.
    static let delaySteps: [Double] = [0.5, 3]

    func setDelay(_ seconds: Double) {
        delay = Subtitles.clampedDelay(seconds)
        UserDefaults.standard.set(["video": video, "delay": delay], forKey: Self.delayKey)
        rebuild()
        onNotice?(delayTitle)
        onChange?()
    }

    private var delayTitle: String { String(localized: "Synchro des sous-titres : \(Self.delayLabel(delay, locale: L10n.locale))", bundle: L10n.bundle) }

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

    /// Langues de traduction proposées, les mêmes que sur Android TV et LG, sauf celle de la piste.
    static func translationLanguages(track: String) -> [String] {
        ["fr", "en", "es", "de", "it", "pt", "nl", "ar", "tr", "pl", "ru", "ja", "ko", "zh", "hi", "ro", "sv", "el"].filter { $0 != track }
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
        if let selected, selected.embeddedIndex == nil { children.append(UIMenu(options: .displayInline, children: [delayMenu(), translationMenu()].compactMap { $0 })) }
        if selected?.embeddedIndex == nil, selected != nil { children.append(sizeMenu()) }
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
        func row(_ step: Double) -> UIAction {
            UIAction(title: Self.delayLabel(step, locale: L10n.locale)) { [weak self] _ in
                guard let self else { return }
                self.setDelay(self.delay + step)
            }
        }
        let zero = UIAction(title: String(localized: "Réinitialiser", bundle: L10n.bundle), image: UIImage(systemName: "arrow.counterclockwise"),
                            attributes: delay == 0 ? .disabled : []) { [weak self] _ in self?.setDelay(0) }
        return UIMenu(title: delayTitle, image: UIImage(systemName: "timer"), children: [
            UIMenu(options: .displayInline, children: [zero]),
            UIMenu(title: String(localized: "Plus tard", bundle: L10n.bundle), options: .displayInline, children: Self.delaySteps.map(row)),
            UIMenu(title: String(localized: "Plus tôt", bundle: L10n.bundle), options: .displayInline, children: Self.delaySteps.map { row(-$0) }),
        ])
    }

    /// Taille du texte, sans quitter la vidéo ; le reste du style est dans les Paramètres.
    private func sizeMenu() -> UIMenu {
        let style = SubtitleStyle.load()
        return UIMenu(title: String(localized: "Taille", bundle: L10n.bundle), image: UIImage(systemName: "textformat.size"),
                      children: SubtitleStyle.sizes.map { size in
                          UIAction(title: SubtitleStyleSettingsView.percent(size), state: size == style.size ? .on : .off) { [weak self] _ in
                              var next = SubtitleStyle.load()
                              next.size = size
                              SubtitleStyle.save(next)
                              self?.onStyle?(next)
                              self?.onChange?()
                          }
                      })
    }

    private func translationMenu() -> UIMenu? {
        guard let selected, !original.isEmpty else { return nil }
        func name(_ code: String) -> String { L10n.locale.localizedString(forLanguageCode: code)?.capitalized(with: L10n.locale) ?? code }
        var rows = [UIAction(title: String(localized: "Texte d'origine", bundle: L10n.bundle), state: translation == nil ? .on : .off) {
            [weak self] _ in
            self?.translatesTo = nil
            self?.translate(to: nil)
        }]
        rows += Self.translationLanguages(track: selected.lang).map { code in
            let running = translation?.language == code && translation?.running == true
            return UIAction(title: name(code), subtitle: running ? String(localized: "traduction…", bundle: L10n.bundle) : nil,
                            state: translation?.language == code ? .on : .off) { [weak self] _ in
                self?.translatesTo = code
                self?.translate(to: code)
            }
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

    /// Hauteurs d'Android TV et de LG.
    static func bottom(raised: Bool, controls: Bool) -> CGFloat {
        controls ? (raised ? 400 : 300) : (raised ? 280 : 88)
    }

    var body: some View {
        let style = SubtitleStyle.decode(stored)
        VStack {
            Spacer()
            if let text = controller.text {
                SubtitleLine(text: text, style: style)
                    .padding(.horizontal, 160)
                    .padding(.bottom, Self.bottom(raised: style.raised, controls: controller.controlsShown))
            }
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity)
        .allowsHitTesting(false)
    }
}
