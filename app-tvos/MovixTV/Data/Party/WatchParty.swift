import AVFoundation
import Observation
import os

/// Un salon rejoint, et le lecteur qui le suit.
///
/// Les gestes ne passent pas par les boutons de l'appli : le lecteur se commande
/// aussi au clavier, au casque ou depuis le système. Quatre fois par seconde,
/// son état est comparé à ce que le salon lui a demandé (`PartySync.gesture`).
@Observable
final class WatchParty {
    enum Status: Equatable { case connecting, connected, reconnecting, ended(Ending) }
    enum Ending { case removed, closed, refused }
    struct Reaction: Equatable, Identifiable { let id: String, emoji: String, nickname: String }

    static let emojis = ["😂", "😍", "😮", "😢", "👏", "🔥"]
    static let longestMessage = 500

    let ticket: PartyTicket
    private(set) var status: Status = .connecting
    private(set) var room: PartyRoom
    private(set) var members: [PartyMember] = []
    private(set) var messages: [PartyMessage] = []
    private(set) var unread = 0
    /// Demandes de prendre les commandes, pour l'hôte.
    private(set) var requests: [PartyControl.Request] = []
    /// Synchro : qui le salon attend.
    private(set) var waitingFor: [String] = []
    private(set) var reaction: Reaction?
    private(set) var asked = false
    /// Le panneau est ouvert : les messages sont lus.
    var reading = false { didSet { if reading { unread = 0 } } }

    @ObservationIgnored private let api: AccountApi
    @ObservationIgnored private let session: URLSession
    @ObservationIgnored private let log = Logger(subsystem: "com.movix.tvos", category: "party")
    @ObservationIgnored private weak var controller: PlayerController?
    @ObservationIgnored private var socket: PartySocket?
    @ObservationIgnored private var loops: [Task<Void, Never>] = []
    @ObservationIgnored private var connection: Task<Void, Never>?
    @ObservationIgnored private var plan: Task<Void, Never>?
    @ObservationIgnored private var retries = 0
    private var me: String?

    // Lecture du salon.
    @ObservationIgnored private var clock = PartyClock()
    @ObservationIgnored private var probes: [String: Double] = [:]
    @ObservationIgnored private var playback: PartyPlayback?
    /// Ordre daté dans le futur.
    @ObservationIgnored private var planned: PartyPlayback?
    /// Geste envoyé, réponse attendue jusque-là : les états reçus entre-temps sont plus vieux que lui.
    @ObservationIgnored private var unanswered: Double?
    /// Salon créé depuis le lecteur : c'est lui qui donne la première lecture.
    @ObservationIgnored private var leads: Bool
    /// Pause personnelle de qui n'a pas les commandes.
    @ObservationIgnored private var apart = false

    // Lecteur.
    @ObservationIgnored private weak var item: AVPlayerItem?
    @ObservationIgnored private var seen: PartySync.Seen?
    @ObservationIgnored private var jumping = false
    @ObservationIgnored private var jumpedAt = 0.0
    /// Temps que met la vidéo à repartir après un saut, ajouté aux suivants.
    @ObservationIgnored private var lead = 0.0
    @ObservationIgnored private var measuring = false
    @ObservationIgnored private var correcting = false
    @ObservationIgnored private var delaying = false
    @ObservationIgnored private var needed = 3.0
    @ObservationIgnored private var lastBeat = 0.0
    @ObservationIgnored private var ended = false
    @ObservationIgnored private var shared: PlayRequest?

    init(ticket: PartyTicket, room: PartyRoom, leads: Bool, api: AccountApi, session: URLSession) {
        self.ticket = ticket
        self.room = room
        self.leads = leads
        self.api = api
        self.session = session
    }

    var mode: PartyMode { room.mode }
    var isHost: Bool { me != nil && room.hostId == me }
    var canControl: Bool { isHost || room.controlMode == "democratic" || (me.map { room.coHosts?.contains($0) == true } ?? false) }
    var canChat: Bool { room.chatEnabled != false || isHost }
    func isMine(_ message: PartyMessage) -> Bool { message.senderId == me }
    func isMe(_ member: PartyMember) -> Bool { member.id == me }

    // MARK: Connexion

