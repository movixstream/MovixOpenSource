import Foundation
import SwiftUI

extension PlayRequest: Identifiable {
  var id: String { progressKey }
}

@MainActor
final class AppContainer: ObservableObject {
  let hostResolver: ApiHostResolver
  let library: LocalLibraryStore
  let tmdb: TmdbClient
  let movixApi: MovixApiClient
  let vodix: VodixSources
  let sources: SourceRepository
  let catalog: CatalogRepository
  let dns: DnsSettingsService

  @Published var activePlayRequest: PlayRequest?
  @Published var activeApiHost: String = ApiHostResolver.canonicalHost

  init() {
    let resolver = ApiHostResolver()
    let store = LocalLibraryStore()
    let tmdbClient = TmdbClient {
      LocalLibraryStore.currentEffectiveTmdbKey()
    }
    let movix = MovixApiClient(hostResolver: resolver)
    let vodixSources = VodixSources(api: movix)

    self.hostResolver = resolver
    self.library = store
    self.tmdb = tmdbClient
    self.movixApi = movix
    self.vodix = vodixSources
    self.sources = SourceRepository(api: movix, vodix: vodixSources)
    self.catalog = CatalogRepository(tmdb: tmdbClient, movixApi: movix)
    self.dns = DnsSettingsService()

    Task {
      _ = await resolver.currentBaseURL()
      self.activeApiHost = await resolver.activeHostSnapshot()
      await self.dns.refresh()
    }
  }

  func refreshApiHost() async {
    _ = await hostResolver.refresh(failedHost: nil)
    activeApiHost = await hostResolver.activeHostSnapshot()
  }

  func play(_ request: PlayRequest) {
    activePlayRequest = request
  }
}
