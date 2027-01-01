import Foundation

/// WatchParty du site (`API/watchpartyAPI/watchparty.js`) : un salon, son titre
/// et la lecture que chacun suit. L'appli lit sa propre source du même titre ;
/// seule la position est commune.
nonisolated enum PartyMode: String, CaseIterable, Sendable {
    /// Fluide : la lecture n'attend personne, chacun rattrape le salon en douceur.
    case fluid = "pro"
    /// Synchro : le salon attend qui prend du retard.
    case synchro = "lossless"
    /// Classique : le lecteur de l'hôte donne la référence.
    case classic
}

nonisolated struct PartyMedia: Decodable, Equatable, Sendable {
    var title: String
    var mediaType: String?
    var mediaId: String?
    var seasonNumber: Int?
    var episodeNumber: Int?
    var isAnime: Bool?

    /// Ce que l'appli doit lire ; `nil` quand le salon ne dit pas de quel titre il s'agit.
    var request: PlayRequest? {
        guard let id = mediaId.flatMap(Int.init) else { return nil }
        guard mediaType == "tv" else { return PlayRequest(type: .movie, tmdbId: id) }
        return PlayRequest(type: .tv, tmdbId: id, season: seasonNumber ?? 1, episode: episodeNumber ?? 1, anime: isAnime == true)
    }
}

nonisolated struct PartyMember: Decodable, Equatable, Identifiable, Sendable {
    let id: String
    let nickname: String
}

nonisolated struct PartyRoom: Decodable, Sendable {
    let id: String
    let code: String
    var hostId: String?
    var isPublic: Bool?
    var syncMode: String?
    var chatEnabled: Bool?
    var controlMode: String?
    var coHosts: [String]?
    var maxParticipants: Int?
    var media: PartyMedia
    var participants: [PartyMember]?

    var mode: PartyMode { syncMode.flatMap(PartyMode.init) ?? .classic }
}

/// Lecture du salon à l'heure du serveur (`updatedAt`, en millisecondes) ; dans
/// le futur, c'est un ordre que tous appliquent à cette heure-là.
nonisolated struct PartyPlayback: Decodable, Equatable, Sendable {
    var isPlaying: Bool
    var position: Double
    var updatedAt: Double
    var playbackRate: Double?

    var rate: Double { playbackRate ?? 1 }

    func position(at now: Double) -> Double {
        isPlaying ? position + max(0, now - updatedAt) / 1000 * rate : position
    }
}

