import SwiftUI

/// Avis des spectateurs, à côté des infos de la fiche. Voter demande la vérification anti-robot du site, sans équivalent sur tvOS.
struct VotesLine: View {
    let item: MediaItem
    @Environment(AppModel.self) private var model
    @State private var votes: Votes?

    var body: some View {
        // Une pile, pas un `Group` : vide, il ne lancerait pas la lecture.
        HStack(spacing: 24) {
            if let votes, votes.likes + votes.dislikes > 0 {
                count(votes.likes, votes.mine == .like ? "hand.thumbsup.fill" : "hand.thumbsup").accessibilityLabel(Text("J'aime"))
                count(votes.dislikes, votes.mine == .dislike ? "hand.thumbsdown.fill" : "hand.thumbsdown").accessibilityLabel(Text("Je n'aime pas"))
            }
        }
        .font(Theme.body(27, weight: .medium))
        .foregroundStyle(Theme.textMuted)
        .task(id: model.accounts.account?.userId) {
            guard model.accounts.ageLimit == 0 else { return }
            votes = try? await model.accounts.api.votes(token: model.accounts.account?.token, type: item.type, id: item.id)
        }
    }

    private func count(_ value: Int, _ icon: String) -> some View {
        HStack(spacing: 8) {
            Image(systemName: icon)
            Text(value, format: .number.notation(.compactName))
        }
        .accessibilityElement(children: .ignore)
        .accessibilityValue(Text(value, format: .number))
    }
}

/// Rangée « Commentaires » de la fiche, en lecture seule ; OK ouvre le message entier et ses réponses.
struct CommentsRow: View {
    @State private var comments: CommentsModel
    @State private var opened: TitleComment?
    @Environment(AppModel.self) private var model

    init(item: MediaItem, accounts: AccountManager) {
        _comments = State(initialValue: CommentsModel(item: item, accounts: accounts))
    }

    var body: some View {
        // Sans commentaire, pas de rangée vide. Une pile : le chargement part quand même.
        VStack(alignment: .leading, spacing: 24) {
            if model.accounts.ageLimit == 0, !comments.comments.isEmpty {
                RowTitle(text: Text("Commentaires · \(comments.total)"))
                    .padding(.leading, -Theme.Layout.contentLeading)
                ScrollView(.horizontal) {
                    LazyHStack(alignment: .top, spacing: Theme.Layout.rowSpacing) {
                        ForEach(comments.comments) { comment in
                            Button { opened = comment } label: { CommentCard(comment: comment) }
                                .buttonStyle(CardButtonStyle())
                                .onAppear { if comment.id == comments.comments.last?.id { Task { await comments.more() } } }
                        }
                    }
                    .padding(.vertical, 20)
                }
                .scrollClipDisabled()
            }
        }
        .focusSection()
        .task(id: "\(model.accounts.account?.profileId ?? "")|\(model.accounts.ageLimit ?? -1)") {
            if model.accounts.ageLimit == 0 { await comments.load() }
        }
        .fullScreenCover(item: $opened) { comment in
            CommentReader(comment: comment, comments: comments)
                .environment(model)
                .environment(\.locale, model.language.locale)
        }
    }
}

private struct CommentCard: View {
    let comment: TitleComment
    @Environment(\.cardState) private var state

    var body: some View {
        VStack(alignment: .leading, spacing: 18) {
            CommentAuthor(comment: comment)
            if comment.spoiler {
                Label("Spoiler", systemImage: "eye.slash").font(Theme.body(25, weight: .medium)).foregroundStyle(Theme.textMuted)
            } else {
                Text(verbatim: comment.content).font(Theme.body(25)).foregroundStyle(Theme.text.opacity(0.9)).lineLimit(4)
            }
            Spacer(minLength: 0)
            CommentCounts(comment: comment)
        }
        .multilineTextAlignment(.leading)
        .padding(28)
        .frame(width: 560, height: 300, alignment: .topLeading)
        .background(RoundedRectangle(cornerRadius: Theme.Layout.cornerRadius).fill(Theme.surface))
        .cardFocusEffect(state, scale: 1.04)
        .accessibilityElement(children: .combine)
    }
}

