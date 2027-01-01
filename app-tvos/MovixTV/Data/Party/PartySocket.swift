import Foundation

/// Message du protocole de Socket.IO (Engine.IO 4), réduit à ce que la WatchParty emploie.
nonisolated enum PartyPacket: Equatable {
    static let namespace = "/watchparty"

    /// Session ouverte : silence au-delà duquel la connexion est perdue, et temps entre deux pings, en millisecondes.
    case open(silence: Double, interval: Double)
    case ping, closed
    /// Entrée dans l'espace du service, avec notre identifiant.
    case joined(id: String)
    case refused
    case event(name: String, payload: Data?)
    case answer(Int)

    init?(_ text: String) {
        switch text.first {
        case "0":
            struct Hello: Decodable { let pingInterval, pingTimeout: Double }
            guard let hello = try? JSONDecoder().decode(Hello.self, from: Data(text.dropFirst().utf8)) else { return nil }
            self = .open(silence: hello.pingInterval + hello.pingTimeout, interval: hello.pingInterval)
        case "1": self = .closed
        case "2": self = .ping
        case "4":
            let kind = text.dropFirst().first
            var rest = text.dropFirst(2)
            guard rest.hasPrefix(Self.namespace) else { return nil }
            rest = rest.dropFirst(Self.namespace.count)
            if rest.first == "," { rest = rest.dropFirst() }
            let number = rest.prefix { $0.isNumber }
            let body = Data(rest.dropFirst(number.count).utf8)
            switch kind {
            case "0":
                struct Joined: Decodable { let sid: String }
                guard let joined = try? JSONDecoder().decode(Joined.self, from: body) else { return nil }
                self = .joined(id: joined.sid)
            case "1": self = .closed
            case "2":
                guard let list = try? JSONSerialization.jsonObject(with: body) as? [Any], let name = list.first as? String else { return nil }
                self = .event(name: name, payload: list.count > 1 ? try? JSONSerialization.data(withJSONObject: list[1], options: .fragmentsAllowed) : nil)
            case "3":
                guard let id = Int(number) else { return nil }
                self = .answer(id)
            case "4": self = .refused
            default: return nil
            }
        default: return nil
        }
    }

    static let join = "40" + namespace + ","
    static let pong = "3"
    /// Départ voulu : sans lui, le serveur croit à une coupure et garde la place.
    static let leave = "41" + namespace + ","

    static func event(_ name: String, _ payload: [String: Any]?, answer: Int?) -> String? {
        let list: [Any] = [name] + (payload.map { [$0] } ?? [])
        guard JSONSerialization.isValidJSONObject(list), let data = try? JSONSerialization.data(withJSONObject: list) else { return nil }
        return "42" + namespace + "," + (answer.map(String.init) ?? "") + String(decoding: data, as: UTF8.self)
    }
}

/// Connexion à un salon. Une seule tentative : c'est `WatchParty` qui recommence.
final class PartySocket {
    enum Event {
        case joined(id: String)
        case message(name: String, payload: Data?)
        /// Coupée depuis `ago` secondes : comptées depuis le premier ping manqué, comme sur le serveur.
        case lost(ago: Double)
    }

    private let task: URLSessionWebSocketTask
    private let onEvent: (Event) -> Void
    private var answers: [Int: () -> Void] = [:]
    private var lastAnswer = 0
    private var heard = Date.now
    private var silence = 45.0
    private var interval = 25.0
    private var loops: [Task<Void, Never>] = []

    init(url: URL, session: URLSession, onEvent: @escaping (Event) -> Void) {
        task = session.webSocketTask(with: url)
        self.onEvent = onEvent
        task.resume()
        loops.append(Task { [weak self, task] in
            while !Task.isCancelled, let message = try? await task.receive() {
                guard let self else { return }
                if case .string(let text) = message { self.receive(text) }
            }
            self?.lose()
        })
        loops.append(Task { [weak self] in
            while !Task.isCancelled {
                try? await Task.sleep(for: .seconds(5))
                guard let self else { return }
                if Date.now.timeIntervalSince(self.heard) > self.silence { return self.lose() }
            }
        })
    }

    func emit(_ name: String, _ payload: [String: Any]? = nil, answered: (() -> Void)? = nil) {
        var id: Int?
        if let answered {
            lastAnswer += 1
            id = lastAnswer
            answers[lastAnswer] = answered
        }
        if let text = PartyPacket.event(name, payload, answer: id) { send(text) }
    }

    /// Départ voulu.
    func leave() {
        stop()
        Task { [task] in
            try? await task.send(.string(PartyPacket.leave))
            task.cancel(with: .normalClosure, reason: nil)
        }
    }

    private func stop() {
        loops.forEach { $0.cancel() }
        loops = []
    }

    private func lose() {
        guard !loops.isEmpty else { return }
        stop()
        task.cancel(with: .normalClosure, reason: nil)
        onEvent(.lost(ago: max(0, Date.now.timeIntervalSince(heard) - interval)))
    }

    private func send(_ text: String) {
        Task { [task] in try? await task.send(.string(text)) }
    }

    private func receive(_ text: String) {
        heard = .now
        switch PartyPacket(text) {
        case .open(let silence, let interval):
            self.silence = silence / 1000
            self.interval = interval / 1000
            send(PartyPacket.join)
        case .ping: send(PartyPacket.pong)
        case .joined(let id): onEvent(.joined(id: id))
        case .event(let name, let payload): onEvent(.message(name: name, payload: payload))
        case .answer(let id): answers.removeValue(forKey: id)?()
        case .closed, .refused: lose()
        case nil: break
        }
    }
}
