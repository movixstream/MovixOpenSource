import Foundation
import Observation

/// Demandes affichées : toutes, page par page, ou celles du profil.
@Observable
final class RequestFeed {
    enum Scope: Hashable { case all, made, voted }

    struct Query: Hashable {
        var scope: Scope
        var filter: RequestFilter
        var profile: String?
        var attempt: Int
    }

    private(set) var items: [TitleRequest]?
    private(set) var hasMore = false
    private(set) var failed = false

    @ObservationIgnored private var query: Query?
    @ObservationIgnored private var page = 1
    @ObservationIgnored private var loadingMore = false

    func load(_ query: Query, from accounts: AccountManager) async {
        // Pendant la frappe, une seule recherche.
        if !query.filter.search.isEmpty { try? await Task.sleep(for: .milliseconds(400)) }
        guard !Task.isCancelled else { return }
        self.query = query
        failed = false
        hasMore = false
        do {
            let found: [TitleRequest]
            var more = false
            if query.scope != .all, let account = accounts.account {
                found = try await accounts.api.ownRequests(query.scope == .made ? .made : .voted, token: account.token, profileId: account.profileId)
            } else {
                let first = try await accounts.api.requests(query.filter, profileId: query.profile, page: 1)
                (found, more) = (first.items, first.hasMore)
            }
            guard !Task.isCancelled else { return }
            (items, page, hasMore) = (found, 1, more)
        } catch {
            guard !Task.isCancelled else { return }
            if let token = accounts.account?.token { accounts.leaveIfRevoked(error, token: token) }
            (items, failed) = (nil, true)
        }
    }

    func more(from accounts: AccountManager) async {
        guard hasMore, !loadingMore, let query else { return }
        loadingMore = true
        defer { loadingMore = false }
        let next = try? await accounts.api.requests(query.filter, profileId: query.profile, page: page + 1)
        guard query == self.query else { return }
        // Panne : le prochain déplacement réessaie.
        guard let next else { return }
        // Un vote entre deux pages décale la suivante.
        let known = Set((items ?? []).map(\.id))
        items = (items ?? []) + next.items.filter { !known.contains($0.id) }
        page += 1
        hasMore = next.hasMore
    }
}
