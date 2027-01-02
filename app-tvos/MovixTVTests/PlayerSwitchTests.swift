import AVFoundation
import Foundation
import Network
import Testing
@testable import MovixTV

/// Aucune requête ne sort : tout échoue tout de suite.
nonisolated private final class NoNetwork: URLProtocol, @unchecked Sendable {
    override class func canInit(with request: URLRequest) -> Bool { true }
    override class func canonicalRequest(for request: URLRequest) -> URLRequest { request }
    override func startLoading() { client?.urlProtocol(self, didFailWithError: URLError(.notConnectedToInternet)) }
    override func stopLoading() {}
}

@Suite(.serialized)
struct PlayerSwitchTests {
    private func controller() -> PlayerController {
        let config = URLSessionConfiguration.ephemeral
        config.protocolClasses = [NoNetwork.self]
        let model = AppModel(store: LocalStore(fileURL: nil), session: URLSession(configuration: config))
        let request = PlayRequest(type: .movie, tmdbId: 1)
        return PlayerController(target: PlayTarget(request: request, title: "Essai"), model: model, onFinish: {})
    }

    private func film(_ name: String) throws -> PlaybackSource {
        let url = FileManager.default.temporaryDirectory.appendingPathComponent("\(name).mp4")
        try #require(Data(base64Encoded: filmBase64)).write(to: url)
        return PlaybackSource(provider: .links, label: name, language: .unknown, streamUrl: url.absoluteString, kind: .file)
    }

    private func wait(_ seconds: Double = 20, until done: () -> Bool) async throws -> Bool {
        let end = ContinuousClock().now + .seconds(seconds)
        while !done(), ContinuousClock().now < end { try await Task.sleep(for: .milliseconds(50)) }
        return done()
    }

    /// Limite d'âge reçue pendant un film : plus rien ne joue, et l'écran dit pourquoi.
    @Test func aTitleRefusedWhilePlayingStopsWithItsReason() async throws {
        let c = controller()
        c.select(try film("refus"))
        #expect(try await wait { c.started })
        c.refuse(.blocked(age: 16, limit: 12))
        #expect(c.phase == .blocked(age: 16, limit: 12))
        #expect(c.player.currentItem == nil)
        c.refuse(nil)
        #expect(c.phase == .unchecked)
    }

    /// Source choisie à la main qui ne répond jamais : elle ne doit pas compter comme démarrée.
    @Test func aSilentSourceChosenWhilePlayingIsNotStarted() async throws {
        let listener = try NWListener(using: .tcp, on: .any)
        // Coupée au bout de 6 s : sous tvOS 18, AVFoundation peut se bloquer 120 s sur une connexion muette.
        listener.newConnectionHandler = { connection in
            connection.start(queue: .global())
            DispatchQueue.global().asyncAfter(deadline: .now() + 6) { connection.cancel() }
        }
        listener.start(queue: .global())
        defer { listener.cancel() }
        #expect(try await wait { (listener.port?.rawValue ?? 0) != 0 })
        let port = try #require(listener.port?.rawValue)

        let c = controller()
        defer { c.stop() }
        c.select(try film("a"))
        #expect(try await wait { c.started && c.player.currentTime().seconds > 0.5 })
        let mute = PlaybackSource(provider: .links, label: "muette", language: .unknown,
                                  streamUrl: "http://127.0.0.1:\(port)/film.mp4", kind: .file)
        c.select(mute)
        #expect(try await wait { c.current?.id == mute.id && (c.player.currentItem?.asset as? AVURLAsset)?.url.port == Int(port) })
        try await Task.sleep(for: .seconds(3))
        #expect(c.player.timeControlStatus != .playing)
        #expect(!c.started, "source muette comptée comme démarrée")
    }