    func start() {
        guard loops.isEmpty else { return }
        connect()
        loops.append(Task { [weak self] in
            while !Task.isCancelled {
                try? await Task.sleep(for: .milliseconds(250))
                guard let self else { return }
                self.tick()
            }
        })
        loops.append(Task { [weak self] in
            while !Task.isCancelled {
                try? await Task.sleep(for: .seconds(self?.clock.calibrated == true ? 30 : 1))
                guard let self else { return }
                self.probe()
            }
        })
    }

    /// `controller` : le lecteur du titre du salon.
    func attach(_ controller: PlayerController) {
        self.controller = controller
        shared = room.media.request
        controller.guided = !leads
        controller.inParty = true
    }

    func leave() {
        loops.forEach { $0.cancel() }
        loops = []
        connection?.cancel()
        plan?.cancel()
        socket?.close()
        socket = nil
        controller?.guided = false
        controller?.inParty = false
        controller?.player.defaultRate = 1
        if let player = controller?.player, player.rate != 0 { player.rate = 1 }
        controller = nil
    }

    private func finish(_ ending: Ending) {
        guard status != .ended(ending) else { return }
        leave()
        status = .ended(ending)
    }

    private func connect() {
        connection = Task { [weak self, api, ticket, session] in
            guard let url = await api.partySocketURL(ticket), let self, !Task.isCancelled else { return }
            self.socket = PartySocket(url: url, session: session) { [weak self] in self?.handle($0) }
        }
    }

    private func handle(_ event: PartySocket.Event) {
        switch event {
        case .joined(let id):
            me = id
            retries = 0
            status = .connected
            log.info("salon rejoint, mode \(self.mode.rawValue, privacy: .public)")
            socket?.emit("playback:getState")
            probe()
        case .message(let name, let payload): receive(name, payload)
        case .lost:
            socket = nil
            guard !loops.isEmpty else { return }
            status = .reconnecting
            seen = nil
            retries += 1
            // Le serveur garde un salon vide cinq minutes.
            guard retries <= 20 else { return finish(.closed) }
            let wait = min(15, 1 << min(retries - 1, 4))
            connection = Task { [weak self] in
                try? await Task.sleep(for: .seconds(wait))
                guard !Task.isCancelled else { return }
                self?.connect()
            }
        }
    }

    private func receive(_ name: String, _ payload: Data?) {
        func read<T: Decodable>(_ type: T.Type) -> T? { payload.flatMap { try? JSONDecoder().decode(type, from: $0) } }
        switch name {
        case "room:info":
            guard let next = read(PartyRoom.self) else { return }
            room = next
            members = next.participants ?? members
            mediaMayHaveChanged()
        case "media:updated":
            guard let media = read(PartyMedia.self) else { return }
            room.media = media
            mediaMayHaveChanged()
        case "room:participants": members = (read([Lenient<PartyMember>].self) ?? []).compactMap(\.value)
        case "room:playback", "playback:state":
            // Tant que ce lecteur doit donner la première lecture, celle du salon ne vaut rien.
            guard !leads, let state = read(PartyPlayback.self), unanswered.map({ Self.now - $0 > 3000 }) ?? true else { return }
            follow(state)
        case "sync:modeChanged":
            struct Change: Decodable { let mode: String }
            room.syncMode = read(Change.self)?.mode ?? room.syncMode
            correcting = false
            socket?.emit("playback:getState")
        case "sync:probeResult":
            struct Answer: Decodable { let probeId: String, serverSentAt: Double }
            guard let answer = read(Answer.self), let sent = probes.removeValue(forKey: answer.probeId) else { return }
            clock.add(sent: sent, received: Self.now, server: answer.serverSentAt)
        case "room:chat":
            guard let message = read(PartyMessage.self), !messages.contains(where: { $0.id == message.id }) else { return }
            // L'historique arrive après l'annonce de notre propre entrée.
            messages.insert(message, at: (messages.lastIndex { $0.timestamp <= message.timestamp } ?? -1) + 1)
            if messages.count > 200 { messages.removeFirst(messages.count - 200) }
            if !reading, !message.isSystem, !isMine(message) { unread += 1 }
        case "message:deleted":
            struct Gone: Decodable { let messageId: String }
            if let gone = read(Gone.self) { messages.removeAll { $0.id == gone.messageId } }
        case "room:chatToggled":
            struct Chat: Decodable { let enabled: Bool }
            if let chat = read(Chat.self) { room.chatEnabled = chat.enabled }
        case "control:state":
            guard let state = read(PartyControl.self) else { return }
            room.controlMode = state.controlMode ?? room.controlMode
            room.coHosts = state.coHosts ?? room.coHosts
            requests = state.pendingRequests ?? []
            asked = requests.contains { $0.participantId == me }
        case "lossless:state":
            struct Waited: Decodable { let id: String, nickname: String }
            struct State: Decodable { let waitingFor: [Waited]?, readyBuffers: [String: Double]? }
            guard let state = read(State.self) else { return }
            waitingFor = (state.waitingFor ?? []).map(\.nickname)
            delaying = state.waitingFor?.contains { $0.id == me } == true
            needed = me.flatMap { state.readyBuffers?[$0] } ?? 3
        case "reaction:received":
            struct Sent: Decodable { let id, emoji, senderNickname: String }
            guard let sent = read(Sent.self) else { return }
            let next = Reaction(id: sent.id, emoji: sent.emoji, nickname: sent.senderNickname)
            reaction = next
            Task { [weak self] in
                try? await Task.sleep(for: .seconds(2.5))
                if self?.reaction == next { self?.reaction = nil }
            }
        case "room:kicked": finish(.removed)
        case "room:closed": finish(.closed)
        // Salon disparu, jeton refusé ou salon plein : se reconnecter n'y changerait rien.
        case "error": finish(.refused)
        default: break
        }
    }

