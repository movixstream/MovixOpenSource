import Foundation

struct CatalogRow: Identifiable, Sendable {
  let spec: RowSpec
  let items: [MediaItem]

  var id: String { spec.id }
}

final class CatalogRepository: @unchecked Sendable {
  private let tmdb: TmdbClient
  private let movixApi: MovixApiClient

  init(tmdb: TmdbClient, movixApi: MovixApiClient) {
    self.tmdb = tmdb
    self.movixApi = movixApi
  }

  func fetchRows(_ specs: [RowSpec]) async throws -> [CatalogRow] {
    var firstCriticalError: Error?

    let rawResults: [(RowSpec, Result<[MediaItem], Error>)] = await withTaskGroup(
      of: (Int, RowSpec, Result<[MediaItem], Error>).self
    ) { group in
      for (idx, spec) in specs.enumerated() {
        group.addTask { [weak self] in
          guard let self else { return (idx, spec, .success([])) }
          do {
            let items = try await self.loadPage(spec: spec, page: 1).items
            return (idx, spec, .success(items))
          } catch {
            return (idx, spec, .failure(error))
          }
        }
      }

      var temp = [(Int, RowSpec, Result<[MediaItem], Error>)]()
      for await entry in group {
        temp.append(entry)
      }
      temp.sort { $0.0 < $1.0 }
      return temp.map { ($0.1, $0.2) }
    }

    var seenAcrossRows = Set<String>()
    var rows = [CatalogRow]()

    for (spec, result) in rawResults {
      switch result {
      case let .failure(error):
        if case TmdbClientError.missingApiKey = error {
          throw error
        }
        if firstCriticalError == nil {
          firstCriticalError = error
        }
      case let .success(items):
        var filtered = items
        if spec.dedupe {
          let unique = items.filter { !seenAcrossRows.contains($0.key) }
          if unique.count >= 6 || items.count < 6 {
            filtered = unique
          }
        }
        if let limit = spec.limit {
          filtered = Array(filtered.prefix(limit))
        }
        for item in filtered where spec.dedupe {
          seenAcrossRows.insert(item.key)
        }
        if !filtered.isEmpty {
          rows.append(CatalogRow(spec: spec, items: filtered))
        }
      }
    }

    if rows.isEmpty, let firstCriticalError {
      throw firstCriticalError
    }
    return rows
  }

  func loadPage(spec: RowSpec, page: Int) async throws -> (items: [MediaItem], totalPages: Int) {
    switch spec.source {
    case .tmdb:
      let response = try await tmdb.list(path: spec.path, params: spec.params(), page: page)
      let items = response.results.compactMap { $0.toMediaItem(fallback: spec.fallbackType) }
      return (items, response.totalPages)
    case .animeCatalogue:
      let response = try await movixApi.animeCatalogue(params: spec.params(), page: page)
      let items = response.items.compactMap { $0.toMediaItem() }
      return (items, response.totalPages)
    }
  }
}