    /// L'adresse n'arrive pas pendant la veille : au retour, l'attente doit finir.
    @Test func anAddressLostDuringSleepDoesNotWaitForever() async throws {
        let c = controller()
        defer { c.stop() }
        c.select(PlaybackSource(provider: .links, label: "sans adresse", language: .unknown, streamUrl: ""))
        c.enterBackground()
        try await Task.sleep(for: .seconds(1))
        c.enterForeground()
        #expect(try await wait(10) { c.phase != .loading }, "attente sans fin")
    }

    /// Mis en pause par l'utilisateur, le film l'est encore au retour, sans écran d'attente.
    @Test func aPausedFilmStaysPausedAfterSleep() async throws {
        let c = controller()
        defer { c.stop() }
        c.select(try film("pause"))
        #expect(try await wait { c.started && c.player.currentTime().seconds > 0.5 })
        let before = c.player.currentItem
        c.player.pause()
        try await Task.sleep(for: .seconds(1))
        c.resignActive()
        c.enterBackground()
        c.enterForeground()
        #expect(try await wait { c.player.currentItem != nil && c.player.currentItem !== before && c.started })
        try await Task.sleep(for: .seconds(1))
        #expect(c.player.timeControlStatus == .paused, "film relancé tout seul")
        #expect(c.phase == .playing)
        #expect(c.started)
    }

    /// Retour dans l'appli : la vidéo revient à sa place et attend la personne, comme sur les autres télés.
    @Test func aFilmWaitsForThePersonAfterSleep() async throws {
        let c = controller()
        defer { c.stop() }
        c.select(try film("lecture"))
        #expect(try await wait { c.started && c.player.currentTime().seconds > 0.5 })
        let before = c.player.currentItem
        c.player.pause()
        c.resignActive()
        c.enterBackground()
        try await Task.sleep(for: .seconds(1))
        c.enterForeground()
        #expect(try await wait { c.player.currentItem != nil && c.player.currentItem !== before && c.started }, "film pas revenu")
        try await Task.sleep(for: .seconds(1))
        #expect(c.player.rate == 0, "film reparti seul")
    }
}