    // MARK: Actions

    func say(_ text: String) {
        let text = String(text.trimmingCharacters(in: .whitespacesAndNewlines).prefix(Self.longestMessage))
        if !text.isEmpty { socket?.emit("chat:message", ["text": text]) }
    }

    func react(_ emoji: String) { socket?.emit("reaction:send", ["emoji": emoji]) }
    func delete(_ message: PartyMessage) { socket?.emit("message:delete", ["messageId": message.id]) }
    func remove(_ member: PartyMember) { socket?.emit("participant:kick", ["participantId": member.id]) }
    func set(_ mode: PartyMode) { socket?.emit("sync:setMode", ["mode": mode.rawValue]) }
    func setPublic(_ on: Bool) { socket?.emit("room:setVisibility", ["isPublic": on]) }
    func setChat(_ on: Bool) { socket?.emit("room:toggleChat", ["enabled": on]) }
    func share(control: Bool) { socket?.emit("control:setMode", ["mode": control ? "democratic" : "host-only"]) }
    func askControl() { socket?.emit("control:request") }
    func answer(_ request: PartyControl.Request, yes: Bool) {
        socket?.emit(yes ? "control:approve" : "control:deny", ["participantId": request.participantId])
    }

    // MARK: Titre

    /// Titre changé par l'hôte : chacun ouvre le sien.
    private func mediaMayHaveChanged() {
        guard let wanted = room.media.request, wanted != shared, let controller else { return }
        shared = wanted
        guard !controller.target.request.sameTitle(as: wanted) else { return }
        playback = nil
        planned = nil
        controller.open(PlayTarget(request: wanted, title: room.media.title))
    }

    /// Épisode changé par l'hôte dans l'appli : le salon suit une fois la vidéo lancée.
    private func shareNewTitle(_ controller: PlayerController) {
        let target = controller.target
        shared = target.request
        let media = PartyShare.media(target, sources: controller.sources, current: controller.current, position: 0, page: Self.page(target.request))
        leads = true
        socket?.emit("media:change", media)
    }

    static func page(_ r: PlayRequest) -> String {
        SiteLink.page(r.isTv ? "watch/tv/\(r.tmdbId)/s/\(r.season ?? 1)/e/\(r.episode ?? 1)" : "watch/movie/\(r.tmdbId)", host: nil).absoluteString
    }

    // MARK: Lecture

    private static var now: Double { Date.now.timeIntervalSince1970 * 1000 }
    private var serverNow: Double { Self.now + clock.offset }

    private func probe() {
        guard status == .connected else { return }
        let id = UUID().uuidString
        probes = probes.filter { Self.now - $0.value < 10_000 }
        probes[id] = Self.now
        var payload: [String: Any] = ["probeId": id, "clientSentAt": Self.now]
        if let trip = clock.trip { payload["rttMs"] = trip }
        socket?.emit("sync:probe", payload)
    }

