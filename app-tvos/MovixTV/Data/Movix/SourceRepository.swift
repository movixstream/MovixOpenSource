import Foundation
import os

/// Interroge en parallèle toutes les routes de sources de la Main API et rend
/// la liste brute des sources, comme `SourceRepository.kt` d'Android TV. Une
/// route absente, en erreur ou trop lente donne simplement zéro source. Les
/// fichiers SwiftFlux ne s'obtiennent que par la route signée des télés
/// reliées. MiamMiam (VoltaFlux) n'est qu'annoncé ici : son URL se demande au
/// moment de lire (`PlaybackSource.onDemand`).
nonisolated struct SourceRepository: Sendable {
    /// Une route : chemin, paramètres, parseur. `key` : la clé VIP y est
    /// envoyée, le serveur rend alors une adresse qui passe par son relais.
    /// `retryPending` : redemander une réponse « en préparation ».
    struct Route: Sendable {
        var provider: Provider
        var path: String
        var query: [String: String] = [:]
        var key = false
        var retryPending = true
        var parse: @Sendable (Any?) -> [PlaybackSource]
    }

    /// URL d'un fichier SwiftFlux et sa qualité annoncée, ou `nil` si le serveur refuse.
    typealias SwiftFluxResolver = @Sendable (_ index: Int) async -> (url: String, quality: String?)?

    /// Le CDN de SwiftFlux est censé n'accepter que les domaines Movix.
    static let siteReferer = "https://movix.luxe/"
    static let pendingRetryDelay: Duration = .milliseconds(2_500)

    let api: MovixApi
    /// Sources anime-sama des titres d'animation (`AnimeSources.load`).
    let anime: (@Sendable (PlayRequest) async -> [PlaybackSource])?
    /// Nos vidéos hébergées sur Vodix (`VodixSources.load`).
    let vodix: (@Sendable (PlayRequest) async -> [PlaybackSource])?

    init(
        api: MovixApi,
        vodix: (@Sendable (PlayRequest) async -> [PlaybackSource])? = nil,
        anime: (@Sendable (PlayRequest) async -> [PlaybackSource])? = nil
    ) {
        self.api = api
        self.vodix = vodix
        self.anime = anime
    }

    /// Les routes à appeler pour `req`, d'après le contrat relevé dans le code du site.
    func routes(_ req: PlayRequest) -> [Route] {
        let id = req.tmdbId
        if !req.isTv {
            var list = [
                Route(provider: .links, path: "api/links/movie/\(id)", parse: { SourceParsers.links($0) }),
                Route(provider: .coflix, path: "api/tmdb/movie/\(id)", parse: { SourceParsers.coflix($0) }),
            ]
            if let imdb = req.imdbId {
                list.append(Route(provider: .omega, path: "api/imdb/movie/\(imdb)", parse: { SourceParsers.omega($0) }))
            }
            list += [
                Route(provider: .purstream, path: "api/purstream/movie/\(id)/stream", key: true, parse: { SourceParsers.purstream($0) }),
                Route(provider: .fstream, path: "api/fstream/movie/\(id)", parse: { SourceParsers.fstream($0, episode: nil) }),
                Route(provider: .wiflix, path: "api/wiflix/movie/\(id)", parse: { SourceParsers.vfVostfr(.wiflix, $0, episode: nil) }),
                Route(provider: .j1f, path: "api/j1f/movie/\(id)", parse: { SourceParsers.vfVostfr(.j1f, $0, episode: nil) }),
                Route(provider: .swiftflow, path: "api/swiftflow/movie/\(id)",
                      parse: { SourceParsers.vfVostfr(.swiftflow, $0, episode: nil) + SourceParsers.swiftfluxEntries($0) }),
                // Catalogue pas encore chargé (`pending`) : absent, sans faire attendre les autres routes.
                Route(provider: .voltaflux, path: "api/voltaflux/movie/\(id)", retryPending: false, parse: { SourceParsers.voltaflux($0) }),
                Route(provider: .viper, path: "api/cpasmal/movie/\(id)", parse: { SourceParsers.viper($0, isTv: false) }),
                Route(provider: .kisskh, path: "api/kisskh/movie/\(id)", key: true, parse: { SourceParsers.kisskh($0) }),
            ]
            return list
        }
        let s = req.season ?? 1
        let e = req.episode ?? 1
        let se = ["season": "\(s)", "episode": "\(e)"]
        let ep = ["episode": "\(e)"]
        return [
            Route(provider: .links, path: "api/links/tv/\(id)", query: se, parse: { SourceParsers.links($0) }),
            Route(provider: .coflix, path: "api/tmdb/tv/\(id)", query: se, parse: { SourceParsers.coflix($0) }),
            Route(provider: .purstream, path: "api/purstream/tv/\(id)/stream", query: se, key: true, parse: { SourceParsers.purstream($0) }),
            Route(provider: .fstream, path: "api/fstream/tv/\(id)/season/\(s)", query: ep, parse: { SourceParsers.fstream($0, episode: e) }),
            Route(provider: .wiflix, path: "api/wiflix/tv/\(id)/\(s)", query: ep, parse: { SourceParsers.vfVostfr(.wiflix, $0, episode: e) }),
            Route(provider: .j1f, path: "api/j1f/tv/\(id)/season/\(s)", query: ep, parse: { SourceParsers.vfVostfr(.j1f, $0, episode: e) }),
            Route(provider: .swiftflow, path: "api/swiftflow/tv/\(id)/season/\(s)", query: ep,
                  parse: { SourceParsers.vfVostfr(.swiftflow, $0, episode: e) + SourceParsers.swiftfluxEntries($0) }),
            Route(provider: .voltaflux, path: "api/voltaflux/tv/\(id)/season/\(s)", query: ep, retryPending: false,
                  parse: { SourceParsers.voltaflux($0) }),
            // Le site n'envoie pas `?episode` ici, mais le serveur n'enrichit une
            // série que s'il le reçoit (embedExtraction.js) : on l'ajoute.
            Route(provider: .viper, path: "api/cpasmal/tv/\(id)/\(s)/\(e)", query: ep, parse: { SourceParsers.viper($0, isTv: true) }),
            Route(provider: .kisskh, path: "api/kisskh/tv/\(id)", query: se, key: true, parse: { SourceParsers.kisskh($0) }),
            Route(provider: .vox, path: "api/drama/tv/\(id)", query: se, parse: { SourceParsers.vox($0) }),
        ]
    }

    /// Toutes les sources de `req`, une fois toutes les routes finies, dans l'ordre des routes.
    func load(
        _ req: PlayRequest,
        vipKey: String?,
        perRoute: Duration = .seconds(35),
        swiftflux: SwiftFluxResolver? = nil
    ) async -> [PlaybackSource] {
        var out: [Part] = []
        for await part in parts(req, vipKey: vipKey, perRoute: perRoute, swiftflux: swiftflux) { out.append(part) }
        return Self.joined(out)
    }

    /// Réponse d'une route ; `order` : sa place, quel que soit son temps de réponse.
    struct Part: Sendable {
        var order: Int
        var sources: [PlaybackSource]
    }

    static func joined(_ parts: [Part]) -> [PlaybackSource] { parts.sorted { $0.order < $1.order }.flatMap(\.sources) }

    /// Les sources de `req`, route par route, dès qu'elles répondent. `vipKey` (clé vérifiée) ne part qu'aux
    /// routes `Route.key`. Chaque route a `perRoute` pour répondre ; une réponse
    /// « en préparation » (202 ou `pending: true`) est redemandée deux fois.
    func parts(
        _ req: PlayRequest,
        vipKey: String?,
        perRoute: Duration = .seconds(35),
        swiftflux: SwiftFluxResolver? = nil
    ) -> AsyncStream<Part> {
        AsyncStream { continuation in
            let work = Task {
                await fetchAll(req, vipKey: vipKey, perRoute: perRoute, swiftflux: swiftflux) { continuation.yield($0) }
                continuation.finish()
            }
            continuation.onTermination = { _ in work.cancel() }
        }
    }

    private func fetchAll(
        _ req: PlayRequest,
        vipKey: String?,
        perRoute: Duration,
        swiftflux: SwiftFluxResolver?,
        onPart: @escaping @Sendable (Part) -> Void
    ) async {
        let log = Logger(subsystem: "com.movix.tvos", category: "sources")
        // Mode anime : numéros d'anime-sama, faux pour les routes TMDB.
        let routes = req.isAnimeMode ? [] : routes(req)
        await withTaskGroup(of: Void.self) { group in
            for (index, route) in routes.enumerated() {
                group.addTask {
                    let started = ContinuousClock.now
                    let fetched = await Self.withTimeout(perRoute) { await fetch(route, vipKey: vipKey) } ?? []
                    let result = await Self.resolveMp4(fetched, swiftflux: swiftflux)
                    log.info("\(route.provider.label, privacy: .public) : \(result.count) source(s), \(result.filter(\.playable).count) jouable(s), \(Self.millis(since: started)) ms")
                    onPart(Part(order: index, sources: result))
                }
            }
            for (offset, extra) in [(Provider.anime, anime), (Provider.vodix, vodix)].enumerated() {
                guard let load = extra.1 else { continue }
                let provider = extra.0
                group.addTask {
                    let started = ContinuousClock.now
                    let result = await Self.withTimeout(perRoute) { await load(req) } ?? []
                    log.info("\(provider.label, privacy: .public) : \(result.count) source(s), \(Self.millis(since: started)) ms")
                    onPart(Part(order: routes.count + offset, sources: result))
                }
            }
        }
    }

    /// Fichiers SwiftFlux annoncés : URL demandée tout de suite (au plus 3, en
    /// parallèle) quand la télé est reliée, sinon retirés.
    static func resolveMp4(_ list: [PlaybackSource], swiftflux: SwiftFluxResolver?) async -> [PlaybackSource] {
        let mp4 = list.filter { $0.mp4Index != nil }
        let rest = list.filter { $0.mp4Index == nil }
        guard !mp4.isEmpty, let swiftflux else { return rest }
        let resolved = await withTaskGroup(of: (Int, PlaybackSource?).self) { group in
            for (index, source) in mp4.prefix(3).enumerated() {
                group.addTask {
                    guard let found = await withTimeout(.seconds(10), { await swiftflux(source.mp4Index!) }) ?? nil else { return (index, nil) }
                    var ready = source
                    ready.streamUrl = found.url
                    ready.quality = found.quality ?? source.quality
                    ready.headers = ["Referer": siteReferer]
                    return (index, ready)
                }
            }
            var out: [(Int, PlaybackSource)] = []
            for await (index, source) in group { if let source { out.append((index, source)) } }
            return out.sorted { $0.0 < $1.0 }.map(\.1)
        }
        return rest + resolved
    }

    private func fetch(_ route: Route, vipKey: String?) async -> [PlaybackSource] {
        for attempt in 0..<3 {
            guard let body = try? await api.getSource(path: route.path, query: route.query, vipKey: route.key ? vipKey : nil) else { return [] }
            let root = body.pending ? nil : try? JSONSerialization.jsonObject(with: Data(body.body.utf8), options: .fragmentsAllowed)
            if !body.pending && !SourceParsers.isPending(root) { return route.parse(root) }
            if !route.retryPending { return [] }
            if attempt < 2 {
                do { try await Task.sleep(for: Self.pendingRetryDelay) } catch { return [] }
            }
        }
        return []
    }

    /// Résultat de `operation`, ou `nil` si elle dépasse `limit` (elle est alors annulée).
    static func withTimeout<T: Sendable>(_ limit: Duration, _ operation: @escaping @Sendable () async -> T) async -> T? {
        await withTaskGroup(of: T?.self) { group in
            group.addTask { await operation() }
            group.addTask {
                try? await Task.sleep(for: limit)
                return nil
            }
            let first = await group.next() ?? nil
            group.cancelAll()
            return first
        }
    }

    private static func millis(since start: ContinuousClock.Instant) -> Int {
        let elapsed = ContinuousClock.now - start
        return Int(elapsed.components.seconds * 1000 + elapsed.components.attoseconds / 1_000_000_000_000_000)
    }
}
