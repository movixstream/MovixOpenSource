import Foundation
import Observation

/// « J'aime » et « Je n'aime pas » d'un titre, mêmes règles que `LikeDislikeButton` du site.
@Observable
final class TitleVotes {
    enum Problem { case signedOut, refused }

    /// `nil` tant que le serveur n'a pas donné les nombres : jamais un faux « 0 ».
    private(set) var votes: MovixVotes?
    /// Dit quelques secondes en haut de la fiche.
    private(set) var problem: Problem?
    @ObservationIgnored private var sending = false
    @ObservationIgnored private var hiding: Task<Void, Never>?

    func load(_ item: MediaItem, accounts: AccountManager) async {
        let account = accounts.account
        let found = try? await accounts.api.votes(token: account?.token, profileId: account?.profileId, type: item.type, id: item.id)
        // Un vote parti entre-temps est plus récent que cette réponse.
        guard !Task.isCancelled, !sending, let found else { return }
        votes = found
    }

    func vote(_ vote: MovixVotes.Vote, on item: MediaItem, accounts: AccountManager) async {
        guard !sending else { return }
        guard let account = accounts.account else { return tell(.signedOut) }
        // Sans connaître son vote, le serveur retirerait un vote identique déjà posé.
        if votes == nil { await load(item, accounts: accounts) }
        guard !sending else { return }
        guard let before = votes else { return tell(.refused) }
        sending = true
        defer { sending = false }
        let after = before.voting(vote)
        votes = after
        do {
            votes = try await accounts.api.vote(after.mine, token: account.token, profileId: account.profileId, type: item.type, id: item.id)
        } catch {
            votes = before
            accounts.leaveIfRevoked(error, token: account.token)
            tell(.refused)
        }
    }

    private func tell(_ problem: Problem) {
        self.problem = problem
        hiding?.cancel()
        hiding = Task { [weak self] in
            try? await Task.sleep(for: .seconds(4))
            if !Task.isCancelled { self?.problem = nil }
        }
    }
}
