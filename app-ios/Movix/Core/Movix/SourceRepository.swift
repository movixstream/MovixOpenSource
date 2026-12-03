import Foundation

/// Interroge en parallèle toutes les routes de sources de la Main API,
/// ainsi que Vodix et anime-sama pour les œuvres d'animation.
final class SourceRepository: @unchecked Sendable {
  struct Route: Sendable {
    let provider: Provider
    let path: String
    let query: [String: String]
    let resolve: Bool
    let parse: @Sendable (Any?) -> [PlaybackSource]

    init(
      provider: Provider,
      path: String,
      query: [String: String] = [:],
      resolve: Bool = true,
      parse: @escaping @Sendable (Any?) -> [PlaybackSource]
    ) {
      self.provider = provider
      self.path = path
      self.query = query
      self.resolve = resolve
      self.parse = parse
    }
  }

  private let api: MovixApiClient
  private let vodix: VodixSources

  init(api: MovixApiClient, vodix: VodixSources) {
    self.api = api
    self.vodix = vodix
  }

  func routes(for req: PlayRequest) -> [Route] {
    let id = req.tmdbId
    if !req.isTv {
      var list: [Route] = [
        Route(provider: .links, path: "api/links/movie/\(id)", parse: SourceParsers.links),
        Route(provider: .coflix, path: "api/tmdb/movie/\(id)", parse: SourceParsers.coflix),
        Route(provider: .purstream, path: "api/purstream/movie/\(id)/stream", resolve: false, parse: SourceParsers.purstream),
        Route(provider: .fstream, path: "api/fstream/movie/\(id)") { SourceParsers.fstream($0, episode: nil) },
        Route(provider: .wiflIX, path: "api/wiflix/movie/\(id)") { SourceParsers.vfVostfr(provider: .wiflIX, root: $0, episode: nil) },
        Route(provider: .j1f, path: "api/j1f/movie/\(id)") { SourceParsers.vfVostfr(provider: .j1f, root: $0, episode: nil) },
        Route(provider: .swiftflow, path: "api/swiftflow/movie/\(id)") { SourceParsers.vfVostfr(provider: .swiftflow, root: $0, episode: nil) },
        Route(provider: .viper, path: "api/cpasmal/movie/\(id)") { SourceParsers.viper($0, isTv: false) },
        Route(provider: .kisskh, path: "api/kisskh/movie/\(id)", resolve: false, parse: SourceParsers.kisskh),
      ]
      if let imdbId = req.imdbId, !imdbId.isEmpty {
        list.append(Route(provider: .omega, path: "api/imdb/movie/\(imdbId)", parse: SourceParsers.omega))
      }
      return list
    }

    let s = req.season ?? 1
    let e = req.episode ?? 1
    let se = ["season": "\(s)", "episode": "\(e)"]
    let ep = ["episode": "\(e)"]
    return [
      Route(provider: .links, path: "api/links/tv/\(id)", query: se, parse: SourceParsers.links),
      Route(provider: .coflix, path: "api/tmdb/tv/\(id)", query: se, parse: SourceParsers.coflix),
      Route(provider: .purstream, path: "api/purstream/tv/\(id)/stream", query: se, resolve: false, parse: SourceParsers.purstream),
      Route(provider: .fstream, path: "api/fstream/tv/\(id)/season/\(s)", query: ep) { SourceParsers.fstream($0, episode: e) },
      Route(provider: .wiflIX, path: "api/wiflix/tv/\(id)/\(s)", query: ep) { SourceParsers.vfVostfr(provider: .wiflIX, root: $0, episode: e) },
      Route(provider: .j1f, path: "api/j1f/tv/\(id)/season/\(s)", query: ep) { SourceParsers.vfVostfr(provider: .j1f, root: $0, episode: e) },
      Route(provider: .swiftflow, path: "api/swiftflow/tv/\(id)/season/\(s)", query: ep) { SourceParsers.vfVostfr(provider: .swiftflow, root: $0, episode: e) },
      Route(provider: .viper, path: "api/cpasmal/tv/\(id)/\(s)/\(e)", query: ep) { SourceParsers.viper($0, isTv: true) },
      Route(provider: .kisskh, path: "api/kisskh/tv/\(id)", query: se, resolve: false, parse: SourceParsers.kisskh),
      Route(provider: .vox, path: "api/drama/tv/\(id)", query: se, parse: SourceParsers.vox),
    ]
  }

  func load(req: PlayRequest, vipKey: String?) async -> [PlaybackSource] {
    let cleanVip = vipKey?.trimmingCharacters(in: .whitespacesAndNewlines)
    let hasVip = cleanVip.map { !$0.isEmpty } ?? false
    let routeList = routes(for: req)

    let all = await withTaskGroup(of: [PlaybackSource].self) { group in
      for route in routeList {
        group.addTask { [weak self] in
          guard let self else { return [] }
          return await self.fetch(route: route, vipKey: cleanVip)
        }
      }

      group.addTask { [weak self] in
        guard let self else { return [] }
        return await self.vodix.load(req: req)
      }

      if req.isAnimation {
        group.addTask { [weak self] in
          guard let self else { return [] }
          return await self.loadAnime(req: req, vipKey: cleanVip)
        }
      }

      var collected = [PlaybackSource]()
      for await chunk in group {
        collected.append(contentsOf: chunk)
      }
      return collected
    }

    return all.filter { source in
      hasVip || source.provider != .purstream
    }
  }

  private func fetch(route: Route, vipKey: String?) async -> [PlaybackSource] {
    for attempt in 0..<3 {
      guard let body = try? await api.getSource(
        path: route.path,
        query: route.query,
        vipKey: vipKey,
        resolve: route.resolve
      ) else {
        return []
      }
      if !body.pending {
        let json = try? JSONSerialization.jsonObject(with: body.data)
        if !SourceParsers.isPending(json) {
          return route.parse(json)
        }
      }
      if attempt < 2 {
        try? await Task.sleep(nanoseconds: 2_500_000_000)
      }
    }
    return []
  }

  private func loadAnime(req: PlayRequest, vipKey: String?) async -> [PlaybackSource] {
    let works = await api.animeByTmdb(type: req.type, id: req.tmdbId)
    guard !works.isEmpty else { return [] }

    for work in works {
      guard let slug = work.slug, !slug.isEmpty else { continue }
      let matchedSeason: AnimeSeason?
      if req.isTv {
        let targetSeason = req.season ?? 1
        matchedSeason = work.seasons.first {
          $0.path.lowercased().contains("saison\(targetSeason)") || $0.path.lowercased() == "saison\(targetSeason)"
        } ?? (targetSeason == 1 ? work.seasons.first : nil)
      } else {
        matchedSeason = work.seasons.first { $0.path.lowercased().contains("film") } ?? work.seasons.first
      }
      guard let season = matchedSeason else { continue }

      let epNum = req.isTv ? (req.episode ?? 1) : 1
      let matchedEpisode = season.episodes.first { $0.index == epNum }
        ?? (epNum > 0 && epNum <= season.episodes.count ? season.episodes[epNum - 1] : nil)
      guard let episode = matchedEpisode else { continue }

      let fresh = await api.animeEpisode(
        slug: slug,
        seasonPath: season.path,
        index: episode.index,
        vipKey: vipKey
      )
      let links = fresh?.links.contains(where: { !$0.players.isEmpty }) == true
        ? fresh!.links
        : episode.links
      let parsed = SourceParsers.animeSources(links: links, m3u8ByPlayer: fresh?.m3u8ByPlayer ?? [:])
      if !parsed.isEmpty {
        return parsed
      }
    }
    return []
  }
}
