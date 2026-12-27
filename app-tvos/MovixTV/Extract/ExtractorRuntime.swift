import Foundation
import JavaScriptCore
import os

/// Les trois scripts de l'extraction : polyfills navigateur, hôte Greasemonkey
/// (repris tels quels d'`app-tv/extractor`) et userscript Movix.
nonisolated struct ExtractScripts: Sendable {
    var polyfills: String
    var host: String
    var userscript: String

    /// Scripts embarqués dans l'appli (`Resources/Extract`, recopiés par
    /// `scripts/sync-extract.sh`) ; `nil` s'il en manque un.
    static func bundled(_ bundle: Bundle = .main) -> ExtractScripts? {
        // À la racine du paquet de l'appli (dossier synchronisé aplati), ou dans `Extract/`.
        func read(_ name: String) -> String? {
            (bundle.url(forResource: name, withExtension: "js") ?? bundle.url(forResource: name, withExtension: "js", subdirectory: "Extract"))
                .flatMap { try? String(contentsOf: $0, encoding: .utf8) }
        }
        guard let polyfills = read("polyfills"), let host = read("host"), let userscript = read("movix.user") else { return nil }
        return ExtractScripts(polyfills: polyfills, host: host, userscript: userscript)
    }
}

/// Le userscript Movix dans JavaScriptCore, sans WebView. Port
/// d'`ExtractorRuntime.kt` d'Android TV (QuickJS là-bas).
///
/// Boucle d'événements pilotée par Swift : minuteurs et requêtes réseau sont
/// des fonctions natives synchrones qui rendent la main tout de suite ;
/// Swift rappelle le JS quand c'est prêt (`__movixFireTimer`,
/// `__movixOnResponse`). Aucune évaluation n'attend donc une tâche longue,
/// et un minuteur oublié ou une promesse rejetée sans gestionnaire ne bloque
/// rien.
///
/// Tout le JS tourne sur une file série (`queue`) : JavaScriptCore n'y est
/// jamais touché ailleurs, et l'état du runtime non plus. Le réseau tourne
/// hors de la file. Le contexte se crée à la première extraction et se ferme
/// après `idleClose` sans usage.
nonisolated final class ExtractorRuntime: @unchecked Sendable {
    static let defaultTimeout: Duration = .seconds(25)

    /// Runtime de l'appli : réseau URLSession avec l'identité Chrome des
    /// lecteurs, scripts embarqués.
    static let shared = ExtractorRuntime()

    typealias Log = @Sendable (_ level: String, _ message: String) -> Void

    private enum Outcome: Sendable {
        case done(String)
        case timeout
        case unavailable
        case cancelled
    }

    private struct RequestTimeout: Error, LocalizedError {
        var errorDescription: String? { "timeout" }
    }

    private struct Timer {
        var due: UInt64
        var order: Int64
        var id: Int64
    }

    private let http: HttpBridge
    private let scripts: @Sendable () -> ExtractScripts?
    private let userAgent: String
    private let idleClose: Duration
    private let log: Log
    private let queue = DispatchQueue(label: "com.movix.tvos.extract", qos: .userInitiated)
    private let ids = OSAllocatedUnfairLock(initialState: Int64(0))

    // Tout ce qui suit n'est lu et écrit que sur `queue`.
    private var context: JSContext?
    /// Change à chaque fermeture : les réponses d'un ancien contexte sont ignorées.
    private var generation = 0
    private var timers: [Timer] = []
    private var timerOrder: Int64 = 0
    private var timerSource: DispatchSourceTimer?
    private var requests: [Int64: Task<Void, Never>] = [:]
    private var responses: [Int64: Result<BridgeResponse, Error>] = [:]
    private var pending: [Int64: CheckedContinuation<Outcome, Never>] = [:]
    private var sandboxes: [Int64: JSContext] = [:]
    private var sandboxSeq: Int64 = 0
    /// Bacs à sable abandonnés dont le script tourne encore.
    private var stuckSandboxes: Set<Int64> = []
    private var active = 0
    private var idleWork: DispatchWorkItem?

    init(
        http: HttpBridge = URLSessionBridge(defaultHeaders: URLSessionBridge.movixHeaders),
        scripts: @escaping @Sendable () -> ExtractScripts? = { ExtractScripts.bundled() },
        userAgent: String = ProxyHeaders.signedUserAgent,
        idleClose: Duration = .seconds(120),
        log: @escaping Log = ExtractorRuntime.systemLog
    ) {
        self.http = http
        self.scripts = scripts
        self.userAgent = userAgent
        self.idleClose = idleClose
        self.log = log
    }

    static let systemLog: Log = { level, message in
        let logger = Logger(subsystem: "com.movix.tvos", category: "extract")
        switch level {
        case "error": logger.error("\(message, privacy: .public)")
        case "warn": logger.warning("\(message, privacy: .public)")
        case "info": logger.info("\(message, privacy: .public)")
        default: logger.debug("\(message, privacy: .public)")
        }
    }

    // MARK: API

    /// Prépare le runtime à l'avance (dès qu'une extraction est probable) :
    /// le chargement du userscript prend quelques dixièmes de seconde.
    func warmUp() async {
        await withCheckedContinuation { (done: CheckedContinuation<Void, Never>) in
            queue.async {
                self.begin()
                _ = self.ensureStarted()
                self.end()
                done.resume()
            }
        }
    }

    /// Chargé et prêt (pour mesurer).
    var isRunning: Bool {
        queue.sync { context != nil }
    }

    /// Flux du lecteur `embedUrl`, extrait par le userscript. Ne lève jamais :
    /// l'échec est dans `Extraction.error` (`timeout`, `runtime_unavailable`,
    /// `cancelled`, ou l'erreur du userscript).
    func extract(embedUrl: String, timeout: Duration = ExtractorRuntime.defaultTimeout) async -> Extraction {
        let clock = ContinuousClock()
        let started = clock.now
        let id = ids.withLock { value -> Int64 in value += 1; return value }
        let outcome = await withTaskCancellationHandler {
            await withCheckedContinuation { (continuation: CheckedContinuation<Outcome, Never>) in
                queue.async { self.startExtraction(id, embedUrl: embedUrl, timeout: timeout, continuation) }
            }
        } onCancel: {
            queue.async { self.settle(id, .cancelled) }
        }
        let elapsed = clock.now - started
        switch outcome {
        case .done(let raw): return Self.parseExtraction(embedUrl, raw, elapsed)
        case .timeout: return Extraction(embedUrl: embedUrl, url: nil, error: "timeout", elapsed: elapsed)
        case .unavailable: return Extraction(embedUrl: embedUrl, url: nil, error: "runtime_unavailable", elapsed: elapsed)
        case .cancelled: return Extraction(embedUrl: embedUrl, url: nil, error: "cancelled", elapsed: elapsed)
        }
    }

    /// Type d'hébergeur que le userscript reconnaît pour chaque lien
    /// (« voe », « uqload »…) ; les liens qu'il ne sait pas extraire sont
    /// absents. Même règle que l'extraction (`detectEmbedType`), sans copie à
    /// tenir à jour. `nil` si le runtime ne démarre pas.
    func embedTypes(_ urls: [String]) async -> [String: String]? {
        guard !urls.isEmpty else { return [:] }
        guard let list = Self.jsonText(urls) else { return nil }
        let raw: String? = await withCheckedContinuation { continuation in
            queue.async {
                self.begin()
                defer { self.end() }
                guard let ctx = self.ensureStarted() else { continuation.resume(returning: nil); return }
                let code = "JSON.stringify((\(list)).map(function (u) { try { return globalThis.MovixExtractors.detectEmbedType(u) || null } catch (e) { return null } }))"
                let value = ctx.evaluateScript(code, withSourceURL: URL(string: "embed-types.js"))
                if let error = ctx.exception {
                    ctx.exception = nil
                    self.log("warn", "types d'hébergeur illisibles : \(String(describing: error.toString()).prefix(200))")
                    continuation.resume(returning: nil)
                    return
                }
                continuation.resume(returning: value?.isString == true ? value?.toString() : nil)
            }
        }
        guard let raw, let types = (try? JSONSerialization.jsonObject(with: Data(raw.utf8))) as? [Any] else { return nil }
        var out: [String: String] = [:]
        for (index, url) in urls.enumerated() where index < types.count {
            if let type = types[index] as? String, !type.isEmpty { out[url] = type }
        }
        return out
    }

    /// Ferme le runtime tout de suite (tests) ; il redémarre à la prochaine extraction.
    func close() async {
        await withCheckedContinuation { (done: CheckedContinuation<Void, Never>) in
            queue.async {
                self.shutdown()
                done.resume()
            }
        }
    }

    // MARK: Cycle de vie (sur `queue`)

    private func begin() {
        active += 1
        idleWork?.cancel()
        idleWork = nil
    }

    private func end() {
        active -= 1
        if active == 0 { scheduleIdleClose() }
    }

    private func scheduleIdleClose() {
        idleWork?.cancel()
        let work = DispatchWorkItem { [weak self] in
            guard let self, self.active == 0 else { return }
            self.shutdown()
        }
        idleWork = work
        queue.asyncAfter(deadline: .now() + Self.seconds(idleClose), execute: work)
    }

    private func startExtraction(_ id: Int64, embedUrl: String, timeout: Duration, _ continuation: CheckedContinuation<Outcome, Never>) {
        begin()
        guard let ctx = ensureStarted(), let url = Self.jsonText(embedUrl) else {
            end()
            continuation.resume(returning: .unavailable)
            return
        }
        pending[id] = continuation
        queue.asyncAfter(deadline: .now() + Self.seconds(timeout)) { [weak self] in self?.settle(id, .timeout) }
        evaluate(ctx, "__movixExtract(\(id), \(url))")
    }

    /// Fin d'une extraction (résultat, délai, annulation) : une seule fois par id.
    private func settle(_ id: Int64, _ outcome: Outcome) {
        guard let continuation = pending.removeValue(forKey: id) else { return }
        continuation.resume(returning: outcome)
        end()
    }

    private func ensureStarted() -> JSContext? {
        if let context { return context }
        let clock = ContinuousClock()
        let started = clock.now
        guard let scripts = scripts() else {
            log("error", "scripts d'extraction absents de l'appli")
            return nil
        }
        guard let ctx = JSContext(virtualMachine: JSVirtualMachine()) else {
            log("error", "JavaScriptCore indisponible")
            return nil
        }
        ctx.name = "Movix extraction"
        ctx.exceptionHandler = { context, exception in context?.exception = exception }
        // Posé avant le chargement : les minuteurs et requêtes lancés par les
        // scripts eux-mêmes doivent pouvoir aboutir.
        context = ctx
        defineNatives(ctx)
        evaluate(ctx, scripts.polyfills, "polyfills.js")
        evaluate(ctx, scripts.host, "host.js")
        let patched = UserscriptPatcher.apply(scripts.userscript)
        if !patched.missing.isEmpty { log("warn", "retouches du userscript introuvables : \(patched.missing)") }
        evaluate(ctx, patched.source, "movix.user.js")
        let ready = ctx.evaluateScript("typeof movixExtractM3u8 === 'function'")?.toBool() ?? false
        guard ready else {
            log("error", "userscript non chargé : movixExtractM3u8 absent")
            shutdown()
            return nil
        }
        log("info", "runtime prêt en \(Self.millis(clock.now - started)) ms")
        return ctx
    }

    private func shutdown() {
        generation += 1
        timerSource?.cancel()
        timerSource = nil
        timers.removeAll()
        requests.values.forEach { $0.cancel() }
        requests.removeAll()
        responses.removeAll()
        sandboxes.removeAll()
        for id in Array(pending.keys) { settle(id, .timeout) }
        if context != nil { log("info", "runtime fermé") }
        context = nil
    }

    /// Évalue sur la file du JS. Une exception est journalisée, jamais propagée.
    private func evaluate(_ ctx: JSContext, _ code: String, _ filename: String = "host-call.js") {
        ctx.evaluateScript(code, withSourceURL: URL(string: filename))
        if let error = ctx.exception {
            ctx.exception = nil
            let line = error.objectForKeyedSubscript("line").map { $0.isUndefined ? "" : ":\($0.toInt32())" } ?? ""
            log("debug", "JS (\(filename)\(line)) : \(String(describing: error.toString()).prefix(300))")
        }
    }

    private func callback(_ code: String) {
        guard let ctx = context else { return }
        evaluate(ctx, code)
    }

    // MARK: Minuteurs

    /// Une seule file triée par échéance, comme un navigateur : deux
    /// minuteurs ne se déclenchent jamais dans le désordre.
    private func setTimer(_ id: Int64, ms: Double) {
        timers.removeAll { $0.id == id }
        timerOrder += 1
        let delay = UInt64(max(0, ms.isFinite ? ms : 0) * 1_000_000)
        timers.append(Timer(due: DispatchTime.now().uptimeNanoseconds &+ delay, order: timerOrder, id: id))
        armTimer()
    }

    private func clearTimer(_ id: Int64) {
        timers.removeAll { $0.id == id }
        armTimer()
    }

    private static func before(_ a: Timer, _ b: Timer) -> Bool {
        a.due != b.due ? a.due < b.due : a.order < b.order
    }

    private func armTimer() {
        guard let next = timers.min(by: Self.before) else {
            timerSource?.cancel()
            timerSource = nil
            return
        }
        if timerSource == nil {
            let source = DispatchSource.makeTimerSource(queue: queue)
            source.setEventHandler { [weak self] in self?.fireTimers() }
            source.resume()
            timerSource = source
        }
        timerSource?.schedule(deadline: DispatchTime(uptimeNanoseconds: next.due), leeway: .milliseconds(1))
    }

    private func fireTimers() {
        guard let ctx = context else { return }
        let gen = generation
        while gen == generation {
            let now = DispatchTime.now().uptimeNanoseconds
            guard let due = timers.filter({ $0.due <= now }).min(by: Self.before) else { break }
            timers.removeAll { $0.id == due.id && $0.order == due.order }
            evaluate(ctx, "__movixFireTimer(\(due.id))")
        }
        if gen == generation { armTimer() }
    }

    // MARK: Réseau

    private func startRequest(_ id: Int64, method: String, url: String, headersJSON: String?, text: String?, bytes: Data?, timeoutMs: Double) {
        var headers: [String: String] = [:]
        if let headersJSON, let object = (try? JSONSerialization.jsonObject(with: Data(headersJSON.utf8))) as? [String: Any] {
            for (name, value) in object { headers[name] = (value as? String) ?? "\(value)" }
        }
        let timeout = Duration.milliseconds(timeoutMs > 0 ? timeoutMs : 30_000)
        let request = BridgeRequest(method: method, url: url, headers: headers, body: text.map { Data($0.utf8) } ?? bytes, timeout: timeout)
        let gen = generation
        let http = self.http
        requests[id] = Task.detached { [self] in
            let result: Result<BridgeResponse, Error>
            do { result = .success(try await http.execute(request)) } catch { result = .failure(error) }
            queue.async { self.completeRequest(id, gen, result) }
        }
        queue.asyncAfter(deadline: .now() + Self.seconds(timeout)) { [weak self] in
            guard let self, gen == self.generation, let task = self.requests.removeValue(forKey: id) else { return }
            task.cancel()
            self.responses[id] = .failure(RequestTimeout())
            self.callback("__movixOnResponse(\(id))")
        }
    }

    private func completeRequest(_ id: Int64, _ gen: Int, _ result: Result<BridgeResponse, Error>) {
        // Annulée, abandonnée ou d'un ancien contexte : rien à rendre.
        guard gen == generation, requests.removeValue(forKey: id) != nil else { return }
        responses[id] = result
        callback("__movixOnResponse(\(id))")
    }

    private func responseMeta(_ id: Int64) -> String {
        switch responses[id] {
        case .success(let r):
            var lines = ""
            for header in r.headers { lines += "\(header.name.lowercased()): \(header.value)\r\n" }
            let contentType = r.contentType
            let charset = contentType.flatMap { type in
                type.firstMatch(of: /(?i)charset=([\w-]+)/).map { String($0.1) }
            } ?? "utf-8"
            return Self.jsonText([
                "status": r.status, "statusText": r.statusText, "headers": lines,
                "finalUrl": r.finalUrl, "contentType": contentType ?? "", "charset": charset,
            ] as [String: Any]) ?? "{}"
        case .failure(let error):
            let timeout = error is RequestTimeout
            let message = timeout ? "timeout" : Self.networkMessage(error)
            return Self.jsonText(["error": message, "timeout": timeout] as [String: Any]) ?? "{}"
        case nil:
            return Self.jsonText(["error": "network_error", "timeout": false] as [String: Any]) ?? "{}"
        }
    }

    private static func networkMessage(_ error: Error) -> String {
        if let url = error as? URLError { return "network_error \(url.code.rawValue)" }
        return error.localizedDescription
    }

    // MARK: Bac à sable (Fsvid / Vidzy)

    private func sandboxCreate() -> Int64 {
        sandboxSeq += 1
        // Un script abandonné occupe un cœur jusqu'à sa fin : jamais deux à la fois.
        // Machine virtuelle à part : il ne bloque pas celle du userscript.
        if stuckSandboxes.isEmpty, let sandbox = JSContext(virtualMachine: JSVirtualMachine()) {
            sandbox.exceptionHandler = { context, exception in context?.exception = exception }
            sandboxes[sandboxSeq] = sandbox
        }
        return sandboxSeq
    }

    private func sandboxEval(_ id: Int64, code: String, filename: String, remainingMs: Double) -> String {
        guard let sandbox = sandboxes[id] else { return #"{"ok":false,"error":"closed"}"# }
        let run = SandboxRun(context: sandbox)
        let done = DispatchSemaphore(value: 0)
        // Aucune API publique n'interrompt un script : il tourne sur son propre fil, abandonné au bout du délai.
        let thread = Thread { [self] in
            let result = Self.sandboxResult(run.context, code: code, filename: filename)
            run.result.withLock { $0 = result }
            done.signal()
            queue.async { self.stuckSandboxes.remove(id) }
        }
        thread.qualityOfService = .userInitiated
        thread.start()
        guard done.wait(timeout: .now() + (remainingMs > 0 ? remainingMs / 1000 : 1.5)) == .success else {
            sandboxes[id] = nil
            stuckSandboxes.insert(id)
            return #"{"ok":false,"error":"interrupted"}"#
        }
        return run.result.withLock { $0 }
    }

    private static func sandboxResult(_ sandbox: JSContext, code: String, filename: String) -> String {
        let value = sandbox.evaluateScript(code, withSourceURL: URL(string: filename))
        if let error = sandbox.exception {
            sandbox.exception = nil
            let message = error.toString() ?? "error"
            return jsonText(["ok": false, "error": message.isEmpty ? "error" : message] as [String: Any]) ?? "{}"
        }
        let shown: Any = (value == nil || value!.isUndefined || value!.isNull) ? NSNull() : (value!.toString() ?? "")
        return jsonText(["ok": true, "value": shown] as [String: Any]) ?? "{}"
    }

    // MARK: Fonctions natives

    private func defineNatives(_ ctx: JSContext) {
        let userAgent = self.userAgent
        define(ctx, "__n_log") { [weak self] a, _ in
            self?.log(Self.string(a, 0) ?? "log", Self.string(a, 1) ?? "")
            return nil
        }
        define(ctx, "__n_userAgent") { _, _ in userAgent }

        // Minuteurs
        define(ctx, "__n_setTimer") { [weak self] a, _ in
            self?.setTimer(Self.int(a, 0), ms: Self.number(a, 1) ?? 0)
            return nil
        }
        define(ctx, "__n_clearTimer") { [weak self] a, _ in
            self?.clearTimer(Self.int(a, 0))
            return nil
        }

        // Réseau
        define(ctx, "__n_request") { [weak self] a, _ in
            self?.startRequest(Self.int(a, 0), method: Self.string(a, 1) ?? "GET", url: Self.string(a, 2) ?? "",
                               headersJSON: Self.string(a, 3), text: Self.string(a, 4),
                               bytes: JSBytes.data(Self.arg(a, 5)), timeoutMs: Self.number(a, 6) ?? 30_000)
            return nil
        }
        define(ctx, "__n_abortRequest") { [weak self] a, _ in
            let id = Self.int(a, 0)
            self?.requests.removeValue(forKey: id)?.cancel()
            self?.responses[id] = nil
            return nil
        }
        define(ctx, "__n_dropResponse") { [weak self] a, _ in
            self?.responses[Self.int(a, 0)] = nil
            return nil
        }
        define(ctx, "__n_responseMeta") { [weak self] a, _ in self?.responseMeta(Self.int(a, 0)) }
        define(ctx, "__n_responseBody") { [weak self] a, context in
            let response = self?.responses.removeValue(forKey: Self.int(a, 0))
            let body = (try? response?.get())?.body ?? Data()
            return JSBytes.array(body, in: context)
        }

        // Encodages
        define(ctx, "__n_utf8Encode") { a, context in JSBytes.array(Data((Self.string(a, 0) ?? "").utf8), in: context) }
        define(ctx, "__n_textDecode") { a, _ in Self.decode(JSBytes.data(Self.arg(a, 0)) ?? Data(), charset: Self.string(a, 1)) }
        define(ctx, "__n_atob") { a, _ in Self.atob(Self.string(a, 0) ?? "") }
        define(ctx, "__n_btoa") { a, _ in Self.btoa(Self.string(a, 0) ?? "") }
        define(ctx, "__n_parseUrl") { a, _ in UrlParts.parse(Self.string(a, 0) ?? "", base: Self.string(a, 1)) }

        // Hasard et chiffrement
        define(ctx, "__n_randomBytes") { a, context in
            let count = min(max(Int(Self.number(a, 0) ?? 0), 0), 65_536)
            var bytes = Data(count: count)
            if count > 0 {
                _ = bytes.withUnsafeMutableBytes { SecRandomCopyBytes(kSecRandomDefault, count, $0.baseAddress!) }
            }
            return JSBytes.array(bytes, in: context)
        }
        define(ctx, "__n_randomUUID") { _, _ in UUID().uuidString.lowercased() }
        define(ctx, "__n_digest") { a, context in
            JSBytes.array(ExtractCrypto.digest(Self.string(a, 0) ?? "", JSBytes.data(Self.arg(a, 1)) ?? Data()), in: context)
        }
        define(ctx, "__n_aes") { [weak self] a, context in
            guard let key = JSBytes.data(Self.arg(a, 2)), let data = JSBytes.data(Self.arg(a, 4)) else { return nil }
            let out = ExtractCrypto.aes(
                encrypt: Self.arg(a, 0)?.toBool() ?? false, name: Self.string(a, 1) ?? "",
                key: key, iv: JSBytes.data(Self.arg(a, 3)) ?? Data(), data: data,
                tagBits: Int(Self.number(a, 5) ?? 128), aad: JSBytes.data(Self.arg(a, 6)) ?? Data())
            guard let out else {
                self?.log("debug", "aes : échec")
                return nil
            }
            return JSBytes.array(out, in: context)
        }

        // Bac à sable
        define(ctx, "__n_sandboxCreate") { [weak self] _, _ in self?.sandboxCreate() }
        define(ctx, "__n_sandboxEval") { [weak self] a, _ in
            self?.sandboxEval(Self.int(a, 0), code: Self.string(a, 1) ?? "", filename: Self.string(a, 2) ?? "eval.js",
                              remainingMs: Self.number(a, 3) ?? 0) ?? #"{"ok":false,"error":"closed"}"#
        }
        define(ctx, "__n_sandboxDispose") { [weak self] a, _ in
            self?.sandboxes[Self.int(a, 0)] = nil
            return nil
        }

        // Fin d'extraction
        define(ctx, "__n_extractDone") { [weak self] a, _ in
            self?.settle(Self.int(a, 0), .done(Self.string(a, 1) ?? "{}"))
            return nil
        }
    }

    /// Fonction native `name` : reçoit ses arguments et rend une valeur
    /// (`nil` → `null` en JS, comme les fonctions natives de QuickJS).
    private func define(_ ctx: JSContext, _ name: String, _ body: @escaping (_ args: [JSValue], _ context: JSContext) -> Any?) {
        let block: @convention(block) () -> JSValue? = {
            guard let context = JSContext.current() else { return nil }
            let args = (JSContext.currentArguments() as? [JSValue]) ?? []
            switch body(args, context) {
            case nil: return JSValue(nullIn: context)
            case let value as JSValue: return value
            case let value?: return JSValue(object: value, in: context)
            }
        }
        ctx.setObject(block, forKeyedSubscript: name as NSString)
    }

    private static func arg(_ args: [JSValue], _ index: Int) -> JSValue? {
        guard index < args.count, !args[index].isUndefined, !args[index].isNull else { return nil }
        return args[index]
    }

    private static func string(_ args: [JSValue], _ index: Int) -> String? {
        guard let value = arg(args, index), value.isString else { return nil }
        return value.toString()
    }

    private static func number(_ args: [JSValue], _ index: Int) -> Double? {
        guard let value = arg(args, index), value.isNumber else { return nil }
        return value.toDouble()
    }

    private static func int(_ args: [JSValue], _ index: Int) -> Int64 {
        guard let n = number(args, index), n.isFinite else { return -1 }
        return Int64(n)
    }

    // MARK: Utilitaires

    private static func seconds(_ duration: Duration) -> Double {
        Double(duration.components.seconds) + Double(duration.components.attoseconds) / 1e18
    }

    private static func millis(_ duration: Duration) -> Int64 {
        Int64(seconds(duration) * 1000)
    }

    /// JSON d'une valeur (objet, tableau ou chaîne seule).
    private static func jsonText(_ value: Any) -> String? {
        guard let data = try? JSONSerialization.data(withJSONObject: value, options: [.fragmentsAllowed, .withoutEscapingSlashes]) else { return nil }
        return String(decoding: data, as: UTF8.self)
    }

    /// Décodage de `TextDecoder` : UTF-8 par défaut, les octets illisibles en U+FFFD.
    static func decode(_ data: Data, charset label: String?) -> String {
        let name = (label ?? "").lowercased().trimmingCharacters(in: .whitespaces)
        switch name {
        case "", "utf-8", "utf8", "unicode-1-1-utf-8":
            return String(decoding: data, as: UTF8.self)
        case "latin1", "iso-8859-1", "iso8859-1", "us-ascii", "ascii":
            return String(data: data, encoding: .isoLatin1) ?? ""
        case "windows-1252", "cp1252":
            return String(data: data, encoding: .windowsCP1252) ?? String(data: data, encoding: .isoLatin1) ?? ""
        case "utf-16le", "utf-16":
            return String(data: data, encoding: .utf16LittleEndian) ?? ""
        case "utf-16be":
            return String(data: data, encoding: .utf16BigEndian) ?? ""
        default:
            let cf = CFStringConvertIANACharSetNameToEncoding(name as CFString)
            if cf != kCFStringEncodingInvalidId,
               let text = String(data: data, encoding: String.Encoding(rawValue: CFStringConvertEncodingToNSStringEncoding(cf))) {
                return text
            }
            return String(decoding: data, as: UTF8.self)
        }
    }

    /// `atob` : chaîne d'octets (un caractère par octet) ; `nil` si le base64 est invalide.
    static func atob(_ input: String) -> String? {
        var clean = input.filter { !" \t\n\r\u{0C}".contains($0) }
        while clean.hasSuffix("=") { clean.removeLast() }
        if clean.count % 4 == 1 { return nil }
        clean += String(repeating: "=", count: (4 - clean.count % 4) % 4)
        guard let bytes = Data(base64Encoded: clean) else { return nil }
        return String(bytes.map { Character(Unicode.Scalar($0)) })
    }

    /// `btoa` : `nil` si un caractère dépasse U+00FF.
    static func btoa(_ input: String) -> String? {
        var bytes: [UInt8] = []
        bytes.reserveCapacity(input.unicodeScalars.count)
        for scalar in input.unicodeScalars {
            guard scalar.value <= 0xFF else { return nil }
            bytes.append(UInt8(scalar.value))
        }
        return Data(bytes).base64EncodedString()
    }

    static func parseExtraction(_ embedUrl: String, _ raw: String, _ elapsed: Duration) -> Extraction {
        guard let root = (try? JSONSerialization.jsonObject(with: Data(raw.utf8))) as? [String: Any] else {
            return Extraction(embedUrl: embedUrl, url: nil, error: "bad_result", elapsed: elapsed)
        }
        let result = root["result"] as? [String: Any]
        let prepared = root["prepared"] as? [String: Any]
        guard let stream = root["stream"] as? String else {
            let error = text(result?["error"]) ?? (result?["reason"] as? String) ?? "no_stream"
            return Extraction(embedUrl: embedUrl, url: nil, error: error, elapsed: elapsed)
        }
        let url = (prepared?["url"] as? String) ?? stream
        var headers: [String: String] = [:]
        for (name, value) in prepared?["headers"] as? [String: Any] ?? [:] {
            if let value = value as? String { headers[name] = value }
        }
        let isHls: Bool?
        if present(result?["hlsUrl"]) || url.range(of: ".m3u8", options: .caseInsensitive) != nil {
            isHls = true
        } else if url.firstMatch(of: /(?i)\.(mp4|mkv|webm)(\?|$)/) != nil {
            isHls = false
        } else {
            isHls = nil
        }
        let subtitles = (result?["subtitles"] as? [Any] ?? []).compactMap { item -> ExtractedSubtitle? in
            guard let o = item as? [String: Any], let subUrl = o["url"] as? String, subUrl.hasPrefix("http") else { return nil }
            return ExtractedSubtitle(
                url: subUrl, label: o["label"] as? String ?? "", lang: o["lang"] as? String ?? "",
                format: o["format"] as? String ?? "vtt", isDefault: o["default"] as? Bool ?? false)
        }
        return Extraction(embedUrl: embedUrl, url: url, headers: headers, isHls: isHls, subtitles: subtitles, elapsed: elapsed)
    }

    /// Texte d'une erreur rendue par le userscript (chaîne, ou objet en JSON).
    private static func text(_ value: Any?) -> String? {
        switch value {
        case nil, is NSNull: return nil
        case let s as String: return s
        case let n as NSNumber: return n.stringValue
        case let other?: return jsonText(other)
        }
    }

    private static func present(_ value: Any?) -> Bool {
        switch value {
        case nil, is NSNull: false
        case let s as String: !s.isEmpty
        default: true
        }
    }
}

/// Exécution dans un bac à sable, partagée entre la file du JS et le fil du script.
nonisolated private struct SandboxRun: @unchecked Sendable {
    let context: JSContext
    let result = OSAllocatedUnfairLock(initialState: "")
}
