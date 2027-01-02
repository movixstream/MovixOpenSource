import Foundation
import JavaScriptCore
import Testing
@testable import MovixTV

/// Scripts de l'extraction : ceux de l'appli, sinon (paquet de test hors
/// appli) ceux du dossier `MOVIX_EXTRACT_DIR`.
private func realScripts() -> ExtractScripts? {
    if let bundled = ExtractScripts.bundled() ?? ExtractScripts.bundled(Bundle(for: ExtractorRuntime.self)) { return bundled }
    guard let dir = ProcessInfo.processInfo.environment["MOVIX_EXTRACT_DIR"] else { return nil }
    func read(_ name: String) -> String? { try? String(contentsOfFile: dir + "/" + name, encoding: .utf8) }
    guard let polyfills = read("polyfills.js"), let host = read("host.js"), let userscript = read("movix.user.js") else { return nil }
    return ExtractScripts(polyfills: polyfills, host: host, userscript: userscript)
}

/// Pont réseau factice : répond « X-Test=<en-tête> » après 10 ms, URL finale `?final=1`.
nonisolated private final class FakeBridge: HttpBridge, @unchecked Sendable {
    private let lock = NSLock()
    private var count = 0
    var calls: Int { lock.withLock { count } }

    func execute(_ request: BridgeRequest) async throws -> BridgeResponse {
        lock.withLock { count += 1 }
        try await Task.sleep(for: .milliseconds(10))
        return BridgeResponse(status: 200, statusText: "OK", headers: [("Content-Type", "text/plain")],
                              finalUrl: request.url + "?final=1", body: Data(("X-Test=" + (request.headers["X-Test"] ?? "")).utf8))
    }
}

