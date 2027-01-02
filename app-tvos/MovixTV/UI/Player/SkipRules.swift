import Foundation

/// Que faire d'un passage : rien, un bouton « Passer », ou le sauter tout seul.
nonisolated enum SkipMode: String, Sendable { case off, button, auto }

/// Choix faits sur le site (« Passer l'intro ») et reçus du compte. Lus
/// seulement : la télé ne les modifie pas. Même règle que `skipSegmentPrefs.ts`
/// et `segmentConsensus.ts` du site, avec les mêmes cas (`tests/fixtures/passer.json`).
nonisolated struct SkipSettings: Sendable, Equatable {
    static let key = "playerSkipSegments"
    /// Base de la communauté Movix : ni réglable ni classable, toujours la première.
    static let community = "movix"

    var mode = SkipMode.button
    /// Mode de chaque type ; absent : celui de `mode`.
    var types: [SegmentKind: SkipMode] = [:]
    var providerOrder = ["skipdb", "introdb", "theintrodb", "aniskip"]
    var enabledProviders: Set<String> = ["skipdb", "introdb", "theintrodb", "aniskip"]
    var minConfidence = 0.4
    var minSources = 1
    /// Secondes entre le début du passage et le bouton.
    var promptDelay = 0.0
    /// Secondes ajoutées à la fin du passage ; négatif : saute moins loin.
    var endOffset = 0.0
    /// Propositions de la communauté pas encore adoptées, traitées comme les autres.
    var trustPending = false

    init() {}

    /// Une valeur absente ou inconnue garde le choix par défaut.
    init(_ stored: String?) {
        guard let stored, let root = (try? JSONSerialization.jsonObject(with: Data(stored.utf8))) as? [String: Any] else { return }
        mode = (root["mode"] as? String).flatMap(SkipMode.init) ?? mode
        for (name, value) in root["types"] as? [String: Any] ?? [:] {
            guard let kind = SegmentKind(rawValue: name), let type = value as? [String: Any] else { continue }
            types[kind] = type["enabled"] as? Bool == false ? .off : (type["mode"] as? String).flatMap(SkipMode.init)
        }
        let known = providerOrder
        func providers(_ field: String) -> [String] { (root[field] as? [Any] ?? []).compactMap { $0 as? String }.filter(known.contains) }
        let order = providers("providerOrder")
        providerOrder = order + known.filter { !order.contains($0) }
        let enabled = Set(providers("enabledProviders"))
        if !enabled.isEmpty { enabledProviders = enabled }
        func number(_ field: String, _ range: ClosedRange<Double>, _ fallback: Double) -> Double {
            (root[field] as? NSNumber).map { min(max($0.doubleValue, range.lowerBound), range.upperBound) } ?? fallback
        }
        minConfidence = number("minConfidence", 0...1, minConfidence)
        minSources = Int(number("minSources", 1...4, 1).rounded())
        promptDelay = number("promptDelay", 0...10, promptDelay)
        endOffset = number("endOffset", -10...10, endOffset)
        trustPending = root["trustPendingProposals"] as? Bool ?? false
    }

    /// Un mode général « rien » l'emporte sur le choix de chaque type.
    func mode(of kind: SegmentKind) -> SkipMode { mode == .off ? .off : types[kind] ?? mode }

    /// Bouton « Passer » à montrer à `t`.
    func offers(_ s: MediaSegment, at t: Double) -> Bool { mode(of: s.kind) == .button && t >= s.start + promptDelay }

    var allOff: Bool { SegmentKind.allCases.allSatisfy { mode(of: $0) == .off } }
}