/// Film noir de 30 s, 64 × 36.
nonisolated private let filmBase64 = """
    AAAAIGZ0eXBpc29tAAACAGlzb21pc28yYXZjMW1wNDEAAAUUbW9vdgAAAGxtdmhkAAAAAAAAAAAAAAAAAAAD6AAAdTAAAQAAAQAAAAAAAAAAAAAAAAEA\
    AAAAAAAAAAAAAAAAAAABAAAAAAAAAAAAAAAAAABAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAgAABD90cmFrAAAAXHRraGQAAAADAAAAAAAA\
    AAAAAAABAAAAAAAAdTAAAAAAAAAAAAAAAAAAAAAAAAEAAAAAAAAAAAAAAAAAAAABAAAAAAAAAAAAAAAAAABAAAAAAEAAAAAkAAAAAAAkZWR0cwAAABxl\
    bHN0AAAAAAAAAAEAAHUwAABAAAABAAAAAAO3bWRpYQAAACBtZGhkAAAAAAAAAAAAAAAAAABAAAAHgABVxAAAAAAALWhkbHIAAAAAAAAAAHZpZGUAAAAA\
    AAAAAAAAAABWaWRlb0hhbmRsZXIAAAADYm1pbmYAAAAUdm1oZAAAAAEAAAAAAAAAAAAAACRkaW5mAAAAHGRyZWYAAAAAAAAAAQAAAAx1cmwgAAAAAQAA\
    AyJzdGJsAAAAwnN0c2QAAAAAAAAAAQAAALJhdmMxAAAAAAAAAAEAAAAAAAAAAAAAAAAAAAAAAEAAJABIAAAASAAAAAAAAAABFExhdmM2MS4zLjEwMCBs\
    aWJ4MjY0AAAAAAAAAAAAAAAAGP//AAAAOGF2Y0MBZAAK/+EAGmdkAAqscgREf58BEAAAAwAQAAADAEDxIlhGAQAHaOhDgTSyLP34+AAAAAAQcGFzcAAA\
    AAEAAAABAAAAFGJ0cnQAAAAAAAABnwAAAZ8AAAAYc3R0cwAAAAAAAAABAAAAPAAAIAAAAAAUc3RzcwAAAAAAAAABAAAAAQAAAPhjdHRzAAAAAAAAAB0A\
    AAABAABAAAAAAAEAAUAAAAAAAQAAgAAAAAADAAAAAAAAAAQAACAAAAAAAQABQAAAAAABAACAAAAAAAMAAAAAAAAABAAAIAAAAAABAAFAAAAAAAEAAIAA\
    AAAAAwAAAAAAAAAEAAAgAAAAAAEAAUAAAAAAAQAAgAAAAAADAAAAAAAAAAQAACAAAAAAAQABQAAAAAABAACAAAAAAAMAAAAAAAAABAAAIAAAAAABAAFA\
    AAAAAAEAAIAAAAAAAwAAAAAAAAAEAAAgAAAAAAEAAMAAAAAAAQAAQAAAAAABAAAAAAAAAAIAACAAAAAAHHN0c2MAAAAAAAAAAQAAAAEAAAA8AAAAAQAA\
    AQRzdHN6AAAAAAAAAAAAAAA8AAAC0AAAAA4AAAANAAAADQAAAA0AAAANAAAADQAAAA0AAAANAAAADQAAABQAAAANAAAADQAAAA0AAAANAAAADQAAAA0A\
    AAANAAAADQAAABUAAAANAAAADQAAAA0AAAANAAAADQAAAA0AAAANAAAADQAAABcAAAANAAAADQAAAA0AAAANAAAADQAAAA0AAAANAAAADQAAABgAAAAN\
    AAAADgAAAA4AAAAOAAAADQAAAA0AAAANAAAADQAAABkAAAANAAAADgAAAA4AAAAOAAAADQAAAA0AAAANAAAADQAAABsAAAANAAAADgAAAA0AAAANAAAA\
    FHN0Y28AAAAAAAAAAQAABUQAAABhdWR0YQAAAFltZXRhAAAAAAAAACFoZGxyAAAAAAAAAABtZGlyYXBwbAAAAAAAAAAAAAAAACxpbHN0AAAAJKl0b28A\
    AAAcZGF0YQAAAAEAAAAATGF2ZjYxLjEuMTAwAAAACGZyZWUAAAYdbWRhdAAAAq4GBf//qtxF6b3m2Ui3lizYINkj7u94MjY0IC0gY29yZSAxNjQgcjMx\
    OTEgNDYxM2FjMyAtIEguMjY0L01QRUctNCBBVkMgY29kZWMgLSBDb3B5bGVmdCAyMDAzLTIwMjQgLSBodHRwOi8vd3d3LnZpZGVvbGFuLm9yZy94MjY0\
    Lmh0bWwgLSBvcHRpb25zOiBjYWJhYz0xIHJlZj0xNiBkZWJsb2NrPTE6MDowIGFuYWx5c2U9MHgzOjB4MTMzIG1lPXVtaCBzdWJtZT0xMCBwc3k9MSBw\
    c3lfcmQ9MS4wMDowLjAwIG1peGVkX3JlZj0xIG1lX3JhbmdlPTI0IGNocm9tYV9tZT0xIHRyZWxsaXM9MiA4eDhkY3Q9MSBjcW09MCBkZWFkem9uZT0y\
    MSwxMSBmYXN0X3Bza2lwPTEgY2hyb21hX3FwX29mZnNldD0tMiB0aHJlYWRzPTEgbG9va2FoZWFkX3RocmVhZHM9MSBzbGljZWRfdGhyZWFkcz0wIG5y\
    PTAgZGVjaW1hdGU9MSBpbnRlcmxhY2VkPTAgYmx1cmF5X2NvbXBhdD0wIGNvbnN0cmFpbmVkX2ludHJhPTAgYmZyYW1lcz04IGJfcHlyYW1pZD0yIGJf\
    YWRhcHQ9MiBiX2JpYXM9MCBkaXJlY3Q9MyB3ZWlnaHRiPTEgb3Blbl9nb3A9MCB3ZWlnaHRwPTIga2V5aW50PTYwIGtleWludF9taW49MiBzY2VuZWN1\
    dD00MCBpbnRyYV9yZWZyZXNoPTAgcmNfbG9va2FoZWFkPTYwIHJjPWNyZiBtYnRyZWU9MSBjcmY9NDUuMCBxY29tcD0wLjYwIHFwbWluPTAgcXBtYXg9\
    NjkgcXBzdGVwPTQgaXBfcmF0aW89MS40MCBhcT0xOjEuMDAAgAAAABpliIEAAx/+5UXmWR1nwhL0y4CQ2L0VqjupsQAAAApBmgktiDH/h3bAAAAACUGe\
    EIcQW/8+IQAAAAkBnhgmiCX/WUAAAAAJAZ4YRogl/1lBAAAACQGeGGaIJf9ZQQAAAAkBnhitSCX/WUEAAAAJAZ4YzUgl/1lBAAAACQGeGO1IJf9ZQAAA\
    AAkBnhkNSCX/WUAAAAAQQZoaSTUCAtEymBBj/4d2wQAAAAlBniGlxBb/PiAAAAAJAZ4pRaIJf1lAAAAACQGeKWWiCX9ZQQAAAAkBnimFogl/WUEAAAAJ\
    AZ4pzJIJf1lBAAAACQGeKeySCX9ZQAAAAAkBnioMkgl/WUAAAAAJAZ4qLJIJf1lBAAAAEUGaK2m1AgLa0TKYAQY/h3bAAAAACUGeMsSxBb8+IAAAAAkB\
    njpkqIJfWUEAAAAJAZ46hKiCX1lAAAAACQGeOqSogl9ZQQAAAAkBnjrs0gl/WUEAAAAJAZ47DNIJf1lAAAAACQGeOyzSCX9ZQQAAAAkBnjtM0gl/WUAA\
    AAATQZo8iI1AgLa2tEymAAQY/4d2wQAAAAlBnkPk8QW/PiEAAAAJAZ5LhOiCX1lAAAAACQGeS6Togl9ZQAAAAAkBnkvE6IJfWUEAAAAJAZ5MDESCX1lA\
    AAAACQGeTCxEgl9ZQQAAAAkBnkxMRIJfWUAAAAAJAZ5MbESCX1lBAAAAFEGaTaitQIC2tra0TKYAAEF/AJ6BAAAACUGeVQRMQW8+IQAAAAoBnlykSiCX\
    /1lBAAAACgGeXMRKIJf/WUAAAAAKAZ5c5Eogl/9ZQAAAAAkBnl0sVIJfWUEAAAAJAZ5dTFSCX1lAAAAACQGeXWxUgl9ZQAAAAAkBnl2MVIJfWUEAAAAV\
    QZpeyM1AgLa2tra0TKYAAAQV/wI3AAAACUGeZiRcQW8+IQAAAAoBnm3EWiCX/1lAAAAACgGebeRaIJf/WUAAAAAKAZ5uBFogl/9ZQQAAAAkBnm5MZIJf\
    WUAAAAAJAZ5ubGSCX1lAAAAACQGeboxkgl9ZQQAAAAkBnm6sZIJfWUAAAAAXQZpvaO1AgLa2tra2tEymAAADAEEvBfUAAAAJQZ53BGxBT01BAAAACgGe\
    fuRqIJf/WUAAAAAJAZ5/LHSCX1lBAAAACQGef0x0gl9ZQA==
    """
