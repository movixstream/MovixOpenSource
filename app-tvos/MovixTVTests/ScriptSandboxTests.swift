import Foundation
import Testing
@testable import MovixTV

/// Bac à sable QuickJS : ce qu'un script hostile peut tenter ne doit ni bloquer ni arrêter l'appli.
struct ScriptSandboxTests {
    private func sandbox(memory: Int = 16 << 20, stack: Int = 512 << 10) throws -> ScriptSandbox {
        try #require(ScriptSandbox(memoryLimit: memory, stackLimit: stack))
    }

    /// L'exécution rend la main bien avant `seconds`, et le bac à sable sert encore.
    private func expectStopped(_ code: String, within seconds: Double = 3, sourceLocation: SourceLocation = #_sourceLocation) throws {
        let sandbox = try sandbox()
        let clock = ContinuousClock()
        let start = clock.now
        _ = sandbox.evaluate(code, filename: "piege.js", milliseconds: 200)
        #expect(clock.now - start < .seconds(seconds), sourceLocation: sourceLocation)
        #expect(sandbox.evaluate("6 * 7", filename: "apres.js", milliseconds: 1_000) == .value("42"), sourceLocation: sourceLocation)
    }

    @Test func valuesComeBackAsText() throws {
        let sandbox = try sandbox()
        #expect(sandbox.evaluate("var a = 'é😀'; a", filename: "a.js", milliseconds: 1_000) == .value("é😀"))
        #expect(sandbox.evaluate("a.length + 1", filename: "b.js", milliseconds: 1_000) == .value("4"))
        #expect(sandbox.evaluate("undefined", filename: "c.js", milliseconds: 1_000) == .value(nil))
        #expect(sandbox.evaluate("null", filename: "d.js", milliseconds: 1_000) == .value(nil))
        #expect(sandbox.evaluate("''", filename: "e.js", milliseconds: 1_000) == .value(""))
    }

    @Test func errorsAreReported() throws {
        let sandbox = try sandbox()
        #expect(sandbox.evaluate("throw new TypeError('non')", filename: "a.js", milliseconds: 1_000) == .failure("TypeError: non"))
        guard case .failure(let message) = sandbox.evaluate("var = 1", filename: "b.js", milliseconds: 1_000) else {
            Issue.record("erreur de syntaxe acceptée")
            return
        }
        #expect(message.hasPrefix("SyntaxError"))
    }

    @Test func nothingFromTheAppIsVisible() throws {
        let code = "[typeof std, typeof os, typeof fetch, typeof GM_xmlhttpRequest, typeof __n_log].join()"
        #expect(try sandbox().evaluate(code, filename: "a.js", milliseconds: 1_000)
            == .value("undefined,undefined,undefined,undefined,undefined"))
    }

    @Test func endlessScriptsAreInterrupted() throws {
        let sandbox = try sandbox()
        guard case .failure(let message) = sandbox.evaluate("while (true) {}", filename: "a.js", milliseconds: 200) else {
            Issue.record("boucle sans fin non interrompue")
            return
        }
        #expect(message.contains("interrupted"))
        try expectStopped("while (true) {}")
        // Ni `catch` ni `finally` ne retiennent l'interruption.
        try expectStopped("while (true) { try { while (true) {} } catch (e) {} finally { continue; } }")
        try expectStopped("(function f() { Promise.resolve().then(f); })()")
        try expectStopped("/^(a+)+$/.test('a'.repeat(40) + 'b')")
        try expectStopped("({ toString: function () { while (true) {} } })")
    }

    @Test func memoryIsBounded() throws {
        let sandbox = try sandbox()
        guard case .failure = sandbox.evaluate("var l = []; while (true) l.push(new Array(1000).fill(1))", filename: "a.js", milliseconds: 5_000) else {
            Issue.record("mémoire non bornée")
            return
        }
        #expect(sandbox.evaluate("l = null; 6 * 7", filename: "b.js", milliseconds: 1_000) == .value("42"))
    }

    @Test func deepRecursionFailsCleanly() throws {
        let sandbox = try sandbox()
        guard case .failure(let message) = sandbox.evaluate("(function f() { return f() + 1; })()", filename: "a.js", milliseconds: 5_000) else {
            Issue.record("récursion non bornée")
            return
        }
        #expect(message.contains("stack"))
        #expect(sandbox.evaluate("6 * 7", filename: "b.js", milliseconds: 1_000) == .value("42"))
    }
}