nonisolated enum SkipRules {
    private struct Candidate { var source: String; var start, end, confidence: Double }
    private struct Ranked { var segment: MediaSegment; var confidence: Double; var sources: Int }

    // Tolérances du serveur (`mediaSegments/constants.js`), en secondes.
    private static let startTolerance = 3.0
    private static let endTolerance = 6.0
    private static let duplicateRatio = 0.6
    /// Plus court, le reste d'un passage rogné ne mérite pas un bouton.
    private static let minKept = 3.0

    /// Passages de la réponse `api/segments` selon les choix de la personne,
    /// jamais deux au même instant ; un type coupé n'y est pas.
    static func segments(from data: Data, duration: Double, settings: SkipSettings) -> [MediaSegment] {
        guard duration > 0, let root = (try? JSONSerialization.jsonObject(with: data)) as? [String: Any] else { return [] }
        var found = (root["segments"] as? [[String: Any]] ?? []).compactMap { agreed($0, duration: duration, settings: settings) }
        found = withoutOverlap(found)
        if settings.trustPending {
            let pending = (root["community"] as? [[String: Any]] ?? []).compactMap { proposal($0, duration: duration, settings: settings) }
            if !pending.isEmpty { found = withoutOverlap(found + pending) }
        }
        return found.map(\.segment).filter {
            $0.start >= 0 && $0.end > $0.start && $0.end <= duration + 1 && settings.mode(of: $0.kind) != .off
        }
    }

    /// Bornes sur lesquelles s'accordent les bases permises, la préférée en tête.
    private static func agreed(_ raw: [String: Any], duration: Double, settings: SkipSettings) -> Ranked? {
        guard let kind = (raw["type"] as? String).flatMap(SegmentKind.init) else { return nil }
        let pool = (raw["candidates"] as? [[String: Any]] ?? []).compactMap { c -> Candidate? in
            guard let source = c["source"] as? String, source == SkipSettings.community || settings.enabledProviders.contains(source),
                  let start = number(c["start"]), let end = number(c["end"]) else { return nil }
            return Candidate(source: source, start: start, end: end, confidence: number(c["confidence"]) ?? 0)
        }
        func rank(_ c: Candidate) -> Int { c.source == SkipSettings.community ? -1 : settings.providerOrder.firstIndex(of: c.source) ?? .max }
        guard let first = pool.first else { return nil }
        let leader = pool.dropFirst().reduce(first) { best, c in
            rank(c) != rank(best) ? (rank(c) < rank(best) ? c : best) : (c.confidence > best.confidence ? c : best)
        }
        let group = pool.filter { abs($0.start - leader.start) <= startTolerance && abs($0.end - leader.end) <= endTolerance }
        let sources = Set(group.map(\.source)).count
        let confidence = min(1, (group.map(\.confidence).max() ?? 0) + 0.15 * Double(sources - 1))
        guard sources >= settings.minSources, confidence >= settings.minConfidence else { return nil }
        return bounded(kind, start: median(group.map(\.start)), end: median(group.map(\.end)), duration: duration,
                       settings: settings, confidence: confidence, sources: sources)
    }

    /// Proposition pas encore adoptée ; sa confiance reste sous celle d'un vrai passage.
    private static func proposal(_ raw: [String: Any], duration: Double, settings: SkipSettings) -> Ranked? {
        guard raw["adopted"] as? Bool != true, let kind = (raw["type"] as? String).flatMap(SegmentKind.init),
              let start = number(raw["startMs"]), let end = number(raw["endMs"]) else { return nil }
        return bounded(kind, start: start / 1000, end: end / 1000, duration: duration, settings: settings,
                       confidence: min(0.3, 0.15 + 0.03 * max(0, number(raw["score"]) ?? 0)), sources: 1)
    }

    private static func bounded(_ kind: SegmentKind, start: Double, end: Double, duration: Double, settings: SkipSettings,
                                confidence: Double, sources: Int) -> Ranked {
        let end = min(duration, max(start + 1, end + settings.endOffset))
        return Ranked(segment: MediaSegment(kind: kind, start: start, end: end), confidence: confidence, sources: sources)
    }

    /// Le plus sûr d'abord. Un autre nom du même passage est retiré ; un
    /// passage qui déborde est réduit à son plus grand morceau libre.
    private static func withoutOverlap(_ list: [Ranked]) -> [Ranked] {
        let ranked = list.sorted {
            if $0.confidence != $1.confidence { return $0.confidence > $1.confidence }
            if $0.sources != $1.sources { return $0.sources > $1.sources }
            return $0.segment.start < $1.segment.start
        }
        var kept: [Ranked] = []
        for var r in ranked where r.segment.end > r.segment.start {
            let s = r.segment
            let others = kept.map(\.segment).filter { $0.end > s.start && $0.start < s.end }.sorted { $0.start < $1.start }
            if !others.isEmpty {
                let covered = others.reduce(0) { $0 + min(s.end, $1.end) - max(s.start, $1.start) }
                let shortest = others.map { $0.end - $0.start }.reduce(s.end - s.start, min)
                if covered / shortest >= duplicateRatio { continue }
                var free: [(start: Double, end: Double)] = []
                var cursor = s.start
                for o in others {
                    if o.start > cursor { free.append((cursor, o.start)) }
                    cursor = max(cursor, o.end)
                }
                if cursor < s.end { free.append((cursor, s.end)) }
                guard let first = free.first else { continue }
                let widest = free.dropFirst().reduce(first) { $1.end - $1.start > $0.end - $0.start ? $1 : $0 }
                guard widest.end - widest.start >= minKept else { continue }
                r.segment.start = widest.start
                r.segment.end = widest.end
            }
            kept.append(r)
        }
        return kept.sorted { $0.segment.start < $1.segment.start }
    }

    private static func median(_ values: [Double]) -> Double {
        let sorted = values.sorted(), middle = sorted.count / 2
        return sorted.count.isMultiple(of: 2) ? (sorted[middle - 1] + sorted[middle]) / 2 : sorted[middle]
    }

    private static func number(_ value: Any?) -> Double? { (value as? NSNumber)?.doubleValue }
}