private struct CommentAuthor: View {
    let comment: TitleComment
    @Environment(AppModel.self) private var model

    private var name: String {
        comment.username.isEmpty ? String(localized: "Anonyme", bundle: L10n.bundle) : comment.username
    }

    var body: some View {
        HStack(spacing: 16) {
            ProfileAvatar(profile: LinkedProfile(id: comment.profileId ?? "", name: name, avatar: comment.avatar), siteHost: model.accounts.siteHost, size: 52)
                .accessibilityHidden(true)
            Text(verbatim: name).font(Theme.body(25, weight: .semibold)).foregroundStyle(Theme.text).lineLimit(1)
            if comment.admin { Badge(text: "Admin", size: 18) } else if comment.vip { Badge(text: "VIP", size: 18) }
            Text(comment.createdAt, format: .relative(presentation: .named)).font(Theme.body(22)).foregroundStyle(Theme.textMuted).lineLimit(1)
        }
    }
}

private struct CommentCounts: View {
    let comment: TitleComment

    var body: some View {
        HStack(spacing: 24) {
            if comment.reactions > 0 { count(comment.reactions, "heart") }
            if comment.replies > 0 { count(comment.replies, "bubble.left") }
        }
        .font(Theme.body(22, weight: .medium))
        .foregroundStyle(Theme.textMuted)
    }

    private func count(_ value: Int, _ icon: String) -> some View {
        HStack(spacing: 8) { Image(systemName: icon); Text(value, format: .number) }
    }
}

/// Un message en entier, puis ses réponses. Chacun prend le focus : l'écran défile avec lui.
private struct CommentReader: View {
    let comment: TitleComment
    let comments: CommentsModel

    var body: some View {
        ZStack {
            Theme.background.ignoresSafeArea()
            ScrollView(.vertical) {
                LazyVStack(alignment: .leading, spacing: 28) {
                    CommentMessage(comment: comment)
                    let replies = comments.replies[comment.id] ?? []
                    ForEach(replies) { reply in
                        CommentMessage(comment: reply)
                            .padding(.leading, 80)
                            .onAppear {
                                if reply.id == replies.last?.id, comments.repliesMore.contains(comment.id) { Task { await comments.moreReplies(comment.id) } }
                            }
                    }
                    if comments.loadingReplies.contains(comment.id) { ProgressView().frame(maxWidth: .infinity) }
                }
                .frame(width: 1200)
                .frame(maxWidth: .infinity)
                .padding(.vertical, 90)
            }
            .scrollClipDisabled()
        }
        .task { if comment.replies > 0, comments.replies[comment.id] == nil { await comments.moreReplies(comment.id) } }
    }
}

private struct CommentMessage: View {
    let comment: TitleComment
    @State private var revealed = false

    var body: some View {
        Button { revealed = true } label: { CommentText(comment: comment, hidden: comment.spoiler && !revealed) }
            .buttonStyle(CardButtonStyle())
    }
}

private struct CommentText: View {
    let comment: TitleComment
    let hidden: Bool
    @Environment(\.cardState) private var state

    var body: some View {
        VStack(alignment: .leading, spacing: 18) {
            CommentAuthor(comment: comment)
            if hidden {
                Label("Spoiler : appuie pour lire", systemImage: "eye.slash").font(Theme.body(28, weight: .medium)).foregroundStyle(Theme.textMuted)
            } else {
                (Text(verbatim: comment.replyTo.map { "@\($0) " } ?? "").foregroundStyle(Theme.accent) + Text(verbatim: comment.content))
                    .font(Theme.body(28))
                    .foregroundStyle(Theme.text)
                    .fixedSize(horizontal: false, vertical: true)
            }
            CommentCounts(comment: comment)
        }
        .multilineTextAlignment(.leading)
        .padding(32)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(RoundedRectangle(cornerRadius: Theme.Layout.cornerRadius).fill(Theme.surface.opacity(state.focused ? 1 : 0.55)))
        .overlay(RoundedRectangle(cornerRadius: Theme.Layout.cornerRadius).stroke(Theme.text.opacity(state.focused ? 0.8 : 0), lineWidth: 3))
        .accessibilityElement(children: .combine)
    }
}
