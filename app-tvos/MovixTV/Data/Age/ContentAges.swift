import Foundation
import os

/// Titre à classer. `adult` : drapeau de TMDB, quand la liste le donne (18 ans d'office).
nonisolated struct TitleRef: Hashable, Sendable {
    let type: MediaType
    let id: Int
    var adult = false

    var key: String { "\(type.path):\(id)" }
}

/// Résultat de la vérification d'un titre.
nonisolated enum AgeCheck: Sendable, Equatable {
    /// Classification lue ; `nil` : TMDB n'en a aucune que l'on sache lire.
    case known(Int?)
    /// TMDB injoignable : rien n'est gardé, la prochaine demande réessaie.
    case unreachable
}

/// Âges des titres pour les profils enfant, demandés à TMDB un titre à la fois
/// (`release_dates`, `content_ratings`) comme le fait le site. Portage de
/// `ContentAges.kt` d'Android TV.
///
/// - Gardés en mémoire et sur disque : un âge vérifié sert 30 jours,
///   « aucune classification » un jour seulement (TMDB finit souvent par en avoir une).
/// - Une seule requête par titre, même demandé par plusieurs listes à la fois,
///   et `parallel` requêtes en même temps au plus.
/// - Un échec réseau n'est pas gardé.
///
/// Rien n'est demandé tant qu'aucun profil limité ne regarde : `keepAllowed`
/// rend la liste telle quelle sans restriction.
actor ContentAges {
    /// Âge gardé et date de la vérification.
    nonisolated struct Entry: Equatable, Sendable {
        var age: Int?
        var at: Date
    }

    static let maxParallel = 6
    static let verifiedTTL: TimeInterval = 30 * 24 * 3600
    static let unknownTTL: TimeInterval = 24 * 3600
    /// Titres gardés sur disque au plus (les plus récents) : quelques centaines de Ko.
    static let maxSaved = 5_000
    static let saveDelay: Duration = .seconds(3)
    private static let adultAge = 18
    private static let header = "v1"

    private let fetch: @Sendable (MediaType, Int) async throws -> Int?
    private let fileURL: URL?
    private let now: @Sendable () -> Date
    private let permits: AsyncSemaphore
    private let log = Logger(subsystem: "com.movix.tvos", category: "ages")

    private var memory: [String: Entry] = [:]
    private var inFlight: [String: Task<AgeCheck, Never>] = [:]
    private var loaded: Bool
    /// Âges demandés à TMDB depuis la dernière écriture.
    private var dirty = false
    private var saveTask: Task<Void, Never>?

    init(
        fetch: @escaping @Sendable (MediaType, Int) async throws -> Int?,
        fileURL: URL?,
        now: @escaping @Sendable () -> Date = { Date() },
        parallel: Int = ContentAges.maxParallel
    ) {
        self.fetch = fetch
        self.fileURL = fileURL
        self.now = now
        permits = AsyncSemaphore(max(parallel, 1))
        loaded = fileURL == nil
    }

    /// Cache sur disque dans `Caches/movix/ages.txt` (tvOS peut le vider : on redemandera).
    static func onDisk(fetch: @escaping @Sendable (MediaType, Int) async throws -> Int?) -> ContentAges {
        let caches = FileManager.default.urls(for: .cachesDirectory, in: .userDomainMask)[0]
        let dir = caches.appendingPathComponent("movix", isDirectory: true)
        try? FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
        return ContentAges(fetch: fetch, fileURL: dir.appendingPathComponent("ages.txt"))
    }

    /// Âge de `type` `id` : cache, sinon TMDB.
    func age(type: MediaType, id: Int) async -> AgeCheck {
        ensureLoaded()
        let key = TitleRef(type: type, id: id).key
        if let entry = fresh(key) { return .known(entry.age) }
        if let running = inFlight[key] { return await running.value }
        let task = Task { await self.request(key: key, type: type, id: id) }
        inFlight[key] = task
        return await task.value
    }

    /// Âge lu ailleurs (fiche complète, qui porte déjà les classifications) :
    /// gardé en mémoire sans requête ni écriture, puis sur disque avec la
    /// prochaine écriture.
    func learn(type: MediaType, id: Int, age: Int?) {
        memory[TitleRef(type: type, id: id).key] = Entry(age: age, at: now())
    }

    /// Les éléments de `items` visibles pour la restriction `limit`, dans leur
    /// ordre. Sans restriction : `items` tel quel, sans requête. Un titre dont
    /// l'âge n'a pas pu être vérifié compte comme non classé (caché pour un mineur).
    func keepAllowed<T: Sendable>(_ items: [T], limit: Int, ref: @Sendable (T) -> TitleRef) async -> [T] {
        if limit <= 0 || items.isEmpty { return items }
        ensureLoaded()
        let refs = items.map(ref)
        var seen = Set<String>()
        let toCheck = refs.filter { !$0.adult && seen.insert($0.key).inserted }
        let ages = await withTaskGroup(of: (String, Int?).self) { group in
            for r in toCheck {
                group.addTask {
                    if case .known(let age) = await self.age(type: r.type, id: r.id) { return (r.key, age) }
                    return (r.key, nil)
                }
            }
            var out: [String: Int?] = [:]
            for await (key, age) in group { out[key] = .some(age) }
            return out
        }
        return zip(items, refs).compactMap { item, r in
            let age: Int? = r.adult ? Self.adultAge : (ages[r.key] ?? nil)
            return AgeRules.allows(limit: limit, age: age) ? item : nil
        }
    }

    /// Écrit le cache sur disque s'il a changé (aussi fait tout seul quelques
    /// secondes après un nouvel âge).
    func save() async {
        saveTask?.cancel()
        saveTask = nil
        write()
    }

    // MARK: - Interne

    private func request(key: String, type: MediaType, id: Int) async -> AgeCheck {
        await permits.acquire()
        let result: AgeCheck
        do {
            let age = try await fetch(type, id)
            put(key, age)
            result = .known(age)
        } catch {
            log.warning("âge de \(key, privacy: .public) non vérifié : \(error.localizedDescription, privacy: .public)")
            result = .unreachable
        }
        await permits.release()
        inFlight[key] = nil
        return result
    }

    private func put(_ key: String, _ age: Int?) {
        memory[key] = Entry(age: age, at: now())
        guard fileURL != nil else { return }
        dirty = true
        saveTask?.cancel()
        saveTask = Task {
            try? await Task.sleep(for: Self.saveDelay)
            guard !Task.isCancelled else { return }
            self.write()
        }
    }

    private func fresh(_ key: String) -> Entry? {
        guard let entry = memory[key], Self.isFresh(age: entry.age, at: entry.at, now: now()) else { return nil }
        return entry
    }

    /// Lecture du fichier, une fois. Un âge appris avant (fiche ouverte au
    /// lancement) est plus récent : il reste. Lecture synchrone sur l'acteur :
    /// le fichier est petit et jamais lu sur le fil principal.
    private func ensureLoaded() {
        guard !loaded else { return }
        loaded = true
        guard let fileURL, let text = try? String(contentsOf: fileURL, encoding: .utf8) else { return }
        for (key, entry) in Self.decode(text, now: now()) where memory[key] == nil {
            memory[key] = entry
        }
    }

    private func write() {
        guard let fileURL, dirty else { return }
        // Jamais un fichier écrit sans les âges déjà sur le disque.
        ensureLoaded()
        dirty = false
        do {
            try Data(Self.encode(memory).utf8).write(to: fileURL, options: .atomic)
        } catch {
            log.warning("cache des âges non écrit : \(error.localizedDescription, privacy: .public)")
        }
    }

    // MARK: - Règles pures (testées)

    static func isFresh(age: Int?, at: Date, now: Date) -> Bool {
        now.timeIntervalSince(at) < (age == nil ? unknownTTL : verifiedTTL)
    }

    /// Une ligne par titre : `movie:603 12 1731600000000` (`-` : sans
    /// classification ; date en millisecondes), les plus récents d'abord.
    static func encode(_ entries: [String: Entry]) -> String {
        var out = header + "\n"
        let recent = entries.sorted { $0.value.at > $1.value.at || ($0.value.at == $1.value.at && $0.key < $1.key) }
        for (key, entry) in recent.prefix(maxSaved) {
            let millis = Int64((entry.at.timeIntervalSince1970 * 1000).rounded())
            out += "\(key) \(entry.age.map(String.init) ?? "-") \(millis)\n"
        }
        return out
    }

    /// Lecture tolérante : lignes abîmées et âges périmés ignorés, fichier
    /// d'un autre format ignoré.
    static func decode(_ text: String, now: Date) -> [String: Entry] {
        var lines = text.split(separator: "\n", omittingEmptySubsequences: false).makeIterator()
        guard let first = lines.next(), first.trimmingCharacters(in: .whitespaces) == header else { return [:] }
        var out: [String: Entry] = [:]
        while let line = lines.next() {
            let parts = line.trimmingCharacters(in: .whitespacesAndNewlines).split(separator: " ", omittingEmptySubsequences: false)
            guard parts.count == 3, isKey(parts[0]), let millis = Int64(parts[2]) else { continue }
            let age: Int?
            if parts[1] == "-" {
                age = nil
            } else if let n = Int(parts[1]) {
                age = n
            } else {
                continue
            }
            let at = Date(timeIntervalSince1970: Double(millis) / 1000)
            if isFresh(age: age, at: at, now: now) { out[String(parts[0])] = Entry(age: age, at: at) }
        }
        return out
    }

    /// `movie:603` ou `tv:1399`.
    private static func isKey(_ raw: Substring) -> Bool {
        let parts = raw.split(separator: ":", omittingEmptySubsequences: false)
        guard parts.count == 2, parts[0] == "movie" || parts[0] == "tv", !parts[1].isEmpty else { return false }
        return parts[1].allSatisfy(\.isASCII) && parts[1].allSatisfy(\.isNumber)
    }
}

/// Petit sémaphore asynchrone : `count` tâches au plus entre `acquire` et `release`.
actor AsyncSemaphore {
    private var available: Int
    private var waiters: [CheckedContinuation<Void, Never>] = []

    init(_ count: Int) { available = count }

    func acquire() async {
        if available > 0 {
            available -= 1
            return
        }
        await withCheckedContinuation { waiters.append($0) }
    }

    func release() {
        if waiters.isEmpty {
            available += 1
        } else {
            waiters.removeFirst().resume()
        }
    }
}