/// Faux Vidzy : une page dont `script` est le lecteur, et la « porte » qui donne la clé du CDN.
nonisolated private struct VidzyBridge: HttpBridge {
    let script: String

    func execute(_ request: BridgeRequest) async throws -> BridgeResponse {
        let (type, body) = request.url.contains("gate.php")
            ? ("application/json", #"{"ok":1,"gk":"cle-de-test-0123456789"}"#)
            : ("text/html", "<html><body><div id=\"v\"></div><script>\(script)</script></body></html>")
        return BridgeResponse(status: 200, statusText: "OK", headers: [("Content-Type", type)], finalUrl: request.url, body: Data(body.utf8))
    }
}

private func runtime(_ userscript: String, http: HttpBridge = FakeBridge()) throws -> ExtractorRuntime {
    let base = try #require(realScripts(), "scripts de l'extraction introuvables")
    let scripts = ExtractScripts(polyfills: base.polyfills, host: base.host, userscript: userscript)
    return ExtractorRuntime(http: http, scripts: { scripts }, userAgent: "UA-test", log: { _, _ in })
}

/// Faux userscript qui exerce les polyfills et le pont réseau (repris de
/// `ExtractorRuntimeTest.kt`) : chaque vérification ratée rend son nom.
private let fakeScript = #"""
(function () {
  var failures = [];
  function check(name, cond) { if (!cond) failures.push(name); }
  globalThis.__MOVIX_PREPARE_CAST_SOURCE__ = function (r) { return { url: r.url, headers: { Referer: "https://lecteur.test/" }, protocolVersion: 1 }; };
  globalThis.movixExtractM3u8 = async function (type, url) {
    failures = [];
    var u = new URL("/e/abc?x=1&y=a+b#h", url);
    check("url.href", u.href === "https://hote.test/e/abc?x=1&y=a+b#h");
    check("url.origin", u.origin === "https://hote.test");
    check("url.param", u.searchParams.get("y") === "a b");
    u.searchParams.set("x", "2");
    check("url.set", u.search === "?x=2&y=a+b");
    check("url.port", new URL("https://a.test:443/").port === "" && new URL("http://a.test:8080/").port === "8080");
    check("url.invalid", (function () { try { new URL("pas une url"); return false; } catch (e) { return e instanceof TypeError; } })());
    check("url.dots", new URL("../c/./d", "https://a.test/x/y/z").href === "https://a.test/x/c/d");
    var bytes = new TextEncoder().encode("héllo");
    check("encode.type", bytes instanceof Uint8Array && bytes.length === 6);
    check("decode", new TextDecoder().decode(bytes) === "héllo");
    check("decode.view", new TextDecoder().decode(bytes.subarray(1, 3)) === "é");
    check("base64", atob(btoa("abé")) === "abé" && atob("aGk") === "hi");
    var order = [];
    await new Promise(function (done) {
      setTimeout(function () { order.push(2); done(); }, 20);
      setTimeout(function () { order.push(1); }, 5);
      var t = setTimeout(function () { order.push("annulé"); }, 10);
      clearTimeout(t);
    });
    check("timers", order.join(",") === "1,2");
    var ticks = 0;
    await new Promise(function (done) { var i = setInterval(function () { if (++ticks === 3) { clearInterval(i); done(); } }, 5); });
    check("interval", ticks === 3);
    var s = AbortSignal.timeout(5);
    await new Promise(function (done) { s.addEventListener("abort", done); });
    check("abort", s.aborted && s.reason.name === "TimeoutError");
    var digest = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode("abc")));
    check("sha256", digest[0] === 0xba && digest[31] === 0xad);
    var hex = function (h) { return new Uint8Array(h.match(/../g).map(function (x) { return parseInt(x, 16); })); };
    var key = await crypto.subtle.importKey("raw", hex("2b7e151628aed2a6abf7158809cf4f3c"), { name: "AES-CBC" }, false, ["encrypt", "decrypt"]);
    var iv = hex("000102030405060708090a0b0c0d0e0f");
    var plain = hex("6bc1bee22e409f96e93d7e117393172a");
    var enc = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-CBC", iv: iv }, key, plain));
    check("aes.enc", enc[0] === 0x76 && enc[15] === 0x7d);
    var dec = new Uint8Array(await crypto.subtle.decrypt({ name: "AES-CBC", iv: iv }, key, enc));
    check("aes.dec", dec.length === 16 && dec[0] === 0x6b && dec[15] === 0x2a);
    var gkey = await crypto.subtle.importKey("raw", hex("000102030405060708090a0b0c0d0e0f"), "AES-GCM", false, ["encrypt", "decrypt"]);
    var nonce = hex("000102030405060708090a0b");
    var sealed = await crypto.subtle.encrypt({ name: "AES-GCM", iv: nonce }, gkey, new TextEncoder().encode("secret"));
    var opened = new TextDecoder().decode(await crypto.subtle.decrypt({ name: "AES-GCM", iv: nonce }, gkey, sealed));
    check("aes.gcm", sealed.byteLength === 22 && opened === "secret");
    var r = await new Promise(function (ok, ko) {
      GM_xmlhttpRequest({ method: "GET", url: url, headers: { "X-Test": "1" }, responseType: "arraybuffer", onload: ok, onerror: ko });
    });
    check("gm.status", r.status === 200 && r.finalUrl === url + "?final=1");
    check("gm.headers", /content-type: text\/plain/.test(r.responseHeaders));
    var body = new TextDecoder().decode(r.response);
    check("gm.body", body.indexOf("X-Test=1") >= 0);
    var QuickJS = await __movixNativeQJS.getQuickJS();
    var rt = QuickJS.newRuntime();
    rt.setInterruptHandler(__movixNativeQJS.shouldInterruptAfterDeadline(Date.now() + 1000));
    var ctx = rt.newContext();
    ctx.evalCode("var secret = 6 * 7;", "a.js");
    var res = ctx.evalCode("JSON.stringify([secret, typeof GM_xmlhttpRequest])", "b.js");
    check("sandbox", ctx.dump(res.value) === '[42,"undefined"]');
    var loop = ctx.evalCode("while (true) {}", "boucle.js");
    check("sandbox.interrupt", !!loop.error);
    ctx.dispose(); rt.dispose();
    Promise.reject(new Error("oubliée"));
    if (failures.length) return { success: false, error: failures.join(",") };
    return { success: true, hlsUrl: "https://cdn.test/master.m3u8", subtitles: [{ url: "https://cdn.test/fr.vtt", label: "Français", lang: "fr", format: "vtt", default: true }] };
  };
})();
"""#

struct ExtractorRuntimeTests {
    @Test func polyfillsBridgeAndSandboxWork() async throws {
        let bridge = FakeBridge()
        let runtime = try runtime(fakeScript, http: bridge)
        let r = await runtime.extract(embedUrl: "https://hote.test/e/1")
        #expect(r.error == nil, "\(r.error ?? "")")
        #expect(r.url == "https://cdn.test/master.m3u8")
        #expect(r.headers["Referer"] == "https://lecteur.test/")
        #expect(r.isHls == true)
        #expect(r.subtitles.map(\.lang) == ["fr"])
        #expect(bridge.calls == 1)
        // Le même runtime sert une seconde fois.
        #expect(await runtime.extract(embedUrl: "https://hote.test/e/2").ok)
        await runtime.close()
    }

    @Test func hangingExtractionTimesOutAndOthersStillWork() async throws {
        let script = """
            globalThis.__MOVIX_PREPARE_CAST_SOURCE__ = function (r) { return { url: r.url, headers: {} }; };
            globalThis.movixExtractM3u8 = function (t, url) {
              if (url.indexOf("lent") >= 0) return new Promise(function () {});
              return Promise.resolve({ success: true, m3u8Url: "https://cdn.test/v.mp4" });
            };
            """
        let runtime = try runtime(script)
        let slow = await runtime.extract(embedUrl: "https://x.test/lent", timeout: .milliseconds(300))
        #expect(slow.error == "timeout")
        let fast = await runtime.extract(embedUrl: "https://x.test/vite")
        #expect(fast.isHls == false)
        #expect(fast.url == "https://cdn.test/v.mp4")
        await runtime.close()
    }

    /// Le vrai userscript : l'adresse n'existe qu'une fois le script de la page exécuté dans le bac à sable.
    @Test func vidzyAddressComputedByThePageIsFound() async throws {
        let codes = "https://cdn.vidzy.test/hls/master.m3u8".utf8.map { String($0 + 3) }.joined(separator: ",")
        let page = """
            var file = [\(codes)].map(function (n) { return String.fromCharCode(n - 3); }).join("");
            jwplayer("v").setup({ sources: [{ file: file }] });
            """
        let real = try #require(realScripts()).userscript
        let runtime = try runtime(real, http: VidzyBridge(script: page))
        let r = await runtime.extract(embedUrl: "https://vidzy.org/embed-abc123.html")
        #expect(r.error == nil, "\(r.error ?? "")")
        #expect(r.url?.hasPrefix("https://cdn.vidzy.test/hls/master.m3u8") == true, "\(r.url ?? "aucune adresse")")
        await runtime.close()
    }

    @Test func endlessPageScriptFailsWithoutBlocking() async throws {
        // Délai du bac à sable raccourci : c'est l'arrêt du script qui est vérifié, pas sa durée.
        let real = try #require(realScripts()).userscript
        let quick = real.replacing("FSVID_VIDZY_QUICKJS_TIMEOUT_MS = 1500;", with: "FSVID_VIDZY_QUICKJS_TIMEOUT_MS = 200;")
        try #require(quick != real, "délai du bac à sable introuvable dans le userscript")
        // Toute la suite tourne en parallèle : sur un Mac chargé, lire la page peut dépasser les 3 s du userscript.
        let patient = quick.replacing("controller.abort(), 3000)", with: "controller.abort(), 60000)")
        try #require(patient != quick, "délai de lecture introuvable dans le userscript")
        let runtime = try runtime(patient, http: VidzyBridge(script: "jwplayer; while (true) {}"))
        // Deux fois : le premier script arrêté ne gêne pas le suivant. L'erreur exacte dit que la page a été lue
        // et que l'extraction est allée au bout ; la rapidité de l'arrêt est mesurée dans `ScriptSandboxTests`.
        for id in ["abc123", "def456"] {
            let r = await runtime.extract(embedUrl: "https://vidzy.org/embed-\(id).html", timeout: .seconds(120))
            #expect(r.error == "Vidzy: M3U8 not found in page")
        }
        await runtime.close()
    }

    @Test func missingUserscriptMeansUnavailable() async throws {
        let runtime = try runtime("// rien")
        let r = await runtime.extract(embedUrl: "https://x.test/e/1")
        #expect(r.error == "runtime_unavailable")
    }

    @Test func failureCarriesTheUserscriptError() async throws {
        let script = """
            globalThis.movixExtractM3u8 = function () { return Promise.reject(new Error("Unknown embed type")); };
            """
        let runtime = try runtime(script)
        let r = await runtime.extract(embedUrl: "https://x.test/e/1")
        #expect(r.error == "Unknown embed type")
        #expect(!r.ok)
        await runtime.close()
    }

    @Test func idleRuntimeClosesAndRestarts() async throws {
        let base = try #require(realScripts())
        let script = """
            globalThis.movixExtractM3u8 = function (t, u) { return Promise.resolve({ success: true, hlsUrl: u + ".m3u8" }); };
            """
        let scripts = ExtractScripts(polyfills: base.polyfills, host: base.host, userscript: script)
        // Le journal du runtime fait foi : sous charge, le test peut reprendre
        // après la fermeture, et `isRunning` serait déjà faux.
        let lines = LogLines()
        let runtime = ExtractorRuntime(http: FakeBridge(), scripts: { scripts }, idleClose: .milliseconds(100),
                                       log: { _, message in lines.append(message) })
        #expect(await runtime.extract(embedUrl: "https://x.test/a").ok)
        let clock = ContinuousClock()
        let deadline = clock.now + .seconds(5)
        while runtime.isRunning, clock.now < deadline { try await Task.sleep(for: .milliseconds(50)) }
        #expect(!runtime.isRunning)
        #expect(await runtime.extract(embedUrl: "https://x.test/b").url == "https://x.test/b.m3u8")
        await runtime.close()
        let all = lines.all
        #expect(all.filter { $0.hasPrefix("runtime prêt") }.count == 2)
        #expect(all.filter { $0 == "runtime fermé" }.count == 2)
    }

    /// Le vrai userscript se charge, et reconnaît les hébergeurs que la télé sait extraire.
    @Test func realUserscriptLoadsAndKnowsHosts() async throws {
        let scripts = try #require(realScripts())
        let runtime = ExtractorRuntime(http: FakeBridge(), scripts: { scripts }, log: { _, _ in })
        await runtime.warmUp()
        #expect(runtime.isRunning)
        let types = await runtime.embedTypes(["https://uqload.net/embed-abc123.html", "https://exemple.test/rien"])
        #expect(types?["https://uqload.net/embed-abc123.html"] == "uqload")
        #expect(types?["https://exemple.test/rien"] == nil)
        await runtime.close()
    }
}

struct ExtractPartsTests {
    @Test func urlPartsFollowWhatwg() throws {
        let raw = try #require(UrlParts.parse("/e/abc?x=1#h", base: "https://Hote.test:443/a/b"))
        let parts = try #require(try JSONSerialization.jsonObject(with: Data(raw.utf8)) as? [String: Any])
        #expect(parts["protocol"] as? String == "https:")
        #expect(parts["hostname"] as? String == "hote.test")
        #expect(parts["port"] as? String == "")
        #expect(parts["pathname"] as? String == "/e/abc")
        #expect(parts["search"] as? String == "?x=1")
        #expect(parts["hash"] as? String == "#h")
        #expect(UrlParts.parse("pas une url", base: nil) == nil)
        let blob = try #require(UrlParts.parse("blob:https://a.test/123", base: nil))
        #expect(blob.contains(#""opaque":true"#))
    }

    @Test func patcherReportsMissingTarget() {
        #expect(UserscriptPatcher.apply("rien à voir").missing == UserscriptPatcher.patches.map(\.name))
        let patched = UserscriptPatcher.apply("x; quickJsApi = await loadFsvidVidzyQuickJsFromCdn(); y")
        #expect(!patched.missing.contains("quickjs-natif"))
        #expect(patched.source.contains("__movixNativeQJS"))
    }

    /// Le script commun change sans l'appli : une retouche perdue doit se voir ici, pas sur la télé.
    @Test func everyPatchAppliesToTheSharedUserscript() throws {
        #expect(UserscriptPatcher.apply(try #require(realScripts()).userscript).missing == [])
    }

    /// Lien signé (`?s=…&e=…`) écrit dans la page : rendu tel quel, sans passer par la porte.
    @Test func signedVidzyLinkIsReturnedAsIs() async throws {
        let signed = "https://u14.vidzy.org/hls/e77dd1f8d451/master.m3u8?s=LdjikcKNICzSIxWaUoK79w&e=\(Int(Date().timeIntervalSince1970) + 14_400)"
        let runtime = try runtime(try #require(realScripts()).userscript,
                                  http: VidzyBridge(script: "jwplayer(\"v\").setup({ sources: [{ file: \"\(signed)\" }] });"))
        let r = await runtime.extract(embedUrl: "https://vidzy.org/embed-signe1.html")
        #expect(r.error == nil, "\(r.error ?? "")")
        #expect(r.url == signed)
        await runtime.close()
    }

    @Test func base64AndCharsets() {
        #expect(ExtractorRuntime.atob("aGk=") == "hi")
        #expect(ExtractorRuntime.atob("a") == nil)
        #expect(ExtractorRuntime.btoa("é") == "6Q==")
        #expect(ExtractorRuntime.btoa("€") == nil)
        #expect(ExtractorRuntime.decode(Data([0xE9]), charset: "iso-8859-1") == "é")
        #expect(ExtractorRuntime.decode(Data([0xFF]), charset: nil) == "\u{FFFD}")
    }

    @Test func extractionResultIsRead() {
        let raw = #"{"result":{"success":true,"m3u8Url":"https://cdn.test/a.mp4?t=1"},"stream":"https://cdn.test/a.mp4?t=1","prepared":{"url":"https://cdn.test/a.mp4?t=1","headers":{"Referer":"https://h.test/"}}}"#
        let e = ExtractorRuntime.parseExtraction("https://h.test/e/1", raw, .zero)
        #expect(e.isHls == false)
        #expect(e.headers == ["Referer": "https://h.test/"])
        let failed = ExtractorRuntime.parseExtraction("u", #"{"result":{"success":false,"error":{"code":3}},"stream":null}"#, .zero)
        #expect(failed.error == #"{"code":3}"#)
        #expect(ExtractorRuntime.parseExtraction("u", "pas du json", .zero).error == "bad_result")
    }

    @Test func cryptoMatchesKnownVectors() throws {
        // NIST SP 800-38A F.5.1 (AES-128-CTR), premier bloc.
        func hex(_ s: String) -> Data { Data(stride(from: 0, to: s.count, by: 2).map { UInt8(s.dropFirst($0).prefix(2), radix: 16)! }) }
        let out = try #require(ExtractCrypto.aes(encrypt: true, name: "AES-CTR", key: hex("2b7e151628aed2a6abf7158809cf4f3c"),
                                                iv: hex("f0f1f2f3f4f5f6f7f8f9fafbfcfdfeff"), data: hex("6bc1bee22e409f96e93d7e117393172a"),
                                                tagBits: 128, aad: Data()))
        #expect(out == hex("874d6191b620e3261bef6864990db6ce"))
        #expect(ExtractCrypto.aes(encrypt: false, name: "AES-CBC", key: Data(count: 16), iv: Data(count: 16), data: Data(count: 5),
                                  tagBits: 128, aad: Data()) == nil)
    }

    @Test func typedArrayViewsKeepTheirOffset() throws {
        let context = try #require(JSContext())
        let view = try #require(context.evaluateScript("new Uint8Array([1, 2, 3, 4, 5]).subarray(1, 3)"))
        #expect(JSBytes.data(view) == Data([2, 3]))
        let buffer = try #require(context.evaluateScript("new Uint8Array([7, 8]).buffer"))
        #expect(JSBytes.data(buffer) == Data([7, 8]))
        let back = JSBytes.array(Data([9, 10]), in: context)
        context.setObject(back, forKeyedSubscript: "b" as NSString)
        #expect(context.evaluateScript("b instanceof Uint8Array && b[1] === 10")?.toBool() == true)
    }
}

struct ExtractionRaceTests {
    private func entry(_ value: Bool, after ms: Int) -> ExtractionRace.Entry<Bool> {
        ExtractionRace.Entry { try? await Task.sleep(for: .milliseconds(ms)); return value }
    }

    @Test func betterRankedWinsWithinGrace() async {
        let entries = [entry(true, after: 150), entry(true, after: 10)]
        #expect(await ExtractionRace.firstGood(entries, ok: { $0 }) == 0)
    }

    @Test func slowBetterOneIsNotAwaitedPastGrace() async {
        let entries = [entry(true, after: 60_000), entry(true, after: 10)]
        #expect(await ExtractionRace.firstGood(entries, ok: { $0 }, grace: .milliseconds(100)) == 1)
        entries.forEach { $0.cancel() }
    }

    @Test func allFailedGivesNil() async {
        let entries = [entry(false, after: 10), entry(false, after: 20)]
        #expect(await ExtractionRace.firstGood(entries, ok: { $0 }) == nil)
    }

    @Test func waitLimitGivesNilWhileTasksRun() async {
        let entries = [entry(true, after: 60_000)]
        #expect(await ExtractionRace.firstGood(entries, ok: { $0 }, wait: .milliseconds(100)) == nil)
        entries.forEach { $0.cancel() }
    }

    @Test func cachedEntryCountsAtOnce() async {
        let entries = [ExtractionRace.Entry(done: true)]
        #expect(await ExtractionRace.firstGood(entries, ok: { $0 }) == 0)
    }
}

struct DeviceExtractionsTests {
    @Test func extractionBecomesPlayableWithItsHeadersAndSubtitles() {
        let embed = PlaybackSource(provider: .fstream, label: "Uqload VF", language: .vf, host: "uqload",
                                   embedUrl: "https://uqload.net/embed-abc.html")
        let e = Extraction(embedUrl: embed.embedUrl!, url: "https://cdn.test/v.mp4", headers: ["Referer": "https://uqload.net/"],
                           isHls: false,
                           subtitles: [ExtractedSubtitle(url: "https://cdn.test/fr.vtt", label: "Français", lang: "fr", format: "vtt", isDefault: true)])
        let s = DeviceExtractions.playable(embed, e)
        #expect(s.playable && s.extracted)
        #expect(s.kind == .file)
        #expect(s.headers["Referer"] == "https://uqload.net/")
        #expect(s.subtitles.first?.headers["Referer"] == "https://uqload.net/")
        // Même ligne avant et après l'extraction : les échecs et le menu la retrouvent.
        #expect(s.id == embed.id)
    }
}

/// Messages du journal d'un runtime, lus après coup.
nonisolated private final class LogLines: @unchecked Sendable {
    private let lock = NSLock()
    private var lines: [String] = []

    func append(_ line: String) { lock.withLock { lines.append(line) } }
    var all: [String] { lock.withLock { lines } }
}
