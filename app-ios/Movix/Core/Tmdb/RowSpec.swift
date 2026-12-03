import Foundation

enum RowLayout: String, Sendable {
  case standard
  case rank
}

enum RowSource: String, Sendable {
  case tmdb
  case animeCatalogue
}

struct RowSpec: Identifiable, Hashable, Sendable {
  let id: String
  let title: String
  let path: String
  let fallbackType: MediaType
  let collection: Bool
  let layout: RowLayout
  let limit: Int?
  let dedupe: Bool
  let source: RowSource
  let paramsProvider: @Sendable () -> [String: String]

  init(
    id: String,
    title: String,
    path: String,
    fallbackType: MediaType,
    collection: Bool = false,
    layout: RowLayout = .standard,
    limit: Int? = nil,
    dedupe: Bool = true,
    source: RowSource = .tmdb,
    params: @escaping @Sendable () -> [String: String] = { [:] }
  ) {
    self.id = id
    self.title = title
    self.path = path
    self.fallbackType = fallbackType
    self.collection = collection
    self.layout = layout
    self.limit = limit
    self.dedupe = dedupe
    self.source = source
    self.paramsProvider = params
  }

  func params() -> [String: String] {
    paramsProvider()
  }

  static func == (lhs: RowSpec, rhs: RowSpec) -> Bool {
    lhs.id == rhs.id
  }

  func hash(into hasher: inout Hasher) {
    hasher.combine(id)
  }
}