    private func follow(_ state: PartyPlayback) {
        let wait = state.updatedAt - serverNow
        guard wait > 20, wait < 5000 else {
            planned = nil
            playback = state
            if room.mode == .classic, isHost { align(to: state, exactly: true) }
            return
        }
        planned = state
        plan?.cancel()
        plan = Task { [weak self] in
            try? await Task.sleep(for: .milliseconds(Int(wait)))
            if !Task.isCancelled { self?.tick() }
        }
    }

    private func applyPlanned() {
        guard let next = planned, next.updatedAt <= serverNow + 20 else { return }
        planned = nil
        playback = next
    }

    private func tick() {
        guard status == .connected, let controller, !controller.suspended else { return seen = nil }
        // Écrire la même valeur redessinerait les menus à chaque passage.
        let guided = !isHost && !leads
        if controller.guided != guided { controller.guided = guided }
        applyPlanned()
        let player = controller.player
        guard controller.phase == .playing, controller.started, let current = player.currentItem else {
            seen = nil
            return
        }
        if isHost, !leads, let shared, !controller.target.request.sameTitle(as: shared) { return shareNewTitle(controller) }
        if current !== item {
            item = current
            seen = nil
            lead = 0
            ended = false
        }
        guard !jumping else { return }
        let now = Self.now, position = player.currentTime().seconds
        guard position.isFinite else { return }

        guard let before = seen else {
            // Vidéo lancée ou retrouvée : elle se place sur le salon, ou lui donne sa lecture.
            if leads, isHost {
                leads = false
                note(player, now)
                tell(player.rate != 0 ? "play" : "pause", player)
            } else if let playback {
                align(to: playback, exactly: true)
                note(player, now)
            }
            return
        }
        if let gesture = PartySync.gesture(before, at: now, position: position, rate: Double(player.rate)) {
            note(player, now)
            done(gesture, player, controller)
        } else {
            note(player, now)
            if let playback, !apart { keepUp(with: playback, player) }
        }
        if mode == .classic, isHost, now - lastBeat >= 1000 {
            lastBeat = now
            tell("heartbeat", player)
        }
    }

    private func note(_ player: AVPlayer, _ now: Double) {
        let playing = player.rate != 0
        seen = .init(at: now, position: player.currentTime().seconds, playing: playing, rate: playing ? Double(player.rate) : seen?.rate ?? 1)
    }

    private func done(_ gesture: PartySync.Gesture, _ player: AVPlayer, _ controller: PlayerController) {
        let atEnd = controller.duration > 0 && player.currentTime().seconds > controller.duration - 2
        guard canControl else {
            switch gesture {
            case .pause: apart = !atEnd
            case .play:
                apart = false
                if let playback { align(to: playback, exactly: true) }
            case .seek, .speed:
                if !apart, let playback { align(to: playback, exactly: true) }
            }
            if gesture != .play, !atEnd { controller.show(String(localized: "Le salon garde sa lecture : seul l'hôte la commande.", bundle: L10n.bundle)) }
            return
        }
        switch gesture {
        case .pause where atEnd:
            if !ended { tell("ended", player) }
            ended = true
        case .play: tell("play", player)
        case .pause: tell("pause", player)
        case .seek: tell("seek", player)
        case .speed(let rate):
            if mode != .classic, (0.25...3).contains(rate) { socket?.emit("playback:setRate", ["rate": rate]) }
        }
    }

    /// Dit au salon où en est ce lecteur ; un geste vaut tout de suite ici, sans attendre la réponse.
    private func tell(_ reason: String, _ player: AVPlayer) {
        let playing = player.rate != 0, position = max(0, player.currentTime().seconds)
        let update: [String: Any] = ["isPlaying": playing, "position": position, "reason": reason]
        playback = .init(isPlaying: playing, position: position, updatedAt: serverNow, playbackRate: playback?.playbackRate)
        guard reason != "heartbeat" else { return socket?.emit("playback:update", update) ?? () }
        planned = nil
        unanswered = Self.now
        socket?.emit("playback:update", update) { [weak self] in self?.unanswered = nil }
    }

    private func setRate(_ rate: Double, _ player: AVPlayer) {
        if abs(Double(player.defaultRate) - rate) > 0.001 { player.defaultRate = Float(rate) }
        if player.rate != 0, abs(Double(player.rate) - rate) > 0.001 { player.rate = Float(rate) }
        seen?.rate = rate
    }

    private func setPlaying(_ on: Bool, _ player: AVPlayer) {
        guard (player.rate != 0) != on else { return }
        if on { player.play() } else { player.pause() }
        seen?.playing = on
    }

