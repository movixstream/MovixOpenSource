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
    /// `dropped` : réseau perdu trop longtemps ; le salon existe peut-être encore.
    enum Ending { case removed, closed, refused, limited, dropped }
    /// Pause demandée par un invité.
    struct Vote: Equatable { let nickname: String, seconds: Int, endTime: Double; var voted = false }
    struct Reaction: Equatable, Identifiable { let id: String, emoji: String, nickname: String }

    static let emojis = ["😂", "❤️", "🔥", "👏", "😍", "🥳"]
    static let longestMessage = 500
    static let longestName = 32
    /// Places d'un salon proposées par l'hôte ; le serveur en accepte 2 à 50.
    static let seats = [2, 3, 4, 5, 6, 8, 10, 15, 20, 30, 50]

    let ticket: PartyTicket
    private(set) var status: Status = .connecting
    private(set) var room: PartyRoom
    private(set) var members: [PartyMember] = []
    private(set) var messages: [PartyMessage] = []
    /// Demandes de prendre les commandes, pour l'hôte.
    private(set) var requests: [PartyControl.Request] = []
    /// Synchro : qui le salon attend.
    private(set) var waitingFor: [PartyMember] = []
    /// Invité : lecture demandée alors que le salon est en pause ; elle partira avec lui.
    private(set) var awaiting = false
    /// Réactions des trois dernières secondes.
    private(set) var reactions: [Reaction] = []
    @ObservationIgnored private var reactedAt = 0.0
    /// Message commencé, retrouvé en rouvrant le clavier.
    @ObservationIgnored var draft = ""
    private(set) var asked = false
    /// Retard en secondes, quand la personne peut choisir de rejoindre le salon ; négatif : avance.
    private(set) var gap: Int?
    private(set) var vote: Vote?
    /// Secondes restantes pour voter, puis avant la fin de la pause minutée ; 0 : rien à montrer.
    private(set) var voteLeft = 0
    private(set) var pauseLeft = 0
    /// Synchro : ce lecteur, en avance, repart dans tant de secondes.
    private(set) var resumeIn = 0

    /// Domaine du site du moment.
    @ObservationIgnored var siteHost: String?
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
    /// Pause ou saut pour soi, de qui n'a pas les commandes.
    @ObservationIgnored private var apart = false
    /// Lecteur déjà mis à sa place : ensuite, un écart ne le fait plus sauter.
    @ObservationIgnored private var placed = false
    /// Position à retrouver au lieu de celle du salon : appli relancée.
    @ObservationIgnored private var resumeAt: Double?
    /// Nouvel essai : la vidéo a continué sans le salon, sa place est celle du lecteur.
    @ObservationIgnored private var stays: Bool
    /// Synchro : le salon a gardé la place et attend ce lecteur.
    @ObservationIgnored private var kept = false
    @ObservationIgnored private var lostAt: Double?
    /// Retour après une coupure : le premier état du salon n'est pas un saut à suivre.
    @ObservationIgnored private var returning = false
    /// Synchro : quelqu'un a choisi de ne plus attendre ce lecteur, qui suit alors comme en Fluide.
    private(set) var skipped = false
    @ObservationIgnored private var pauseEnd = 0.0
    @ObservationIgnored private var savedAt = 0.0
    /// Coupure trop courte pour être une absence, en millisecondes (même délai que le serveur).
    private static let shortCut = 5000.0

    // Lecteur.
    @ObservationIgnored private weak var item: AVPlayerItem?
    @ObservationIgnored private var seen: PartySync.Seen?
    @ObservationIgnored private var jumping = false
    /// Sauts encore permis : ce lecteur est à placer sur le salon.
    @ObservationIgnored private var placing = 0
    /// Sauts tentés pour placer le lecteur ; ensuite, la personne choisit.
    private static let placementAttempts = 3
    @ObservationIgnored private var jumpedAt = 0.0
    /// Temps que met la vidéo à repartir après un saut, ajouté aux suivants.
    @ObservationIgnored private var lead = 0.0
    @ObservationIgnored private var measuring = false
    @ObservationIgnored private var correcting = false
    @ObservationIgnored private var driftToldAt = 0.0
    @ObservationIgnored private var delaying = false
    @ObservationIgnored private var needed = 3.0
    @ObservationIgnored private var lastBeat = 0.0
    @ObservationIgnored private var ended = false
    @ObservationIgnored private var shared: PlayRequest?
    /// Titre que l'hôte prépare, déjà annoncé au salon.
    @ObservationIgnored private var announced: PlayRequest?

    init(ticket: PartyTicket, room: PartyRoom, leads: Bool, api: AccountApi, session: URLSession, stays: Bool = false) {
        self.ticket = ticket
        self.room = room
        self.leads = leads
        self.api = api
        self.session = session
        self.stays = stays
        if let seat = PartySeat.last, seat.roomId == ticket.roomId, let request = room.media.request, seat.title == Self.page(request) { resumeAt = seat.position }
    }

    /// Mode que suit ce lecteur.
    var mode: PartyMode { skipped && room.mode == .synchro ? .fluid : room.mode }
    /// Ceux que le salon attend, et que cette personne peut choisir de ne plus attendre.
    var skippable: [PartyMember] { canControl ? waitingFor.filter { $0.id != me } : [] }
    var isHost: Bool { me != nil && room.hostId == me }
    var canControl: Bool { isHost || room.controlMode == "democratic" || inControl(me) }
    func inControl(_ id: String?) -> Bool { id.map { room.coHosts?.contains($0) == true } ?? false }
    /// Le salon attend la vidéo de ce lecteur.
    var waitedFor: Bool { waitingFor.contains { $0.id == me } }
    /// Vote ouvert, auquel cette personne n'a pas répondu.
    var voting: Bool { vote?.voted == false && voteLeft > 0 }
    /// Le serveur ne laisse annuler une pause qu'à l'hôte et aux co-hôtes.
    var canCancelPause: Bool { pauseLeft > 0 && (isHost || inControl(me)) }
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
                self.count()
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
        socket?.leave()
        socket = nil
        controller?.guided = false
        controller?.inParty = false
        // La vitesse du salon s'arrête avec lui : celle de la personne revient.
        let speed = PlayerController.savedSpeed
        controller?.player.defaultRate = speed
        if let player = controller?.player, player.rate != 0 { player.rate = speed }
        controller = nil
    }

    func finish(_ ending: Ending) {
        guard status != .ended(ending) else { return }
        leave()
        status = .ended(ending)
    }

    private func connect() {
        connection = Task { [weak self, api, ticket, session] in
            let url = await api.partySocketURL(ticket)
            guard let self, !Task.isCancelled else { return }
            // Adresse du service introuvable : nouvel essai, comme après une coupure.
            guard let url else { return self.handle(.lost(ago: 0)) }
            self.socket = PartySocket(url: url, session: session) { [weak self] in self?.handle($0) }
        }
    }

    private func handle(_ event: PartySocket.Event) {
        switch event {
        case .joined(let id):
            me = id
            retries = 0
            status = .connected
            // Finis pendant la coupure, ils resteraient ; le serveur renvoie la pause en cours.
            vote = nil
            pauseEnd = 0
            if let lostAt, Self.now - lostAt > Self.shortCut {
                // Fluide : il garde sa position. Synchro : aussi, si le salon a gardé sa place (`seat:returned`) ou s’il est en pause pour lui seul.
                if mode == .fluid {
                    returning = true
                    // Coupé pendant son placement : ce saut-là ne vaut plus.
                    placing = 0
                } else if !apart { placed = false }
            }
            if apart { stepAside() }
            log.info("salon rejoint, mode \(self.mode.rawValue, privacy: .public)")
            socket?.emit("playback:getState")
            probe()
        case .message(let name, let payload): receive(name, payload)
        case .lost(let ago):
            socket = nil
            guard !loops.isEmpty else { return }
            if status == .connected { lostAt = Self.now - ago * 1000 }
            unanswered = nil
            status = .reconnecting
            seen = nil
            retries += 1
            // Le serveur garde un salon vide cinq minutes.
            guard retries <= 20 else { return finish(.dropped) }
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
            skipped = false
            apart = false
            awaiting = false
            placed = false
            resumeAt = nil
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
            struct State: Decodable { let waitingFor: [PartyMember]?, excluded: [String]?, readyBuffers: [String: Double]? }
            guard let state = read(State.self) else { return }
            waitingFor = state.waitingFor ?? []
            delaying = waitingFor.contains { $0.id == me }
            skipped = me.map { state.excluded?.contains($0) == true } ?? false
            needed = me.flatMap { state.readyBuffers?[$0] } ?? 3
        case "seat:returned":
            kept = true
            if lostAt != nil { placed = true }
        case "reaction:received":
            struct Sent: Decodable { let id, emoji, senderNickname: String }
            guard let sent = read(Sent.self) else { return }
            let next = Reaction(id: sent.id, emoji: sent.emoji, nickname: sent.senderNickname)
            reactions = Array((reactions + [next]).suffix(6))
            Task { [weak self] in
                try? await Task.sleep(for: .seconds(3))
                self?.reactions.removeAll { $0 == next }
            }
        case "vote:started":
            struct Asked: Decodable { let requestedByNickname: String, requestedDuration: Double, endTime: Double }
            guard let asked = read(Asked.self) else { return }
            vote = .init(nickname: asked.requestedByNickname, seconds: Int(asked.requestedDuration), endTime: asked.endTime)
            count()
        case "vote:ended":
            vote = nil
            count()
        case "pause:timerStarted":
            struct Pause: Decodable { let endTime: Double }
            pauseEnd = read(Pause.self)?.endTime ?? 0
            count()
        case "pause:timerCancelled":
            pauseEnd = 0
            count()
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

    /// Une par seconde au plus, comme sur le site.
    func react(_ emoji: String) {
        guard Self.now - reactedAt >= 1000 else { return }
        reactedAt = Self.now
        socket?.emit("reaction:send", ["emoji": emoji])
    }
    func remove(_ member: PartyMember) { socket?.emit("participant:kick", ["participantId": member.id]) }
    func set(_ mode: PartyMode) { socket?.emit("sync:setMode", ["mode": mode.rawValue]) }
    func setPublic(_ on: Bool) { socket?.emit("room:setVisibility", ["isPublic": on]) }
    func setSeats(_ count: Int) { socket?.emit("room:setMaxParticipants", ["max": count]) }
    func setChat(_ on: Bool) { socket?.emit("room:toggleChat", ["enabled": on]) }
    func share(control: Bool) { socket?.emit("control:setMode", ["mode": control ? "democratic" : "host-only"]) }
    func stopWaiting(for member: PartyMember) { socket?.emit("lossless:skip", ["participantId": member.id]) }
    func castVote(_ yes: Bool) {
        guard vote?.voted == false else { return }
        socket?.emit("vote:cast", ["vote": yes])
        vote?.voted = true
    }
    func cancelPause() { socket?.emit("pause:cancel") }
    func takeBack(from member: PartyMember) { socket?.emit("control:revoke", ["participantId": member.id]) }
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
        resumeAt = nil
        stays = false
        placed = false
        apart = false
        awaiting = false
        controller.open(PlayTarget(request: wanted, title: room.media.title))
    }

    /// L'hôte a choisi un autre titre : le salon le sait pendant que sa vidéo se prépare, et lui garde sa place.
    private func announceChoice(_ controller: PlayerController) {
        guard isHost, !leads, let shared else { return }
        let wanted = controller.target.request
        guard !wanted.sameTitle(as: shared) else { return announced = nil }
        guard announced != wanted else { return }
        announced = wanted
        socket?.emit("media:preparing")
    }

    /// Épisode changé par l'hôte dans l'appli : le salon suit une fois la vidéo lancée.
    private func shareNewTitle(_ controller: PlayerController) {
        let target = controller.target
        shared = target.request
        announced = nil
        let media = PartyShare.media(target, sources: controller.sources, current: controller.current, position: 0, page: Self.page(target.request, host: siteHost))
        leads = true
        socket?.emit("media:change", media)
    }

    /// Sans `host`, la même adresse d'un jour à l'autre : elle sert aussi à reconnaître un titre gardé.
    static func page(_ r: PlayRequest, host: String? = nil) -> String {
        SiteLink.page(r.isTv ? "watch/tv/\(r.tmdbId)/s/\(r.season ?? 1)/e/\(r.episode ?? 1)" : "watch/movie/\(r.tmdbId)", host: host).absoluteString
    }

    // MARK: Lecture

    private static var now: Double { Date.now.timeIntervalSince1970 * 1000 }
    var serverNow: Double { Self.now + clock.offset }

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
            adopt(state)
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
        adopt(next)
    }

    /// Quelqu'un a sauté ailleurs : ce lecteur le suit.
    private func adopt(_ state: PartyPlayback) {
        // Une pause arrive avec l'image du clic : elle semble reculer du délai des ordres.
        let same = playback.map { $0.isPlaying == state.isPlaying } ?? true
        if same, !apart, !returning, PartySync.roomJump(from: playback, to: state) {
            placing = Self.placementAttempts
            jumpedAt = 0
        }
        returning = false
        if state.isPlaying { awaiting = false }
        playback = state
    }

    /// « Rejoindre » : retour sur le salon.
    func rejoin() {
        if apart { comeBack() }
        placing = Self.placementAttempts
        setGap(nil)
        if let playback { align(to: playback, exactly: true) }
    }

    private func stepAside() {
        apart = true
        // Fluide : en pause pendant son placement, il reprendra où il était, sans finir ce saut-là.
        if mode == .fluid { placing = 0 }
        send(waiting: false, position: nil, ready: true, apart: true)
    }

    /// Fin de la pause pour soi : le salon compte de nouveau sur ce lecteur.
    private func comeBack() {
        apart = false
        send(waiting: false, position: nil, ready: false)
    }

    /// Écrire la même valeur redessinerait l'écran à chaque passage.
    private func setGap(_ seconds: Double?) {
        let next = seconds.flatMap(PartySync.wholeGap)
        if gap != next { gap = next }
    }

    /// Comptes à rebours affichés. Écrire la même valeur redessinerait l'écran à chaque passage.
    private func count() {
        // L'heure du serveur n'est pas encore connue.
        guard clock.trip != nil else { return }
        let forVote = vote.map { PartySync.secondsLeft(until: $0.endTime, now: serverNow) } ?? 0
        let forPause = PartySync.secondsLeft(until: pauseEnd, now: serverNow)
        if voteLeft != forVote { voteLeft = forVote }
        if pauseLeft != forPause { pauseLeft = forPause }
    }

    private func setResumeIn(_ seconds: Int) {
        if resumeIn != seconds { resumeIn = seconds }
    }

    private func tick() {
        guard status == .connected, let controller, !controller.suspended else {
            setGap(nil)
            setResumeIn(0)
            // En veille, le salon l'attend (Synchro) comme tout lecteur en retard.
            if status == .connected, let controller = self.controller, controller.suspended, placed, !apart, let playback, playback.isPlaying {
                let position = controller.player.currentTime().seconds
                if playback.position(at: serverNow) - position >= 1 { report(controller.player, position, late: true) }
            }
            return seen = nil
        }
        // Écrire la même valeur redessinerait les menus à chaque passage.
        let guided = !isHost && !leads
        if controller.guided != guided { controller.guided = guided }
        applyPlanned()
        announceChoice(controller)
        let player = controller.player
        guard controller.phase == .playing, controller.started, let current = player.currentItem else {
            setGap(nil)
            setResumeIn(0)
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
                placed = true
                note(player, now)
                tell(player.rate != 0 ? "play" : "pause", player)
            } else if placed {
                note(player, now)
            } else if let playback {
                place(playback, player)
                note(player, now)
            }
            return
        }
        // Mode changé, ou place perdue après une coupure en Synchro.
        guard placed else {
            if let playback { place(playback, player) }
            return note(player, now)
        }
        save(position, now)
        if let gesture = PartySync.gesture(before, at: now, position: position, rate: Double(player.rate)) {
            note(player, now)
            setResumeIn(0)
            if gesture == .play { wakeLoading(player) }
            done(gesture, player, controller)
        } else {
            note(player, now)
            if let playback, !apart {
                keepUp(with: playback, player)
            } else {
                // Saut ou pause pour soi : la personne voit où est le salon, et peut le rejoindre.
                setResumeIn(0)
                let gap = playback.map { $0.position(at: serverNow) - position }
                setGap(gap.map { abs($0) >= 0.5 } == true ? gap : nil)
            }
        }
        if room.mode == .classic, isHost, now - lastBeat >= 1000 {
            lastBeat = now
            tell("heartbeat", player)
        }
    }

    /// Lecteur à placer : sur le salon, ou là où il en était s'il revient.
    private func place(_ state: PartyPlayback, _ player: AVPlayer) {
        placed = true
        let stay = stays && mode == .fluid
        let back = !stays && (mode == .fluid || (mode == .synchro && kept)) ? resumeAt : nil
        resumeAt = nil
        stays = false
        guard back != nil || stay else {
            placing = Self.placementAttempts
            return align(to: state, exactly: true)
        }
        placing = 0
        setPlaying(state.isPlaying, player)
        setRate(state.rate, player)
        if let back { jump(to: back, player, playing: state.isPlaying) }
    }

    private func save(_ position: Double, _ now: Double) {
        guard now - savedAt >= 1000, let shared else { return }
        savedAt = now
        PartySeat.last = .init(roomId: ticket.roomId, token: ticket.token, title: Self.page(shared), position: position)
    }

    private func note(_ player: AVPlayer, _ now: Double) {
        let playing = player.rate != 0
        seen = .init(at: now, position: player.currentTime().seconds, playing: playing, rate: playing ? Double(player.rate) : seen?.rate ?? 1)
    }

    private func done(_ gesture: PartySync.Gesture, _ player: AVPlayer, _ controller: PlayerController) {
        let atEnd = controller.duration > 0 && player.currentTime().seconds > controller.duration - 2
        let finished = controller.duration > 0 && player.currentTime().seconds > controller.duration - 0.5
        if !canControl, room.mode != .classic { return alone(gesture, player, controller, atEnd: atEnd) }
        if apart, canControl {
            // Il a reçu les commandes pendant sa pause pour lui seul.
            if gesture == .play, playback?.isPlaying == true { return alone(gesture, player, controller, atEnd: atEnd) }
            comeBack()
        }
        awaiting = false
        guard canControl else {
            // Classique : le lecteur de l'hôte fait foi, celui-ci y revient aussitôt.
            guard gesture != .pause || !atEnd else { return }
            if let playback { align(to: playback, exactly: true) }
            if gesture != .play, !atEnd { refuse(controller) }
            return
        }
        switch gesture {
        // Une version plus courte chez un co-hôte n'arrête pas le salon.
        case .pause where finished:
            if isHost, !ended { tell("ended", player) }
            ended = true
        case .play: tell("play", player)
        case .pause: tell("pause", player)
        case .seek: tell("seek", player)
        case .speed(let rate):
            if room.mode != .classic, (0.25...3).contains(rate) { socket?.emit("playback:setRate", ["rate": rate]) }
        }
    }

    private func refuse(_ controller: PlayerController) {
        controller.show(room.coHosts?.isEmpty == false
            ? String(localized: "Le salon garde sa lecture : seuls l'hôte et ses co-hôtes la commandent.", bundle: L10n.bundle)
            : String(localized: "Le salon garde sa lecture : seul l'hôte la commande.", bundle: L10n.bundle))
    }

    /// Fluide et Synchro : geste d'un invité sans contrôle, pour lui seul.
    private func alone(_ gesture: PartySync.Gesture, _ player: AVPlayer, _ controller: PlayerController, atEnd: Bool) {
        guard let state = playback else { return }
        switch gesture {
        case .pause:
            if !atEnd { stepAside() }
        // Fluide : la lecture reprend où elle était. Synchro : sur l'image du salon.
        case .play where state.isPlaying:
            if apart, mode == .synchro { rejoin() } else if apart { comeBack() }
        // Salon en pause : il repartira avec lui. Un second appui annule.
        case .play:
            setPlaying(false, player)
            if awaiting { stepAside() } else if apart { comeBack() }
            awaiting.toggle()
        case .seek where mode != .synchro: stepAside()
        case .seek, .speed:
            refuse(controller)
            if case .speed = gesture {
                setRate(state.rate, player)
            } else if !apart, !delaying {
                // Le salon l'attend déjà : son lecteur rattrape seul son chargement.
                align(to: state, exactly: true)
            }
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
        if on {
            wakeLoading(player)
            player.play()
        } else { player.pause() }
        seen?.playing = on
    }

    /// Mis en pause dès son lancement, AVPlayer garde quelques secondes d'avance et ne charge plus la suite,
    /// même une fois relancé. Changer la réserve demandée le réveille ; 0 lui rend son réglage automatique.
    private func wakeLoading(_ player: AVPlayer) {
        player.currentItem?.preferredForwardBufferDuration = 30
        player.currentItem?.preferredForwardBufferDuration = 0
    }

    /// Garde le lecteur sur le salon, d'un passage à l'autre.
    private func keepUp(with room: PartyPlayback, _ player: AVPlayer) {
        // En classique, le lecteur de l'hôte est la référence : rien à corriger.
        if mode == .classic, isHost { return }
        let position = player.currentTime().seconds
        var state = room
        // L'hôte arrivé à la fin n'arrête pas les autres : le salon n'avance plus au-delà.
        if state.isPlaying, let end = player.currentItem?.duration.seconds, end.isFinite, state.position(at: serverNow) > end {
            state = .init(isPlaying: true, position: end, updatedAt: serverNow, playbackRate: state.playbackRate)
        }
        let drift = state.position(at: serverNow) - position
        let move = PartySync.move(mode, drift: drift, roomRate: state.rate, correcting: correcting, roomPlaying: state.isPlaying, playing: player.rate != 0)
        switch move {
        case .rate(_, let corrects), .ask(_, let corrects): correcting = corrects
        default: correcting = false
        }
        // Écart de ce lecteur, pour le tableau de l'hôte.
        if mode == .synchro, drift.isFinite, Self.now - driftToldAt >= 2000 {
            driftToldAt = Self.now
            socket?.emit("sync:drift", ["seconds": (drift * 100).rounded() / 100])
        }
        // Encore à placer : un saut, puis la vitesse.
        if abs(drift) <= 1 { placing = 0 }
        var asks = false
        if case .ask = move { asks = placing == 0 }
        setGap(asks ? drift : nil)
        // Synchro : en avance, le lecteur attend que le salon le rejoigne.
        let holds = mode == .synchro && state.isPlaying && player.rate == 0 && drift < -0.1 && placing == 0
        setResumeIn(holds ? PartySync.secondsLeft(until: -drift / state.rate * 1000, now: 0) : 0)
        guard state.isPlaying else {
            setPlaying(false, player)
            report(player, position)
            // Chacun s'arrête où il est ; en Synchro, le serveur échelonne la reprise.
            if placing > 0 || (mode == .classic && abs(drift) > 0.5) { align(to: state, exactly: true) }
            return
        }
        guard player.rate != 0 else {
            if holds { return report(player, position) }
            if atEnd(player) { return }
            if placing > 0 || mode == .classic { align(to: state, exactly: false) } else { setPlaying(true, player) }
            return
        }
        guard player.timeControlStatus == .playing else {
            if mode == .synchro, drift >= 1, placing == 0 { report(player, position, late: true) }
            return
        }
        if measuring {
            measuring = false
            lead = min(10, max(0, lead + drift))
        }
        if placing > 0, mode != .classic {
            if Self.now - jumpedAt > 6000 { align(to: state, exactly: false) }
            return
        }
        switch move {
        case .rate(let rate, _), .ask(let rate, _): setRate(rate, player)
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
        guard let player = controller?.player, player.currentItem != nil else { return }
        let target = state.position(at: serverNow), drift = target - player.currentTime().seconds
        setPlaying(state.isPlaying, player)
        setRate(state.rate, player)
        guard abs(drift) > (exactly && !state.isPlaying ? 0.3 : 1) else { return }
        if placing > 0 { placing -= 1 }
        measuring = state.isPlaying
        // Synchro : l'image exacte, pour ne rien faire manquer à qui charge lentement.
        jump(to: target + (state.isPlaying && mode != .synchro ? lead : 0), player, playing: state.isPlaying)
    }

    private func jump(to position: Double, _ player: AVPlayer, playing: Bool) {
        var goal = position
        if let end = player.currentItem?.duration.seconds, end.isFinite { goal = min(goal, max(0, end - 1)) }
        jumping = true
        jumpedAt = Self.now
        let slack = CMTime(seconds: playing ? 0.2 : 0, preferredTimescale: 600)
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
        // Pas encore placé : sa position n'est pas celle d'où il repartira.
        if placing > 0 { return send(waiting: false, position: nil, ready: false) }
        let ahead = item.loadedTimeRanges.map(\.timeRangeValue)
            .first { $0.start.seconds <= position + 0.1 && $0.end.seconds > position }.map { $0.end.seconds - position } ?? 0
        let remaining = item.duration.seconds.isFinite ? item.duration.seconds - position : .infinity
        // À ×2, la même réserve dure deux fois moins longtemps.
        let ready = ahead >= min(needed * max(1, playback?.rate ?? 1), remaining - 0.1) || item.isPlaybackBufferFull
        // Sans cela, un lecteur en pause resterait sous la réserve exigée, et le salon l'attendrait sans fin.
        if !ready { wakeLoading(player) }
        send(waiting: late, position: position.isFinite ? position : nil, ready: ready)
    }

    private func send(waiting: Bool, position: Double?, ready: Bool, apart: Bool = false) {
        guard mode == .synchro else { return }
        var report: [String: Any] = ["waiting": waiting, "position": position ?? NSNull(), "ready": ready]
        if apart { report["apart"] = true }
        socket?.emit("lossless:report", report)
    }
}

extension PlayRequest {
    /// Même film ou même épisode, sans regarder l'identifiant IMDb ajouté en chemin.
    nonisolated func sameTitle(as other: PlayRequest) -> Bool {
        type == other.type && tmdbId == other.tmdbId && (!isTv || (season ?? 1 == other.season ?? 1 && episode ?? 1 == other.episode ?? 1 && isAnimeMode == other.isAnimeMode))
    }
}
