import Foundation
import Observation

/// Commentaires d'un titre : lecture, page par page.
@Observable
final class CommentsModel {
    enum State { case loading, ready, failed }

    let item: MediaItem
    private(set) var state = State.loading
    private(set) var comments: [TitleComment] = []
    private(set) var total = 0
    private(set) var hasMore = false
    private(set) var loadingMore = false
    /// Réponses lues, par commentaire.
    private(set) var replies: [Int: [TitleComment]] = [:]
    private(set) var repliesMore: Set<Int> = []
    private(set) var loadingReplies: Set<Int> = []

    @ObservationIgnored private let accounts: AccountManager
    @ObservationIgnored private var page = 1
    @ObservationIgnored private var replyPages: [Int: Int] = [:]

    init(item: MediaItem, accounts: AccountManager) {
        self.item = item
        self.accounts = accounts
    }

    private var token: String? { accounts.account?.token }
    private var profileId: String? { accounts.account?.profileId }

    func load() async {
        state = .loading
        do {
            let first = try await accounts.api.comments(token: token, profileId: profileId, type: item.type, id: item.id, page: 1)
            comments = first.items
            total = first.total
            hasMore = first.hasMore
            page = 1
            replies = [:]
            repliesMore = []
            replyPages = [:]
            state = .ready
        } catch {
            if !Task.isCancelled { state = .failed }
        }
    }

    func more() async {
        guard hasMore, !loadingMore else { return }
        loadingMore = true
        defer { loadingMore = false }
        do {
            let next = try await accounts.api.comments(token: token, profileId: profileId, type: item.type, id: item.id, page: page + 1)
            page += 1
            comments = Self.adding(next.items, to: comments)
            hasMore = next.hasMore
        } catch {} // Redemandé en revenant au bout de la liste.
    }

    func moreReplies(_ id: Int) async {
        guard !loadingReplies.contains(id) else { return }
        loadingReplies.insert(id)
        defer { loadingReplies.remove(id) }
        let page = (replyPages[id] ?? 0) + 1
        do {
            let next = try await accounts.api.replies(token: token, profileId: profileId, comment: id, page: page)
            replyPages[id] = page
            replies[id] = Self.adding(next.items, to: replies[id] ?? [])
            if next.hasMore { repliesMore.insert(id) } else { repliesMore.remove(id) }
        } catch {} // Redemandé en revenant au bout de la liste.
    }

    /// Un message publié entre deux pages décale la suivante : jamais deux fois le même.
    static func adding(_ next: [TitleComment], to known: [TitleComment]) -> [TitleComment] {
        let ids = Set(known.map(\.id))
        return known + next.filter { !ids.contains($0.id) }
    }
}
