import Foundation

enum MovixApiError: LocalizedError {
  case httpStatus(Int, String)
  case invalidURL

  var errorDescription: String? {
    switch self {
    case let .httpStatus(code, path):
      return "Erreur API Movix (\(code)) sur \(path)"
    case .invalidURL:
      return "URL API Movix invalide"
    }
  }
}

struct SourceResponseBody: Sendable {
  let data: Data
  let pending: Bool
}

/// Client de la Main API Movix.
/// Règle stricte : **jamais d'en-tête `Origin` ni `Referer`** vers la Main API.
final class MovixApiClient: @unchecked Sendable {
  private let hostResolver: ApiHostResolver
  private let session: URLSession
  private let decoder = JSONDecoder()

  init(hostResolver: ApiHostResolver, session: URLSession = MovixApiClient.makeSession()) {
    self.hostResolver = hostResolver
    self.session = session
  }

  private static func makeSession() -> URLSession {
    let config = URLSessionConfiguration.default
    config.timeoutIntervalForRequest = 25
    config.timeoutIntervalForResource = 35
    config.httpAdditionalHeaders = ["Accept": "application/json"]
    return URLSession(configuration: config)
  }

  func checkVip(key: String) async throws -> VipCheck {
    let clean = key.trimmingCharacters(in: .whitespacesAndNewlines)
    let (data, _) = try await performRequest(
      path: "api/check-vip",
      query: [:],
      headers: ["x-access-key": clean]
    )
    return try decoder.decode(VipCheck.self, from: data)
  }

  func getSource(
    path: String,
    query: [String: String] = [:],
    vipKey: String?,
    resolve: Bool
  ) async throws -> SourceResponseBody? {
    var effectiveQuery = query
    let cleanVip = vipKey?.trimmingCharacters(in: .whitespacesAndNewlines)
    let hasVip = cleanVip.map { !$0.isEmpty } ?? false
    if resolve, hasVip {
      effectiveQuery["resolve"] = "1"
    }
    var headers = [String: String]()
    if let cleanVip, !cleanVip.isEmpty {
      headers["x-access-key"] = cleanVip
    }

    do {
      let (data, status) = try await performRequest(path: path, query: effectiveQuery, headers: headers)
      if status == 202 {
        return SourceResponseBody(data: Data(), pending: true)
      }
      return SourceResponseBody(data: data, pending: false)
    } catch let MovixApiError.httpStatus(code, _) where code == 404 || code == 502 || code == 204 {
      return nil
    }
  }

  func animeByTmdb(type: MediaType, id: Int) async -> [AnimeWork] {
    guard let (data, status) = try? await performRequest(path: "anime/tmdb/\(type.path)/\(id)", query: [:], headers: [:]),
          status == 200,
          let works = try? decoder.decode([AnimeWork].self, from: data) else {
      return []
    }
    return works
  }

  func animeEpisode(slug: String, seasonPath: String, index: Int, vipKey: String?) async -> AnimeEpisodeLinks? {
    var query = [
      "season": seasonPath,
      "episode": String(index),
    ]
    var headers = [String: String]()
    if let clean = vipKey?.trimmingCharacters(in: .whitespacesAndNewlines), !clean.isEmpty {
      query["resolve"] = "1"
      headers["x-access-key"] = clean
    }
    guard let (data, status) = try? await performRequest(path: "anime/episode/\(slug)", query: query, headers: headers),
          status == 200 else {
      return nil
    }
    return try? decoder.decode(AnimeEpisodeLinks.self, from: data)
  }

  func animeCatalogue(params: [String: String], page: Int) async throws -> AnimeCataloguePage {
    var query = params
    query["page"] = String(page)
    let (data, _) = try await performRequest(path: "anime/catalogue", query: query, headers: [:])
    return try decoder.decode(AnimeCataloguePage.self, from: data)
  }

  private func performRequest(
    path: String,
    query: [String: String],
    headers: [String: String]
  ) async throws -> (Data, Int) {
    let firstBase = await hostResolver.currentBaseURL()
    do {
      return try await execute(baseURL: firstBase, path: path, query: query, headers: headers)
    } catch let error as MovixApiError {
      throw error
    } catch {
      let refreshedBase = await hostResolver.refresh(failedHost: firstBase.host)
      if refreshedBase.host != firstBase.host {
        return try await execute(baseURL: refreshedBase, path: path, query: query, headers: headers)
      }
      throw error
    }
  }

  private func execute(
    baseURL: URL,
    path: String,
    query: [String: String],
    headers: [String: String]
  ) async throws -> (Data, Int) {
    let cleanPath = path.trimmingCharacters(in: CharacterSet(charactersIn: "/"))
    guard var components = URLComponents(url: baseURL.appendingPathComponent(cleanPath), resolvingAgainstBaseURL: false) else {
      throw MovixApiError.invalidURL
    }
    if !query.isEmpty {
      components.queryItems = query.sorted(by: { $0.key < $1.key }).map {
        URLQueryItem(name: $0.key, value: $0.value)
      }
    }
    guard let url = components.url else {
      throw MovixApiError.invalidURL
    }

    var request = URLRequest(url: url)
    request.httpMethod = "GET"
    for (k, v) in headers {
      request.setValue(v, forHTTPHeaderField: k)
    }

    let (data, response) = try await session.data(for: request)
    guard let http = response as? HTTPURLResponse else {
      throw URLError(.badServerResponse)
    }
    if http.statusCode == 202 {
      return (data, 202)
    }
    guard (200..<300).contains(http.statusCode) else {
      throw MovixApiError.httpStatus(http.statusCode, path)
    }
    return (data, http.statusCode)
  }
}