nonisolated struct PartyMessage: Decodable, Equatable, Identifiable, Sendable {
    let id: String
    let senderId: String
    let senderNickname: String
    let text: String
    /// Message du système en anglais ; absent d'un ancien serveur.
    let textEn: String?
    let type: String
    let timestamp: Double

    var isSystem: Bool { type != "chat" }

    /// Le site met les messages en forme (« **gras** ») : ici, les mots sans les signes.
    static func plain(_ text: String) -> String {
        let options = AttributedString.MarkdownParsingOptions(interpretedSyntax: .inlineOnlyPreservingWhitespace)
        // Titres et citations : le signe est en début de ligne.
        let text = text.replacing(#/^[ \t]*(?:\#{1,6}|>)[ \t]+/#.anchorsMatchLineEndings(), with: "")
        return (try? AttributedString(markdown: text, options: options)).map { String($0.characters) } ?? text
    }
}

nonisolated struct PartyControl: Decodable, Sendable {
    struct Request: Decodable, Identifiable, Sendable {
        let participantId: String
        let nickname: String
        var id: String { participantId }
    }

    var controlMode: String?
    var coHosts: [String]?
    var pendingRequests: [Request]?
}

/// Salon public de la liste.
nonisolated struct PublicParty: Decodable, Identifiable, Equatable, Sendable {
    let id: String
    let code: String
    let title: String
    var poster: String?
    var participantCount: Int
    var maxParticipants: Int
    var seasonNumber: Int?
    var episodeNumber: Int?

    var isFull: Bool { participantCount >= maxParticipants }
}

/// Salon dont on a tapé le code, avant d'y entrer.
nonisolated struct PartyInfo: Decodable, Equatable, Sendable {
    let title: String
    let participantCount: Int
    let maxParticipants: Int
}

/// Droit d'entrer dans un salon, donné une fois par le serveur.
nonisolated struct PartyTicket: Decodable, Equatable, Sendable {
    let roomId: String
    let roomCode: String
    let token: String
    let nickname: String

    static let codeLength = 6

    /// Code dans une saisie : le code seul, ou l'adresse d'invitation du site.
    static func code(in text: String) -> String? {
        // « ?… » et « #… » ne font pas partie du code.
        let address = text.trimmingCharacters(in: .whitespacesAndNewlines).prefix { $0 != "?" && $0 != "#" }
        let last = address.split(separator: "/").last ?? ""
        let code = last.uppercased().filter { $0.isASCII && ($0.isLetter || $0.isNumber) }
        return code.count == codeLength ? code : nil
    }
}

/// Dernière place occupée : après un plantage ou « Quitter », le salon la rend et la lecture reprend où elle était.
nonisolated struct PartySeat: Codable, Equatable, Sendable {
    private static let key = "movix_party_seat"

    let roomId: String
    let token: String
    /// Titre lu, sous la forme de `WatchParty.page`.
    let title: String
    let position: Double

    static var last: PartySeat? {
        get { UserDefaults.standard.data(forKey: key).flatMap { try? JSONDecoder().decode(PartySeat.self, from: $0) } }
        set { UserDefaults.standard.set(newValue.flatMap { try? JSONEncoder().encode($0) }, forKey: key) }
    }
}

/// Le service a son propre sous-domaine, à côté de celui de la Main API.
extension AccountApi {
    nonisolated static let partyService = "watchparty"

    func publicParties() async throws -> [PublicParty] {
        struct Answer: Decodable { let rooms: [Lenient<PublicParty>] }
        return try decode(Answer.self, await send("GET", "api/watchparty/public", body: nil, token: nil, service: Self.partyService)).rooms.compactMap(\.value)
    }

    /// Titre et places d'un salon, d'après son code seul.
    func partyInfo(code: String) async throws -> PartyInfo {
        struct Answer: Decodable { let room: PartyInfo }
        return try decode(Answer.self, await send("GET", "api/watchparty/info/\(Self.segment(code))", body: nil, token: nil, service: Self.partyService)).room
    }

    /// `seat` : jeton de la dernière place, que le serveur rend si elle est à ce salon.
    func joinParty(code: String, nickname: String, seat: String? = nil) async throws -> PartyTicket {
        var body = ["roomCode": code, "nickname": nickname]
        body["token"] = seat
        return try decode(PartyTicket.self, await send("POST", "api/watchparty/join", body: body, token: nil, service: Self.partyService))
    }

    func createParty(nickname: String, media: [String: Any], mode: PartyMode, isPublic: Bool) async throws -> PartyTicket {
        let body: [String: Any] = ["nickname": nickname, "media": media, "syncMode": mode.rawValue, "isPublic": isPublic, "maxParticipants": 10]
        return try decode(PartyTicket.self, await send("POST", "api/watchparty/create", body: body, token: nil, service: Self.partyService))
    }

    /// Titre du salon, avant d'ouvrir le lecteur.
    func partyRoom(_ ticket: PartyTicket) async throws -> PartyRoom {
        struct Answer: Decodable { let room: PartyRoom }
        let path = "api/watchparty/room/\(Self.segment(ticket.roomId))?token=\(Self.segment(ticket.token))"
        return try decode(Answer.self, await send("GET", path, body: nil, token: nil, service: Self.partyService)).room
    }

    func partySocketURL(_ ticket: PartyTicket) async -> URL? {
        var parts = URLComponents()
        parts.scheme = "wss"
        parts.host = Self.sibling(of: await hosts.current(), service: Self.partyService)
        parts.path = "/socket.io/"
        parts.queryItems = [("EIO", "4"), ("transport", "websocket"), ("roomId", ticket.roomId), ("nickname", ticket.nickname), ("token", ticket.token)]
            .map { URLQueryItem(name: $0.0, value: $0.1) }
        // « + » et « & » d'un nom changeraient la requête.
        parts.percentEncodedQuery = parts.percentEncodedQuery?.replacingOccurrences(of: "+", with: "%2B")
        return parts.url
    }
}

/// Ce que le salon annonce du titre : sa fiche, et des flux que le site sait lire.
nonisolated enum PartyShare {
    static func media(_ target: PlayTarget, sources: [PlaybackSource], current: PlaybackSource?, position: Double, page: String) -> [String: Any] {
        // Une adresse à usage unique, liée à l'appareil ou à des en-têtes ne se lit pas chez les autres.
        let open = ([current].compactMap(\.self) + sources).filter {
            $0.streamUrl != nil && $0.headers.isEmpty && !$0.onDemand && !$0.extracted && $0.provider != .vodix
        }
        var seen = Set<String>()
        let streams = open.filter { seen.insert($0.streamUrl ?? "").inserted }.prefix(12).map {
            ["url": $0.streamUrl ?? "", "label": $0.label, "type": $0.kind == .hls ? "hls" : "file"]
        }
        let r = target.request
        var media: [String: Any] = [
            "src": streams.first?["url"] ?? page, "title": target.title, "position": position,
            "mediaType": r.type.rawValue, "mediaId": String(r.tmdbId), "isAnime": r.isAnimeMode, "nexusSources": Array(streams),
        ]
        if r.isTv {
            media["seasonNumber"] = r.season ?? 1
            media["episodeNumber"] = r.episode ?? 1
        }
        if let image = TmdbImage.backdrop(target.backdropPath) { media["poster"] = image.absoluteString }
        return media
    }
}
