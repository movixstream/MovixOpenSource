import Foundation
import Network
import os

nonisolated enum LocalProxyError: Error {
    case listenerFailed
}

/// Relais HTTP/1.1 local (127.0.0.1, port libre) entre AVPlayer et les
/// hébergeurs, pour ce qu'AVPlayer ne sait pas faire seul :
///
/// - poser les en-têtes de la source et les règles par hôte (`ProxyHeaders`)
///   sur **chaque** requête (manifestes, segments, clés, CDN frères) ;
/// - retirer l'enveloppe PNG des segments PNG+TS et les blocs des segments
///   Vodix (`SegmentFilters.swift`) ;
/// - réécrire les manifestes pour que tout repasse par lui (`HlsRewriter`).
///
/// Adresse locale : `/<jeton>/<genre>/<plage ou ->/<URL amont en base64url>/<nom>`.
/// Le jeton, aléatoire, est créé par `url(for:headers:)` et porte les en-têtes
/// de la source : une autre appli ne peut rien demander sans lui. Les
/// segments et manifestes sont chargés en entier (quelques Mo) puis servis avec
/// leur vraie taille, `Range` compris ; un fichier (MP4) passe en flux, sa
/// plage `Range` transmise à l'amont.
///
/// Classe `Sendable` sans acteur : l'état (port, jetons) est sous verrou, le
/// réseau tourne sur une file dédiée, chaque requête dans sa propre tâche.
/// Chaque réponse ferme sa connexion (`Connection: close`) ; une connexion
/// fermée par AVPlayer annule la tâche et la requête amont.
nonisolated final class LocalProxy: Sendable {
    static let shared = LocalProxy()

    /// Ressource chargée en entier au plus (manifeste, segment, clé).
    static let maxBufferedBytes = 128 << 20
    /// Jetons gardés : les plus anciens (sources quittées) sont oubliés.
    static let maxSessions = 32

    private struct State {
        var listener: NWListener?
        var port: UInt16?
        var starting: Task<UInt16, Error>?
        var sessions: [String: [String: String]] = [:]
        var order: [String] = []
        /// Jetons des flux à réparer.
        var repairs: [String: Repair] = [:]
    }

    /// Flux qu'AVPlayer ne lit pas tel quel, et ce qu'il faut retenir d'un segment à l'autre.
    private struct Repair {
        /// Segment qui a reçu l'image de départ.
        var started: URL?
        /// En-tête MP4 : le flux est en HEVC, ses segments sont remballés. `probed` : le format est connu.
        var initialization: Data?
        var probed = false
        /// La chaîne n'envoie pas de son.
        var silent = false
        /// Fin du son recalé dans le dernier segment ; `nil` tant que l'horloge du son est juste.
        var soundEnd: Int?
        /// Décalage du son demandé, en 1/90 000 s.
        var soundDelay = 0
    }

    private let state = OSAllocatedUnfairLock(initialState: State())
    private let session: URLSession
    private let queue = DispatchQueue(label: "movix.local-proxy")
    private let log = Logger(subsystem: "com.movix.tvos", category: "proxy")

    /// `session` : requêtes amont (injectable pour les tests).
    init(session: URLSession? = nil) {
        self.session = session ?? LocalProxy.makeUpstreamSession()
    }

    /// Session amont dédiée : sans cache, cookies à elle seule, sans en-têtes ajoutés.
    static func makeUpstreamSession() -> URLSession {
        let config = URLSessionConfiguration.ephemeral
        config.urlCache = nil
        config.requestCachePolicy = .reloadIgnoringLocalAndRemoteCacheData
        config.timeoutIntervalForRequest = 30
        config.httpMaximumConnectionsPerHost = 6
        return URLSession(configuration: config)
    }

    /// Adresse locale à donner à AVPlayer pour lire `url` avec ces en-têtes
    /// (et les règles par hôte). Démarre le relais au premier appel, ou après
    /// une coupure (retour d'arrière-plan).
    func url(for url: URL, headers: [String: String]) async throws -> URL {
        let port = try await start()
        let token = Self.randomToken()
        state.withLock { s in
            s.sessions[token] = headers
            s.order.append(token)
            while s.order.count > Self.maxSessions { s.sessions[s.order.removeFirst()] = nil }
        }
        let name = Self.safeName(url.lastPathComponent, fallback: "media")
        return Self.localURL(port: port, token: token, link: ProxyLink(url: url, kind: .auto, range: nil, fallbackExtension: ""), name: name)
    }

    /// La même pour une chaîne qu'AVPlayer refuse, ou dont il ne sort que le son : HEVC
    /// remballé (`HevcFragments`), horloge du son refaite (`AacSound`), image de départ ajoutée (`StartFrame`).
    /// `soundDelay` : décalage du son, en secondes.
    func repairedURL(for url: URL, headers: [String: String], soundDelay: Double = 0) async throws -> URL {
        let local = try await self.url(for: url, headers: headers)
        if let token = Self.parse(path: local.path(percentEncoded: true))?.token {
            state.withLock { s in
                for old in s.repairs.keys where s.sessions[old] == nil { s.repairs[old] = nil }
                s.repairs[token] = Repair(soundDelay: Int(soundDelay * 90_000))
            }
        }
        return local
    }

    /// Le son de ce flux réparé a dû être recalé au jugé : il ne suit sans doute pas l'image.
    func lostSync(_ local: URL) -> Bool {
        guard let token = Self.parse(path: local.path(percentEncoded: true))?.token else { return false }
        return state.withLock { $0.repairs[token]?.soundEnd != nil }
    }

    private func repaired(_ segment: Data, route: Route) -> Data {
        guard let repair = state.withLock({ $0.repairs[route.token] }) else { return segment }
        guard var stream = TransportStream(segment) else { return segment }
        if repair.initialization != nil, var fragments = HevcFragments(stream) {
            if repair.silent { fragments.mute() }
            let end = fragments.alignSound(after: repair.soundEnd)
            if let end { state.withLock { $0.repairs[route.token]?.soundEnd = end } }
            return fragments.fragment(soundDelay: repair.soundDelay)
        }
        var out = segment
        if let video = stream.track(0x1B), let image = stream.units(video, limit: 1).first, let audio = stream.track(0x0F),
           var sound = AacSound(stream.units(audio)), sound.align(on: image.shown, after: repair.soundEnd) {
            let end = sound.end
            state.withLock { $0.repairs[route.token]?.soundEnd = end }
            sound.write(into: &stream)
            out = Data(stream.bytes)
        }
        if repair.soundDelay != 0 {
            stream.delaySound(by: repair.soundDelay)
            out = Data(stream.bytes)
        }
        // L'image de départ ne va que dans le premier segment lu ; redemandé, il la garde.
        guard repair.started == nil || repair.started == route.link.url else { return out }
        state.withLock { $0.repairs[route.token]?.started = route.link.url }
        return StartFrame.insert(into: out) ?? out
    }

    /// Premier manifeste d'un flux à réparer : le début d'un segment dit s'il est en HEVC.
    private func probe(_ playlist: Data, base: URL, route: Route, headers: [String: String]) async {
        guard state.withLock({ $0.repairs[route.token]?.probed == false }) else { return }
        let text = String(decoding: playlist, as: UTF8.self)
        guard text.contains("#EXTINF"), !text.contains("#EXT-X-MAP"),
              let line = text.split(whereSeparator: \.isNewline).last(where: { !$0.hasPrefix("#") }),
              let url = URL(string: line.trimmingCharacters(in: .whitespaces), relativeTo: base)?.absoluteURL,
              let (data, response) = try? await fetch(url, headers: headers, range: ByteRange(offset: 0, length: 3 << 20)),
              (200..<300).contains(response.statusCode) else { return }
        var fragments = TransportStream(data).flatMap(HevcFragments.init)
        // Le son peut n'arriver qu'après ce début : le segment entier tranche.
        if fragments?.missesSound == true, let (whole, response) = try? await fetch(url, headers: headers, range: nil), response.statusCode == 200 {
            fragments = TransportStream(whole).flatMap(HevcFragments.init) ?? fragments
        }
        let initialization = fragments?.initialization(), silent = fragments?.missesSound == true
        state.withLock {
            $0.repairs[route.token]?.silent = silent
            $0.repairs[route.token]?.probed = true
            $0.repairs[route.token]?.initialization = initialization
        }
    }

    /// Arrête le relais (tests) ; il redémarre au prochain `url(for:headers:)`.
    func stop() {
        let listener = state.withLock { s -> NWListener? in
            defer { s.listener = nil; s.port = nil; s.starting = nil }
            return s.listener
        }
        listener?.cancel()
    }

    // MARK: Écoute

    private func start() async throws -> UInt16 {
        let task: Task<UInt16, Error> = state.withLock { s in
            if let port = s.port { return Task { port } }
            if let starting = s.starting { return starting }
            let starting = Task { try await self.listen() }
            s.starting = starting
            return starting
        }
        do {
            let port = try await task.value
            state.withLock { $0.starting = nil }
            return port
        } catch {
            state.withLock { $0.starting = nil }
            throw error
        }
    }

    private func listen() async throws -> UInt16 {
        let params = NWParameters.tcp
        params.requiredLocalEndpoint = .hostPort(host: .ipv4(.loopback), port: .any)
        params.allowLocalEndpointReuse = true
        let listener = try NWListener(using: params)
        listener.newConnectionHandler = { [weak self] connection in self?.accept(connection) }
        let port: UInt16 = try await withCheckedThrowingContinuation { continuation in
            let resumed = OSAllocatedUnfairLock(initialState: false)
            listener.stateUpdateHandler = { [weak self, weak listener] newState in
                switch newState {
                case .ready:
                    if resumed.withLock({ let was = $0; $0 = true; return !was }) {
                        if let port = listener?.port?.rawValue { continuation.resume(returning: port) } else {
                            continuation.resume(throwing: LocalProxyError.listenerFailed)
                        }
                    }
                case .failed, .cancelled:
                    if resumed.withLock({ let was = $0; $0 = true; return !was }) {
                        continuation.resume(throwing: LocalProxyError.listenerFailed)
                    }
                    // Coupé (arrière-plan, réseau) : le prochain appel relance l'écoute.
                    let current = listener
                    self?.state.withLock { s in
                        if s.listener === current { s.listener = nil; s.port = nil }
                    }
                    current?.cancel()
                default:
                    break
                }
            }
            listener.start(queue: queue)
        }
        state.withLock { s in
            s.listener = listener
            s.port = port
        }
        log.info("relais local sur le port \(port)")
        return port
    }

    private func accept(_ connection: NWConnection) {
        let client = ProxyConnection(connection: connection, queue: queue)
        client.start { [weak self] request in
            guard let self else { return }
            await self.handle(request, client: client)
        }
    }

    // MARK: Requêtes

    private func handle(_ request: ProxyRequest, client: ProxyConnection) async {
        guard request.method == "GET" || request.method == "HEAD",
              let route = Self.parse(path: request.path),
              let headers = state.withLock({ $0.sessions[route.token] }) else {
            await client.respond(status: 404, headers: [:], body: Data(), headOnly: false)
            return
        }
        let port = state.withLock { $0.port } ?? 0
        let headOnly = request.method == "HEAD"
        do {
            switch route.link.kind {
            case .auto:
                try await serveAuto(route, headers: headers, port: port, request: request, client: client)
            case .playlist:
                let (data, response) = try await fetch(route.link.url, headers: headers, range: nil)
                guard (200..<300).contains(response.statusCode) else {
                    return await client.respond(status: response.statusCode, headers: [:], body: Data(), headOnly: headOnly)
                }
                let rewritten = if Self.sniffContentType(data, upstream: nil) == "text/vtt" {
                    wrapSubtitles(data, route: route, port: port)
                } else {
                    await rewrite(data, base: response.url ?? route.link.url, route: route, headers: headers, port: port)
                }
                await serveBuffered(rewritten, contentType: "application/vnd.apple.mpegurl", request: request, client: client)
            case .segment:
                let (data, response) = try await fetch(route.link.url, headers: headers, range: route.link.range)
                guard (200..<300).contains(response.statusCode) else {
                    return await client.respond(status: response.statusCode, headers: [:], body: Data(), headOnly: headOnly)
                }
                let cleaned = repaired(Self.cleanSegment(data, status: response.statusCode, range: route.link.range), route: route)
                let type = Self.sniffContentType(cleaned, upstream: response.value(forHTTPHeaderField: "Content-Type"))
                await serveBuffered(cleaned, contentType: type, request: request, client: client)
            case .initialization:
                guard let data = state.withLock({ $0.repairs[route.token]?.initialization }) else {
                    return await client.respond(status: 404, headers: [:], body: Data(), headOnly: headOnly)
                }
                await serveBuffered(data, contentType: "video/mp4", request: request, client: client)
            case .resource:
                let (data, response) = try await fetch(route.link.url, headers: headers, range: route.link.range)
                guard (200..<300).contains(response.statusCode) else {
                    return await client.respond(status: response.statusCode, headers: [:], body: Data(), headOnly: headOnly)
                }
                let type = response.value(forHTTPHeaderField: "Content-Type") ?? "application/octet-stream"
                await serveBuffered(data, contentType: type, request: request, client: client)
            }
        } catch is CancellationError {
            client.close()
        } catch {
            log.warning("relais : \(error.localizedDescription, privacy: .public)")
            await client.respond(status: 502, headers: [:], body: Data(), headOnly: headOnly)
        }
    }

    /// Adresse donnée au lecteur : un manifeste est réécrit, le reste passe en flux.
    private func serveAuto(_ route: Route, headers: [String: String], port: UInt16, request: ProxyRequest,
                           client: ProxyConnection) async throws {
        let upstream = route.link.url
        let (bytes, response) = try await session.bytes(for: upstreamRequest(upstream, headers: headers, rangeHeader: request.range))
        guard let http = response as? HTTPURLResponse else { throw URLError(.badServerResponse) }
        let type = http.value(forHTTPHeaderField: "Content-Type")
        let base = http.url ?? upstream
        var iterator = bytes.makeAsyncIterator()
        var prefix: [UInt8] = []
        var playlist = HlsRewriter.looksLikePlaylist(contentType: type, url: base, prefix: nil)
        if !playlist, http.statusCode == 200, !Self.isMediaType(type) {
            // Type flou (texte, octets) : le début dit si c'est un manifeste.
            while prefix.count < 16, let byte = try await iterator.next() { prefix.append(byte) }
            playlist = HlsRewriter.startsWithExtM3U(Data(prefix))
        }
        if playlist {
            guard http.statusCode == 200 else {
                // Morceau d'un manifeste (Range d'AVPlayer) ou erreur : on le recharge entier.
                bytes.task.cancel()
                return try await servePlaylist(upstream, headers: headers, route: route, port: port, request: request, client: client)
            }
            var all = prefix
            while let byte = try await iterator.next() {
                all.append(byte)
                if all.count > Self.maxBufferedBytes { throw URLError(.dataLengthExceedsMaximum) }
            }
            let rewritten = await rewrite(Data(all), base: base, route: route, headers: headers, port: port)
            return await serveBuffered(rewritten, contentType: "application/vnd.apple.mpegurl", request: request, client: client)
        }
        // Fichier : en-têtes de l'amont, puis les octets au fil de l'eau.
        var out: [String: String] = ["Accept-Ranges": http.value(forHTTPHeaderField: "Accept-Ranges") ?? "bytes"]
        for name in ["Content-Type", "Content-Range", "ETag", "Last-Modified"] {
            if let value = http.value(forHTTPHeaderField: name) { out[name] = value }
        }
        // Corps décodé par URLSession : la longueur annoncée ne vaut plus s'il était compressé.
        if http.value(forHTTPHeaderField: "Content-Encoding") == nil, let length = http.value(forHTTPHeaderField: "Content-Length") {
            out["Content-Length"] = length
        }
        try await client.sendHead(status: http.statusCode, headers: out)
        if request.method == "HEAD" {
            bytes.task.cancel()
            return client.close()
        }
        var buffer = prefix
        buffer.reserveCapacity(64 << 10)
        while let byte = try await iterator.next() {
            buffer.append(byte)
            if buffer.count >= 64 << 10 {
                try await client.send(Data(buffer))
                buffer.removeAll(keepingCapacity: true)
            }
        }
        if !buffer.isEmpty { try await client.send(Data(buffer)) }
        client.close()
    }

    private func servePlaylist(_ upstream: URL, headers: [String: String], route: Route, port: UInt16,
                               request: ProxyRequest, client: ProxyConnection) async throws {
        let (data, response) = try await fetch(upstream, headers: headers, range: nil)
        guard (200..<300).contains(response.statusCode) else {
            return await client.respond(status: response.statusCode, headers: [:], body: Data(), headOnly: request.method == "HEAD")
        }
        let rewritten = await rewrite(data, base: response.url ?? upstream, route: route, headers: headers, port: port)
        await serveBuffered(rewritten, contentType: "application/vnd.apple.mpegurl", request: request, client: client)
    }

    private func rewrite(_ data: Data, base: URL, route: Route, headers: [String: String], port: UInt16) async -> Data {
        await probe(data, base: base, route: route, headers: headers)
        let repair = state.withLock { $0.repairs[route.token] }
        let repackaged = repair?.initialization != nil
        let text = String(decoding: data, as: UTF8.self)
        var out = HlsRewriter.rewrite(text, base: base) { link in
            Self.localURL(port: port, token: route.token, link: link,
                          name: repackaged && link.kind == .segment ? "seg.m4s" : Self.name(for: link)).absoluteString
        }
        if repackaged {
            // Toujours la même adresse : AVPlayer ne recharge pas l'en-tête à chaque relecture de la liste.
            let link = ProxyLink(url: route.link.url, kind: .initialization, range: nil, fallbackExtension: "")
            out = HlsRewriter.addInitialization(Self.localURL(port: port, token: route.token, link: link, name: "init.mp4").absoluteString, to: out)
        }
        if let repair, repair.soundDelay != 0 { out = HlsRewriter.startEarly(out) }
        return Data(out.utf8)
    }

    /// Piste de sous-titres donnée sans playlist (Bravo) : AVPlayer refuserait tout le flux.
    private func wrapSubtitles(_ data: Data, route: Route, port: UInt16) -> Data {
        let link = ProxyLink(url: route.link.url, kind: .segment, range: nil, fallbackExtension: "vtt")
        let file = Self.localURL(port: port, token: route.token, link: link, name: Self.name(for: link)).absoluteString
        let end = Subtitles.parse(Subtitles.decode(data)).map(\.end).max() ?? 1
        return Data(HlsRewriter.playlist(duration: end, file: file).utf8)
    }

    /// Sert une ressource chargée en entier, avec la plage demandée par AVPlayer.
    private func serveBuffered(_ data: Data, contentType: String, request: ProxyRequest, client: ProxyConnection) async {
        var headers = ["Content-Type": contentType, "Accept-Ranges": "bytes"]
        let total = data.count
        guard let rangeHeader = request.range else {
            headers["Content-Length"] = String(total)
            return await client.respond(status: 200, headers: headers, body: data, headOnly: request.method == "HEAD")
        }
        guard let range = Self.parseRangeHeader(rangeHeader, total: total) else {
            headers["Content-Range"] = "bytes */\(total)"
            headers["Content-Length"] = "0"
            return await client.respond(status: 416, headers: headers, body: Data(), headOnly: request.method == "HEAD")
        }
        let slice = data.subdata(in: data.startIndex + range.lowerBound..<data.startIndex + range.upperBound + 1)
        headers["Content-Range"] = "bytes \(range.lowerBound)-\(range.upperBound)/\(total)"
        headers["Content-Length"] = String(slice.count)
        await client.respond(status: 206, headers: headers, body: slice, headOnly: request.method == "HEAD")
    }

    private func fetch(_ url: URL, headers: [String: String], range: ByteRange?) async throws -> (Data, HTTPURLResponse) {
        let rangeHeader = range.map { "bytes=\($0.offset)-\($0.lastByte)" }
        let (data, response) = try await session.data(for: upstreamRequest(url, headers: headers, rangeHeader: rangeHeader))
        guard let http = response as? HTTPURLResponse else { throw URLError(.badServerResponse) }
        guard data.count <= Self.maxBufferedBytes else { throw URLError(.dataLengthExceedsMaximum) }
        return (data, http)
    }

    private func upstreamRequest(_ url: URL, headers: [String: String], rangeHeader: String?) -> URLRequest {
        var request = URLRequest(url: url)
        request.cachePolicy = .reloadIgnoringLocalAndRemoteCacheData
        for (name, value) in ProxyHeaders.apply(url.absoluteString, headers) {
            request.setValue(value, forHTTPHeaderField: name)
        }
        if let rangeHeader { request.setValue(rangeHeader, forHTTPHeaderField: "Range") }
        return request
    }

    // MARK: Règles pures (testées)

    struct Route: Sendable {
        var token: String
        var link: ProxyLink
    }

    static func localURL(port: UInt16, token: String, link: ProxyLink, name: String) -> URL {
        let range = link.range.map { "\($0.offset)-\($0.length)" } ?? "-"
        let encoded = base64url(Data(link.url.absoluteString.utf8))
        return URL(string: "http://127.0.0.1:\(port)/\(token)/\(link.kind.rawValue)/\(range)/\(encoded)/\(name)")!
    }

    static func parse(path: String) -> Route? {
        let clean = path.prefix { $0 != "?" && $0 != "#" }
        let parts = clean.split(separator: "/", omittingEmptySubsequences: false)
        guard parts.count == 6, parts[0].isEmpty, !parts[1].isEmpty,
              let kind = ProxyKind(rawValue: String(parts[2])),
              let data = fromBase64url(String(parts[4])),
              let url = URL(string: String(decoding: data, as: UTF8.self)),
              let scheme = url.scheme?.lowercased(), scheme == "http" || scheme == "https" else { return nil }
        var range: ByteRange?
        if parts[3] != "-" {
            let bounds = parts[3].split(separator: "-")
            guard bounds.count == 2, let offset = Int(bounds[0]), let length = Int(bounds[1]),
                  offset >= 0, length > 0 else { return nil }
            range = ByteRange(offset: offset, length: length)
        }
        return Route(token: String(parts[1]), link: ProxyLink(url: url, kind: kind, range: range, fallbackExtension: ""))
    }

    /// Nom de fichier de l'adresse locale : AVPlayer s'en sert comme indice de type.
    static func name(for link: ProxyLink) -> String {
        switch link.kind {
        case .playlist: return "index.m3u8"
        case .initialization: return "init.mp4"
        case .resource: return safeName(link.url.lastPathComponent, fallback: "data")
        case .auto: return safeName(link.url.lastPathComponent, fallback: "media")
        case .segment:
            let known: Set<String> = ["ts", "m4s", "mp4", "m4a", "m4v", "aac", "mp3", "vtt", "webvtt", "cmfv", "cmfa", "ac3", "ec3"]
            let ext = link.url.pathExtension.lowercased()
            return "seg." + (known.contains(ext) ? ext : link.fallbackExtension)
        }
    }

    static func safeName(_ raw: String, fallback: String) -> String {
        let allowed = CharacterSet.alphanumerics.union(CharacterSet(charactersIn: "._-"))
        let cleaned = String(String.UnicodeScalarView(raw.unicodeScalars.filter { allowed.contains($0) && $0.isASCII }))
        return cleaned.isEmpty || cleaned == "." || cleaned == ".." ? fallback : String(cleaned.prefix(80))
    }

    /// Segment débarrassé de ses enveloppes. Un amont qui ignore `Range` et
    /// rend tout le fichier est découpé ici.
    static func cleanSegment(_ data: Data, status: Int, range: ByteRange?) -> Data {
        var bytes = data
        if let range, status == 200, data.count > range.offset {
            bytes = data.subdata(in: data.startIndex + range.offset..<data.startIndex + min(data.count, range.offset + range.length))
        }
        if range == nil || range?.offset == 0 { bytes = PngWrappedMpegTs.unwrap(bytes) }
        return VodixBlocks.filter(bytes, rangeOffset: range?.offset, rangeLength: range?.length)
    }

    /// Type d'un segment d'après ses premiers octets ; celui de l'amont s'il ne dit rien
    /// (une image JPEG ou PNG n'est jamais annoncée telle quelle à AVPlayer).
    static func sniffContentType(_ data: Data, upstream: String?) -> String {
        let head = [UInt8](data.prefix(12))
        if head.first == 0x47 { return "video/mp2t" }
        if head.count >= 8 {
            let box = String(decoding: head[4..<8], as: UTF8.self)
            if ["ftyp", "styp", "moof", "sidx", "moov", "mdat", "free"].contains(box) { return "video/mp4" }
        }
        let text = head.starts(with: [0xef, 0xbb, 0xbf]) ? Array(head.dropFirst(3)) : head
        if text.starts(with: Array("WEBVTT".utf8)) { return "text/vtt" }
        if head.starts(with: Array("ID3".utf8)) || (head.count >= 2 && head[0] == 0xff && head[1] & 0xf6 == 0xf0) { return "audio/aac" }
        if let upstream, !upstream.lowercased().hasPrefix("image/") { return upstream }
        return "application/octet-stream"
    }

    static func isMediaType(_ type: String?) -> Bool {
        guard let type = type?.lowercased() else { return false }
        return type.hasPrefix("video/") || type.hasPrefix("audio/")
    }

    /// `bytes=a-b`, `bytes=a-`, `bytes=-n` → plage incluse ; `nil` si impossible à servir.
    static func parseRangeHeader(_ header: String, total: Int) -> ClosedRange<Int>? {
        let value = header.trimmingCharacters(in: .whitespaces)
        guard value.lowercased().hasPrefix("bytes="), total > 0 else { return nil }
        let spec = value.dropFirst("bytes=".count).split(separator: ",").first.map(String.init) ?? ""
        let bounds = spec.split(separator: "-", maxSplits: 1, omittingEmptySubsequences: false).map {
            $0.trimmingCharacters(in: .whitespaces)
        }
        guard bounds.count == 2 else { return nil }
        if bounds[0].isEmpty {
            guard let suffix = Int(bounds[1]), suffix > 0 else { return nil }
            return max(0, total - suffix)...(total - 1)
        }
        guard let start = Int(bounds[0]), start < total else { return nil }
        let end = bounds[1].isEmpty ? total - 1 : min(Int(bounds[1]) ?? -1, total - 1)
        return end >= start ? start...end : nil
    }

    static func randomToken() -> String {
        var bytes = [UInt8](repeating: 0, count: 16)
        for i in bytes.indices { bytes[i] = UInt8.random(in: 0...255) }
        return bytes.map { String(format: "%02x", $0) }.joined()
    }

    static func base64url(_ data: Data) -> String {
        data.base64EncodedString()
            .replacingOccurrences(of: "+", with: "-")
            .replacingOccurrences(of: "/", with: "_")
            .replacingOccurrences(of: "=", with: "")
    }

    static func fromBase64url(_ text: String) -> Data? {
        var base = text.replacingOccurrences(of: "-", with: "+").replacingOccurrences(of: "_", with: "/")
        while base.count % 4 != 0 { base += "=" }
        return Data(base64Encoded: base)
    }
}