    /// Garde le lecteur sur le salon, d'un passage à l'autre.
    private func keepUp(with state: PartyPlayback, _ player: AVPlayer) {
        // En classique, le lecteur de l'hôte est la référence : rien à corriger.
        if mode == .classic, isHost { return }
        let position = player.currentTime().seconds
        let drift = state.position(at: serverNow) - position
        guard state.isPlaying else {
            setPlaying(false, player)
            report(player, position)
            // En Synchro, chacun s'arrête où il est : le serveur échelonne la reprise.
            if abs(drift) > (mode == .synchro ? PartySync.placing : 0.5) { align(to: state, exactly: true) }
            return
        }
        guard player.rate != 0 else {
            // Synchro : en avance, le lecteur attend que le salon le rejoigne.
            if mode == .synchro, drift < -0.1, drift > -PartySync.placing { return report(player, position) }
            if atEnd(player) { return }
            align(to: state, exactly: false)
            return
        }
        guard player.timeControlStatus == .playing else {
            if mode == .synchro, drift >= 1 { report(player, position, late: true) }
            return
        }
        if measuring {
            measuring = false
            lead = min(10, max(0, lead + drift))
        }
        switch PartySync.move(mode, drift: drift, roomRate: state.rate, correcting: correcting) {
        case .rate(let rate, let correcting):
            self.correcting = correcting
            setRate(rate, player)
        case .jump:
            // Un réseau lent ne rattrape rien en sautant sans cesse.
            if Self.now - jumpedAt > 6000 { align(to: state, exactly: false) }
        case .hold: setPlaying(false, player)
        case .wait: report(player, position, late: true)
        }
        if delaying { report(player, position) }
    }

    private func atEnd(_ player: AVPlayer) -> Bool {
        guard let duration = player.currentItem?.duration.seconds, duration.isFinite else { return false }
        return player.currentTime().seconds > duration - 2
    }

    /// Place le lecteur sur `state` : lecture ou pause, vitesse, et un saut s'il en est loin.
    private func align(to state: PartyPlayback, exactly: Bool) {
        guard let player = controller?.player, let item = player.currentItem else { return }
        let target = state.position(at: serverNow), drift = target - player.currentTime().seconds
        setPlaying(state.isPlaying, player)
        setRate(state.rate, player)
        guard abs(drift) > (exactly ? (state.isPlaying ? 1 : 0.3) : 1) else { return }
        var goal = target + (state.isPlaying ? lead : 0)
        if item.duration.seconds.isFinite { goal = min(goal, max(0, item.duration.seconds - 1)) }
        jumping = true
        jumpedAt = Self.now
        measuring = state.isPlaying
        let slack = CMTime(seconds: state.isPlaying ? 0.2 : 0, preferredTimescale: 600)
        player.seek(to: CMTime(seconds: max(0, goal), preferredTimescale: 600), toleranceBefore: slack, toleranceAfter: slack) { [weak self] _ in
            Task { @MainActor in
                guard let self else { return }
                self.jumping = false
                if let player = self.controller?.player { self.note(player, Self.now) }
            }
        }
    }

    /// Synchro : où en est ce lecteur, et s'il peut repartir sans bloquer le salon.
    private func report(_ player: AVPlayer, _ position: Double, late: Bool = false) {
        guard mode == .synchro, Self.now - lastBeat >= 1000, let item = player.currentItem else { return }
        lastBeat = Self.now
        let ahead = item.loadedTimeRanges.map(\.timeRangeValue)
            .first { $0.start.seconds <= position + 0.1 && $0.end.seconds > position }.map { $0.end.seconds - position } ?? 0
        let remaining = item.duration.seconds.isFinite ? item.duration.seconds - position : .infinity
        let ready = ahead >= min(needed, remaining - 0.5) || item.isPlaybackBufferFull
        socket?.emit("lossless:report", ["waiting": late, "position": position, "ready": ready])
    }
}

extension PlayRequest {
    /// Même film ou même épisode, sans regarder l'identifiant IMDb ajouté en chemin.
    nonisolated func sameTitle(as other: PlayRequest) -> Bool {
        type == other.type && tmdbId == other.tmdbId && (!isTv || (season ?? 1 == other.season ?? 1 && episode ?? 1 == other.episode ?? 1 && isAnimeMode == other.isAnimeMode))
    }
}
