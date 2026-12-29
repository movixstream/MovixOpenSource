import Foundation

/// Lecteurs embed extraits sur la télé : au lancement, en fond, et à la demande.
extension PlayerController {
    // MARK: Extraction sur la télé

    /// Extrait les lecteurs trois à la fois, dans l'ordre de
    /// `SourceSelector.deviceCandidates`, et lance le premier qui marche.
    /// Une série a 3 s pour donner un flux avant que la suivante parte ; ses
    /// lecteurs lents continuent et comptent dès qu'ils finissent. Après la
    /// dernière série, on attend ceux qui restent. `false` si aucun n'a donné
    /// de flux. Repris de `playFromDevice` d'Android TV.
    func playFromDevice(at start: Double, only: Lang? = nil, maxBatches: Int = .max, waitSlow: Bool = true) async -> Bool {
        let candidates = SourceSelector.deviceCandidates(deviceSources, prefer: prefs.preferredVersion)
            .filter { !failedIds.contains($0.id) && (only == nil || $0.language == only) }
        guard !candidates.isEmpty else { return false }
        let request = target.request
        extracting = true
        defer { extracting = false }
        let batches = stride(from: 0, to: candidates.count, by: 3).map { Array(candidates[$0..<min($0 + 3, candidates.count)]) }
            .prefix(maxBatches)
        var tried: [PlaybackSource] = []
        var entries: [ExtractionRace.Entry<Extraction>] = []
        for (n, batch) in batches.enumerated() {
            let from = entries.count
            for s in batch {
                tried.append(s)
                entries.append(extractions.entry(s))
            }
            let wait: Duration? = waitSlow && n == batches.count - 1 ? nil : .seconds(3)
            let index = await ExtractionRace.firstGood(entries, ok: { $0.ok }, wait: wait, graceFrom: from)
            // Autre épisode ou écran fermé : celui d'après s'en occupe.
            guard !Task.isCancelled, request == target.request else { return true }
            for (i, s) in tried.enumerated() where entries[i].done?.ok == false { failedIds.insert(s.id) }
            refreshControls()
            if let index, let e = entries[index].done {
                let playable = DeviceExtractions.playable(tried[index], e)
                sources = sources.filter { $0.id != playable.id } + [playable]
                // Les autres extractions continuent : leur résultat servira aux bascules.
                await play(playable, at: start)
                return true
            }
        }
        return false
    }

    /// Extrait pendant la lecture les lecteurs pas encore essayés, deux à la
    /// fois, 3 s chacun avant de laisser partir les suivants : ceux qui
    /// marchent rejoignent le menu « Source ».
    func extractAllInBackground() {
        backgroundExtract?.cancel()
        let todo = SourceSelector.deviceCandidates(deviceSources, prefer: prefs.preferredVersion)
            .filter { s in !sources.contains { $0.id == s.id } }
        guard !todo.isEmpty else { return }
        let request = target.request
        backgroundExtract = Task { [weak self] in
            for pairStart in stride(from: 0, to: todo.count, by: 2) {
                guard let self, !Task.isCancelled, request == self.target.request else { return }
                let pair = Array(todo[pairStart..<min(pairStart + 2, todo.count)])
                let entries = pair.map { self.extractions.entry($0) }
                self.refreshControls()
                for (s, entry) in zip(pair, entries) {
                    Task { [weak self] in
                        guard let e = await entry.value() else { return }
                        self?.adopt(s, e, for: request)
                    }
                }
                let clock = ContinuousClock()
                let deadline = clock.now + .seconds(3)
                while !entries.allSatisfy(\.isFinished), clock.now < deadline {
                    try? await Task.sleep(for: .milliseconds(100))
                }
            }
        }
    }

    /// Extraction de fond finie : la source rejoint la liste si elle a marché.
    private func adopt(_ source: PlaybackSource, _ e: Extraction, for request: PlayRequest) {
        guard request == target.request else { return }
        guard e.ok else {
            failedIds.insert(source.id)
            refreshControls()
            return
        }
        guard !sources.contains(where: { $0.id == source.id }) else { return }
        sources.append(DeviceExtractions.playable(source, e))
        refreshControls()
    }

    // MARK: Lecteurs à extraire, à la demande

    /// Lecteur choisi dans le menu Source sans flux : extrait (un nouvel essai
    /// s'il avait échoué), puis lancé à la même position. Échec : la ligne
    /// reste, marquée, et un message le dit.
    func extractAndPlay(_ source: PlaybackSource) {
        guard extractingId == nil, source.embedUrl != nil else { return }
        extractingId = source.id
        failedIds.remove(source.id)
        let entry = extractions.retry(source)
        let request = target.request
        refreshControls()
        Task { [weak self] in
            let e = await entry.value()
            guard let self, request == self.target.request else { return }
            self.extractingId = nil
            guard let e, e.ok else {
                self.failedIds.insert(source.id)
                self.show(String(localized: "Ce lecteur n'a pas pu être extrait. Choisis-en un autre.", bundle: L10n.bundle))
                self.refreshControls()
                return
            }
            let playable = DeviceExtractions.playable(source, e)
            if !self.sources.contains(where: { $0.id == playable.id }) { self.sources.append(playable) }
            self.select(playable)
        }
    }

    // MARK: Pour « Vérifier la qualité »

    /// Attente d'une extraction avant de la compter « ne répond pas ».
    private static let qualityExtractWait: Duration = .seconds(15)

    /// Qualité d'une source : extraite d'abord si besoin, puis sondée.
    func measure(_ s: PlaybackSource) async -> QualityResult {
        // À la demande (VoltaFlux) : rien à sonder sans brûler son URL à usage unique.
        if s.onDemand { return .unknown }
        let request = target.request
        var stream = s
        if !s.playable {
            let entry = extractions.entry(s)
            refreshControls()
            let e = await Self.value(of: entry, within: Self.qualityExtractWait)
            guard request == target.request else { return .unavailable }
            refreshControls()
            guard let e, e.ok else { return .unavailable }
            // Extraite : lançable tout de suite, à sa place dans le menu.
            stream = DeviceExtractions.playable(s, e)
            if !sources.contains(where: { $0.id == stream.id }) { sources.append(stream) }
        }
        switch await probe.probe(stream) {
        case .unreachable:
            return .unavailable
        case .unknown:
            return .unknown
        case .found(let variants):
            return SourceSelector.rate(variants, supports: CodecSupport.supports).map { .measured($0) } ?? .unknown
        }
    }

    /// Résultat d'une extraction attendue au plus `limit` (elle continue au-delà).
    private static func value(of entry: ExtractionRace.Entry<Extraction>, within limit: Duration) async -> Extraction? {
        let clock = ContinuousClock()
        let deadline = clock.now + limit
        while !entry.isFinished, clock.now < deadline, !Task.isCancelled {
            try? await Task.sleep(for: .milliseconds(100))
        }
        return entry.done
    }
}
