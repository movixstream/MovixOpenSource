import Foundation

enum TmdbClientError: LocalizedError {
  case missingApiKey
  case invalidURL
  case httpStatus(Int, String)

  var errorDescription: String? {
    switch self {
    case .missingApiKey:
      return "Clé TMDB absente. Ajoute-la dans Réglages."
    case .invalidURL:
      return "Requête TMDB invalide."
    case let .httpStatus(code, path):
      return "Erreur TMDB (\(code)) sur \(path)"
    }
  }
}

/// Client TMDB v3 en direct (port de `app-tv/.../TmdbApi.kt`).
final class TmdbClient: @unchecked Sendable {
  private let session: URLSession
  private let keyProvider: @Sendable () -> String?
  private let language: String
  private let baseURL = URL(string: "https://api.themoviedb.org/3")!
  private let decoder = JSONDecoder()

  init(
    session: URLSession = .shared,
    language: String = "fr-FR",
    keyProvider: @escaping @Sendable () -> String?
  ) {
    self.session = session
    self.language = language
    self.keyProvider = keyProvider
  }

  var hasKey: Bool {
    guard let key = keyProvider()?.trimmingCharacters(in: .whitespacesAndNewlines) else {
      return false
    }
    return !key.isEmpty
  }

  func list(path: String, params: [String: String] = [:], page: Int = 1) async throws -> TmdbPage {
    var merged = ["include_adult": "false"]
    for (k, v) in params { merged[k] = v }
    merged["page"] = String(page)
    return try await get(path: path, params: merged)
  }

  func details(type: MediaType, id: Int) async throws -> TmdbDetails {
    try await get(
      path: "/\(type.path)/\(id)",
      params: [
        "append_to_response": "videos,external_ids,credits,recommendations,similar",
        "include_video_language": "fr,en,null",
      ]
    )
  }

  func season(tvId: Int, season: Int) async throws -> TmdbSeason {
    try await get(path: "/tv/\(tvId)/season/\(season)", params: [:])
  }

  func search(query: String, page: Int = 1) async throws -> [MediaItem] {
    let trimmed = query.trimmingCharacters(in: .whitespacesAndNewlines)
    guard !trimmed.isEmpty else { return [] }
    let result: TmdbPage = try await get(
      path: "/search/multi",
      params: ["query": trimmed, "include_adult": "false", "page": String(page)]
    )
    return result.results.compactMap { $0.toMediaItem(fallback: .movie) }
  }

  func person(id: Int) async throws -> TmdbPerson {
    try await get(
      path: "/person/\(id)",
      params: ["append_to_response": "combined_credits"]
    )
  }

  func validateKey(_ key: String) async -> Bool {
    let clean = key.trimmingCharacters(in: .whitespacesAndNewlines)
    guard !clean.isEmpty,
          var components = URLComponents(url: baseURL.appendingPathComponent("configuration"), resolvingAgainstBaseURL: false) else {
      return false
    }
    components.queryItems = [URLQueryItem(name: "api_key", value: clean)]
    guard let url = components.url else { return false }
    do {
      let (_, response) = try await session.data(from: url)
      return (response as? HTTPURLResponse)?.statusCode == 200
    } catch {
      return false
    }
  }

  private func get<T: Decodable>(path: String, params: [String: String]) async throws -> T {
    guard let key = keyProvider()?.trimmingCharacters(in: .whitespacesAndNewlines), !key.isEmpty else {
      throw TmdbClientError.missingApiKey
    }
    let trimmedPath = path.trimmingCharacters(in: CharacterSet(charactersIn: "/"))
    guard var components = URLComponents(url: baseURL.appendingPathComponent(trimmedPath), resolvingAgainstBaseURL: false) else {
      throw TmdbClientError.invalidURL
    }
    var queryItems = [
      URLQueryItem(name: "api_key", value: key),
      URLQueryItem(name: "language", value: language),
    ]
    for (k, v) in params.sorted(by: { $0.key < $1.key }) {
      queryItems.append(URLQueryItem(name: k, value: v))
    }
    components.queryItems = queryItems
    guard let url = components.url else { throw TmdbClientError.invalidURL }

    let (data, response) = try await session.data(from: url)
    if let http = response as? HTTPURLResponse, !(200..<300).contains(http.statusCode) {
      throw TmdbClientError.httpStatus(http.statusCode, path)
    }
    return try decoder.decode(T.self, from: data)
  }
}