// MARK: - Connexion

/// Requête lue sur une connexion locale.
nonisolated struct ProxyRequest: Sendable {
    var method: String
    var path: String
    var headers: [String: String]

    var range: String? { headers["range"] }

    /// En-tête de requête HTTP/1.1 complet (jusqu'à la ligne vide incluse).
    static func parse(_ head: Data) -> ProxyRequest? {
        let text = String(decoding: head, as: UTF8.self)
        var lines = text.components(separatedBy: "\r\n")
        guard !lines.isEmpty else { return nil }
        let first = lines.removeFirst().split(separator: " ")
        guard first.count >= 2 else { return nil }
        var headers: [String: String] = [:]
        for line in lines {
            guard let colon = line.firstIndex(of: ":") else { continue }
            let name = line[..<colon].trimmingCharacters(in: .whitespaces).lowercased()
            headers[name] = line[line.index(after: colon)...].trimmingCharacters(in: .whitespaces)
        }
        return ProxyRequest(method: String(first[0]).uppercased(), path: String(first[1]), headers: headers)
    }
}

/// Une connexion d'AVPlayer : lecture de l'en-tête, réponse, fermeture.
/// La tâche de la requête est annulée si AVPlayer ferme la connexion avant.
nonisolated final class ProxyConnection: Sendable {
    private let connection: NWConnection
    private let queue: DispatchQueue
    private let work = OSAllocatedUnfairLock<Task<Void, Never>?>(initialState: nil)
    private let closed = OSAllocatedUnfairLock(initialState: false)

    static let maxHeadBytes = 32 << 10

    init(connection: NWConnection, queue: DispatchQueue) {
        self.connection = connection
        self.queue = queue
    }

    func start(handler: @escaping @Sendable (ProxyRequest) async -> Void) {
        connection.stateUpdateHandler = { [weak self] state in
            switch state {
            case .failed, .cancelled: self?.close()
            default: break
            }
        }
        connection.start(queue: queue)
        readHead(Data()) { [weak self] head in
            guard let self else { return }
            guard let head, let request = ProxyRequest.parse(head) else { return self.close() }
            let task = Task { await handler(request) }
            self.work.withLock { $0 = task }
            if self.closed.withLock({ $0 }) { task.cancel() }
            self.watchForClose()
        }
    }

    private func readHead(_ buffer: Data, completion: @escaping @Sendable (Data?) -> Void) {
        connection.receive(minimumIncompleteLength: 1, maximumLength: 16 << 10) { [weak self] data, _, isComplete, error in
            guard let self else { return completion(nil) }
            var buffer = buffer
            if let data { buffer.append(data) }
            if let end = buffer.range(of: Data("\r\n\r\n".utf8)) {
                return completion(buffer.subdata(in: buffer.startIndex..<end.upperBound))
            }
            if error != nil || isComplete || buffer.count > Self.maxHeadBytes { return completion(nil) }
            self.readHead(buffer, completion: completion)
        }
    }

    /// AVPlayer coupe (saut, changement de qualité) : la requête amont s'arrête.
    private func watchForClose() {
        connection.receive(minimumIncompleteLength: 1, maximumLength: 4096) { [weak self] _, _, isComplete, error in
            guard let self else { return }
            if error != nil || isComplete { return self.close() }
            self.watchForClose()
        }
    }

    func sendHead(status: Int, headers: [String: String]) async throws {
        var head = "HTTP/1.1 \(status) \(Self.reason(status))\r\n"
        var all = headers
        all["Connection"] = "close"
        all["Cache-Control"] = "no-store"
        for (name, value) in all.sorted(by: { $0.key < $1.key }) { head += "\(name): \(value)\r\n" }
        head += "\r\n"
        try await send(Data(head.utf8))
    }

    func send(_ data: Data) async throws {
        if closed.withLock({ $0 }) { throw CancellationError() }
        try await withCheckedThrowingContinuation { (continuation: CheckedContinuation<Void, Error>) in
            connection.send(content: data, completion: .contentProcessed { error in
                if let error { continuation.resume(throwing: error) } else { continuation.resume() }
            })
        }
    }

    /// Réponse complète, puis fermeture.
    func respond(status: Int, headers: [String: String], body: Data, headOnly: Bool) async {
        var all = headers
        if all["Content-Length"] == nil { all["Content-Length"] = String(body.count) }
        do {
            try await sendHead(status: status, headers: all)
            if !headOnly, !body.isEmpty { try await send(body) }
        } catch {}
        close()
    }

    /// Ferme la connexion (après envoi complet : fermeture propre) et annule la requête en cours.
    func close() {
        let first = closed.withLock { was -> Bool in
            defer { was = true }
            return !was
        }
        guard first else { return }
        work.withLock { $0 }?.cancel()
        connection.send(content: nil, contentContext: .finalMessage, isComplete: true, completion: .contentProcessed { [connection] _ in
            connection.cancel()
        })
    }

    private static func reason(_ status: Int) -> String {
        switch status {
        case 200: "OK"
        case 206: "Partial Content"
        case 404: "Not Found"
        case 416: "Range Not Satisfiable"
        case 502: "Bad Gateway"
        default: HTTPURLResponse.localizedString(forStatusCode: status).capitalized
        }
    }
}
