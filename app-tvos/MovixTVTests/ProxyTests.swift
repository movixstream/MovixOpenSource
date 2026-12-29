import Foundation
import os
import Testing
@testable import MovixTV

// MARK: - Données de test

/// Octets pseudo-aléatoires reproductibles.
private func bytes(_ count: Int, seed: UInt64) -> Data {
    var state = seed &* 6_364_136_223_846_793_005 &+ 1
    var out = Data(count: count)
    for i in 0..<count {
        state = state &* 6_364_136_223_846_793_005 &+ 1_442_695_040_888_963_407
        out[i] = UInt8(truncatingIfNeeded: state >> 33)
    }
    return out
}

private func pngChunk(_ type: String, _ data: Data) -> Data {
    let n = UInt32(data.count)
    var out = Data([UInt8(n >> 24), UInt8((n >> 16) & 0xff), UInt8((n >> 8) & 0xff), UInt8(n & 0xff)])
    out.append(Data(type.utf8))
    out.append(data)
    out.append(Data(count: 4)) // CRC : non vérifié
    return out
}

private let png: Data = {
    var out = Data([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])
    out.append(pngChunk("IHDR", Data(count: 13)))
    out.append(pngChunk("IDAT", Data(repeating: 7, count: 40)))
    out.append(pngChunk("IEND", Data()))
    return out
}()

private let ts: Data = {
    var out = Data(count: 188 * 5)
    for i in 0..<out.count { out[i] = i % 188 == 0 ? 0x47 : UInt8(i % 251) }
    return out
}()

private func vodixBlock(_ chunkLength: Int) -> Data {
    var out = Data(count: VodixBlocks.block)
    let length = chunkLength + VodixBlocks.block - 2
    out[0] = 0xff
    out[1] = 0xfe
    out[2] = UInt8((length >> 8) & 0xff)
    out[3] = UInt8(length & 0xff)
    return out
}

/// Plage d'un segment telle que l'écrit HostVideos : un bloc avant chaque tranche sauf la première.
private func vodixRange(_ payload: Data) -> Data {
    var out = Data()
    var off = 0
    while off < payload.count {
        let end = min(off + VodixBlocks.chunk, payload.count)
        if off > 0 { out.append(vodixBlock(end - off)) }
        out.append(payload[off..<end])
        off = end
    }
    return out
}

// MARK: - Enveloppes

struct SegmentFilterTests {
    @Test func pngOffsetPointsAfterIend() {
        #expect(PngWrappedMpegTs.payloadOffset(png + ts) == png.count)
        #expect(PngWrappedMpegTs.unwrap(png + ts) == ts)
    }

    @Test func pngNotFollowedByTsIsLeftAlone() {
        let data = png + Data(count: 600)
        #expect(PngWrappedMpegTs.payloadOffset(data) == nil)
        #expect(PngWrappedMpegTs.unwrap(data) == data)
    }

    @Test func plainTsAndManifestsPassThrough() {
        #expect(PngWrappedMpegTs.unwrap(ts) == ts)
        let m3u8 = Data("#EXTM3U\n#EXT-X-VERSION:3\nseg0.ts\n".utf8)
        #expect(PngWrappedMpegTs.unwrap(m3u8) == m3u8)
        #expect(PngWrappedMpegTs.unwrap(Data([1, 2, 3])) == Data([1, 2, 3]))
        #expect(PngWrappedMpegTs.unwrap(Data()) == Data())
    }

    @Test func corruptIhdrIsRejected() {
        var bad = png
        bad[12] = UInt8(ascii: "X")
        #expect(PngWrappedMpegTs.payloadOffset(bad + ts) == nil)
        #expect(PngWrappedMpegTs.unwrap(bad + ts) == bad + ts)
    }

    @Test(arguments: [VodixBlocks.chunk + 1, VodixBlocks.chunk * 3, 5_000_123])
    func vodixRangeGetsItsBytesBack(size: Int) {
        let payload = bytes(size, seed: UInt64(size))
        let data = vodixRange(payload)
        #expect(VodixBlocks.hasBlocks(data, rangeLength: data.count))
        #expect(VodixBlocks.filter(data, rangeOffset: 1_000, rangeLength: data.count) == payload)
        #expect(VodixBlocks.strippedLength(data.count) == size)
    }

    @Test func vodixUnknownLengthIsProbed() {
        let payload = bytes(300_000, seed: 3)
        let data = vodixRange(payload)
        #expect(VodixBlocks.hasBlocks(data, rangeLength: nil))
        #expect(VodixBlocks.strip(data) == payload)
    }

    @Test func oldFormatStaysIntact() {
        let old = bytes(2_000_000, seed: 9)
        #expect(!VodixBlocks.hasBlocks(old, rangeLength: old.count))
        #expect(VodixBlocks.filter(old, rangeOffset: 10, rangeLength: old.count) == old)
        // FF FE au bon endroit mais sans les zéros du bloc : pas un bloc.
        var lookalike = bytes(200_000, seed: 10)
        lookalike.replaceSubrange(VodixBlocks.chunk..<(VodixBlocks.chunk + 4), with: vodixBlock(VodixBlocks.chunk).prefix(4))
        #expect(!VodixBlocks.hasBlocks(lookalike, rangeLength: lookalike.count))
        #expect(VodixBlocks.filter(lookalike, rangeOffset: 10, rangeLength: lookalike.count) == lookalike)
    }

    @Test func shortOrFileStartIsLeftAlone() {
        let small = bytes(1_000, seed: 11)
        #expect(VodixBlocks.filter(small, rangeOffset: 10, rangeLength: small.count) == small)
        // Début de fichier (offset 0) : jamais sondé, comme sur Android.
        let data = vodixRange(bytes(VodixBlocks.chunk * 2, seed: 12))
        #expect(VodixBlocks.filter(data, rangeOffset: 0, rangeLength: data.count) == data)
        #expect(VodixBlocks.filter(data, rangeOffset: nil, rangeLength: nil) == data)
    }
}

// MARK: - Réécriture des manifestes

struct HlsRewriterTests {
    private let base = URL(string: "https://cdn.exemple.test/hls/v1/index.m3u8?t=1")!

    /// Adresse locale lisible : genre, plage, URL amont.
    private func describe(_ link: ProxyLink) -> String {
        let range = link.range.map { "\($0.offset)+\($0.length)" } ?? "-"
        return "L[\(link.kind.rawValue)|\(range)|\(link.url.absoluteString)]"
    }

    private func rewrite(_ text: String) -> [String] {
        HlsRewriter.rewrite(text, base: base, link: describe).components(separatedBy: "\n")
    }

    @Test func masterPlaylistRelaysVariantsAndRenditions() {
        let out = rewrite("""
            #EXTM3U
            #EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="a",NAME="fr",URI="audio/fr.m3u8"
            #EXT-X-STREAM-INF:BANDWIDTH=800000,AUDIO="a"
            720p/index.m3u8
            #EXT-X-I-FRAME-STREAM-INF:BANDWIDTH=1,URI="https://autre.test/if.m3u8"
            """)
        #expect(out[1] == #"#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="a",NAME="fr",URI="L[p|-|https://cdn.exemple.test/hls/v1/audio/fr.m3u8]""#)
        #expect(out[2] == #"#EXT-X-STREAM-INF:BANDWIDTH=800000,AUDIO="a""#)
        #expect(out[3] == "L[p|-|https://cdn.exemple.test/hls/v1/720p/index.m3u8]")
        #expect(out[4] == #"#EXT-X-I-FRAME-STREAM-INF:BANDWIDTH=1,URI="L[p|-|https://autre.test/if.m3u8]""#)
    }

    /// Vodix 2160p : sans `FRAME-RATE`, AVPlayer refuse la variante HDR et toute la liste.
    @Test func hdrVariantGetsAFrameRate() {
        let out = rewrite("""
            #EXTM3U
            #EXT-X-STREAM-INF:BANDWIDTH=1,CODECS="hvc1.2.4.H153.90",VIDEO-RANGE=PQ,AUDIO="a"
            4k.m3u8
            #EXT-X-STREAM-INF:BANDWIDTH=1,VIDEO-RANGE=SDR
            hd.m3u8
            #EXT-X-STREAM-INF:BANDWIDTH=1,VIDEO-RANGE=HLG,FRAME-RATE=25.000
            hlg.m3u8
            """)
        #expect(out[1] == #"#EXT-X-STREAM-INF:BANDWIDTH=1,CODECS="hvc1.2.4.H153.90",VIDEO-RANGE=PQ,AUDIO="a",FRAME-RATE=23.976"#)
        #expect(out[3] == "#EXT-X-STREAM-INF:BANDWIDTH=1,VIDEO-RANGE=SDR")
        #expect(out[5] == "#EXT-X-STREAM-INF:BANDWIDTH=1,VIDEO-RANGE=HLG,FRAME-RATE=25.000")
    }

    @Test func mediaPlaylistRelaysSegmentsAndHttpKeysOnly() {
        let out = rewrite("""
            #EXTM3U
            #EXT-X-KEY:METHOD=AES-128,URI="/keys/k1",IV=0x1
            #EXT-X-KEY:METHOD=SAMPLE-AES,URI="skd://fairplay"
            #EXTINF:4,
            seg0.ts
            #EXTINF:4,
            https://autre.test/seg1.jpg
            #EXT-X-ENDLIST
            """)
        #expect(out[1] == #"#EXT-X-KEY:METHOD=AES-128,URI="L[k|-|https://cdn.exemple.test/keys/k1]",IV=0x1"#)
        #expect(out[2] == #"#EXT-X-KEY:METHOD=SAMPLE-AES,URI="skd://fairplay""#)
        #expect(out[4] == "L[s|-|https://cdn.exemple.test/hls/v1/seg0.ts]")
        #expect(out[6] == "L[s|-|https://autre.test/seg1.jpg]")
        #expect(out[7] == "#EXT-X-ENDLIST")
    }

    @Test func byteRangesMoveIntoTheLocalAddress() {
        let out = rewrite("""
            #EXTM3U
            #EXT-X-MAP:URI="init.mp4",BYTERANGE="720@0"
            #EXTINF:4,
            #EXT-X-BYTERANGE:1000@720
            video.mp4
            #EXTINF:4,
            #EXT-X-BYTERANGE:500
            video.mp4
            """)
        #expect(!out.contains { $0.hasPrefix("#EXT-X-BYTERANGE") })
        #expect(out[1] == #"#EXT-X-MAP:URI="L[s|0+720|https://cdn.exemple.test/hls/v1/init.mp4]""#)
        #expect(out[3] == "L[s|720+1000|https://cdn.exemple.test/hls/v1/video.mp4]")
        // Sans @offset : suite de la plage précédente du même fichier.
        #expect(out[5] == "L[s|1720+500|https://cdn.exemple.test/hls/v1/video.mp4]")
    }

    /// Des nombres géants dans un manifeste piégé faisaient planter l'appli.
    @Test func absurdByteRangesAreIgnored() {
        let max = Int.max
        let out = rewrite("""
            #EXTM3U
            #EXT-X-MAP:URI="init.mp4",BYTERANGE="\(max)@\(max)"
            #EXTINF:4,
            #EXT-X-BYTERANGE:\(max)@1
            video.mp4
            #EXTINF:4,
            #EXT-X-BYTERANGE:500@\(max)
            video.mp4
            #EXTINF:4,
            #EXT-X-BYTERANGE:500
            video.mp4
            """)
        #expect(out[3] == "L[s|-|https://cdn.exemple.test/hls/v1/video.mp4]")
        #expect(out[5] == "L[s|-|https://cdn.exemple.test/hls/v1/video.mp4]")
        #expect(out[7] == "L[s|0+500|https://cdn.exemple.test/hls/v1/video.mp4]")
        #expect(ByteRange.checked(offset: ByteRange.limit, length: 1) == nil)
        let encoded = LocalProxy.base64url(Data("https://cdn.exemple.test/v.mp4".utf8))
        #expect(LocalProxy.parse(path: "/jeton/s/0-10/\(encoded)/seg.ts") != nil)
        #expect(LocalProxy.parse(path: "/jeton/s/\(max)-\(max)/\(encoded)/seg.ts") == nil)
    }

    @Test func homeNetworkIsNeverRelayed() throws {
        for host in ["127.0.0.1", "127.1", "2130706433", "0x7f000001", "10.0.0.1", "172.16.4.2", "192.168.1.1", "169.254.1.1", "100.64.0.1",
                     "0.0.0.0", "[::1]", "[fe80::1]", "[fd00::1]", "[::ffff:192.168.1.1]", "localhost", "LOCALHOST.", "nas.local"] {
            #expect(LocalNetwork.contains(try #require(URL(string: "http://\(host)/x"))), "\(host)")
            let encoded = LocalProxy.base64url(Data("http://\(host)/x".utf8))
            #expect(LocalProxy.parse(path: "/jeton/s/-/\(encoded)/seg.ts") == nil, "\(host)")
        }
        for host in ["cdn.exemple.test", "8.8.8.8", "172.32.0.1", "192.169.1.1", "[2606:4700:4700::1111]", "local.exemple.test"] {
            #expect(!LocalNetwork.contains(try #require(URL(string: "https://\(host)/x"))), "\(host)")
        }
    }

    @Test func mapRangeAsFirstAttributeLeavesNoStrayComma() {
        let out = rewrite("#EXTM3U\n#EXT-X-MAP:BYTERANGE=\"100\",URI=\"init.mp4\"")
        #expect(out[1] == #"#EXT-X-MAP:URI="L[s|0+100|https://cdn.exemple.test/hls/v1/init.mp4]""#)
    }

    /// Vidzy : sans le jeton du master, le CDN répond 403 aux variantes, pistes et segments.
    @Test func vidzyTokenIsCopiedToEveryChild() {
        let root = "https://u14.vidzy.org/hls/e77dd1f8d451"
        let token = "s=LdjikcKNICzSIxWaUoK79w&e=1798505523"
        func rewrite(_ text: String, from base: String) -> [String] {
            HlsRewriter.rewrite(text, base: URL(string: base)!, link: describe).components(separatedBy: "\n")
        }
        let master = rewrite("""
            #EXTM3U
            #EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="a",URI="a0/index.m3u8"
            #EXT-X-STREAM-INF:BANDWIDTH=1,AUDIO="a"
            v_sd/index.m3u8
            """, from: "\(root)/master.m3u8?\(token)")
        #expect(master[1] == "#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID=\"a\",URI=\"L[p|-|\(root)/a0/index.m3u8?\(token)]\"")
        #expect(master[3] == "L[p|-|\(root)/v_sd/index.m3u8?\(token)]")
        // La variante signée transmet le jeton à ses segments, jamais à un autre hôte.
        let media = rewrite("""
            #EXTM3U
            #EXTINF:4,
            seg0001.ts?x=1
            #EXTINF:4,
            https://cdn.example/hls/a.ts
            """, from: "\(root)/v_sd/index.m3u8?\(token)")
        #expect(media[2] == "L[s|-|\(root)/v_sd/seg0001.ts?x=1&\(token)]")
        #expect(media[4] == "L[s|-|https://cdn.example/hls/a.ts]")
    }

    @Test func vidzyTokenStaysOnSignedVidzyMedia() throws {
        let master = try #require(URL(string: "https://u14.vidzy.org/hls/abc/master.m3u8?s=jeton&e=1798505523"))
        #expect(VidzyHls.sign(master, playlist: master) == master)
        for text in ["https://vidzy.org.example/hls/a.ts", "http://u14.vidzy.org/hls/a.ts", "https://u14.vidzy.org/hls2/a.ts"] {
            let url = try #require(URL(string: text))
            #expect(VidzyHls.sign(url, playlist: master) == url)
        }
        // Anciens liens (`/hls2/`) : rien à recopier.
        let old = try #require(URL(string: "https://v6.vidzy.cc/hls2/01/abc/master.m3u8?t=jeton&s=1&e=14400"))
        let segment = try #require(URL(string: "https://v6.vidzy.cc/hls2/01/abc/seg-1.ts"))
        #expect(VidzyHls.sign(segment, playlist: old) == segment)
    }

    @Test func playlistDetection() {
        let url = URL(string: "https://x.test/video")!
        #expect(HlsRewriter.looksLikePlaylist(contentType: "application/vnd.apple.mpegURL", url: url, prefix: nil))
        #expect(HlsRewriter.looksLikePlaylist(contentType: "text/plain", url: url, prefix: Data("\u{FEFF}#EXTM3U\n".utf8)))
        #expect(!HlsRewriter.looksLikePlaylist(contentType: "video/mp4", url: url, prefix: Data([0, 0, 0, 0x20])))
        #expect(HlsRewriter.looksLikePlaylist(contentType: nil, url: URL(string: "https://x.test/a.m3u8")!, prefix: nil))
    }
}

// MARK: - Règles du relais

struct LocalProxyRulesTests {
    @Test func localAddressRoundTrips() throws {
        let upstream = URL(string: "https://cdn.exemple.test/a b/seg?x=1&y=é")!
        let link = ProxyLink(url: upstream, kind: .segment, range: ByteRange(offset: 10, length: 20), fallbackExtension: "ts")
        let local = LocalProxy.localURL(port: 8080, token: "abc", link: link, name: LocalProxy.name(for: link))
        #expect(local.host == "127.0.0.1")
        #expect(local.lastPathComponent == "seg.ts")
        let route = try #require(LocalProxy.parse(path: local.path(percentEncoded: true)))
        #expect(route.token == "abc")
        #expect(route.link.kind == .segment)
        #expect(route.link.range == ByteRange(offset: 10, length: 20))
        #expect(route.link.url == upstream)
    }

    @Test func badPathsAreRefused() {
        #expect(LocalProxy.parse(path: "/") == nil)
        #expect(LocalProxy.parse(path: "/t/z/-/aGVsbG8/x") == nil) // genre inconnu
        let file = LocalProxy.base64url(Data("file:///etc/passwd".utf8))
        #expect(LocalProxy.parse(path: "/t/a/-/\(file)/x") == nil) // seulement http(s)
    }

    @Test func rangeHeaders() {
        #expect(LocalProxy.parseRangeHeader("bytes=0-99", total: 1000) == 0...99)
        #expect(LocalProxy.parseRangeHeader("bytes=900-", total: 1000) == 900...999)
        #expect(LocalProxy.parseRangeHeader("bytes=900-5000", total: 1000) == 900...999)
        #expect(LocalProxy.parseRangeHeader("bytes=-100", total: 1000) == 900...999)
        #expect(LocalProxy.parseRangeHeader("bytes=1000-", total: 1000) == nil)
        #expect(LocalProxy.parseRangeHeader("bytes=5-1", total: 1000) == nil)
        #expect(LocalProxy.parseRangeHeader("items=0-1", total: 1000) == nil)
    }

    @Test func segmentTypes() {
        #expect(LocalProxy.sniffContentType(ts, upstream: "image/png") == "video/mp2t")
        #expect(LocalProxy.sniffContentType(Data([0, 0, 0, 24]) + Data("ftypisom".utf8), upstream: nil) == "video/mp4")
        #expect(LocalProxy.sniffContentType(Data("WEBVTT\n".utf8), upstream: nil) == "text/vtt")
        #expect(LocalProxy.sniffContentType(Data([0xff, 0xf1, 0x50]), upstream: nil) == "audio/aac")
        #expect(LocalProxy.sniffContentType(Data([1, 2, 3]), upstream: "image/jpeg") == "application/octet-stream")
        #expect(LocalProxy.sniffContentType(Data([1, 2, 3]), upstream: "video/x-custom") == "video/x-custom")
    }

    @Test func segmentFromServerIgnoringRangeIsSliced() {
        let whole = bytes(5_000, seed: 1)
        let range = ByteRange(offset: 1_000, length: 300)
        #expect(LocalProxy.cleanSegment(whole, status: 200, range: range) == whole[1_000..<1_300])
        #expect(LocalProxy.cleanSegment(whole[1_000..<1_300], status: 206, range: range) == whole[1_000..<1_300])
        #expect(LocalProxy.cleanSegment(png + ts, status: 200, range: nil) == ts)
    }

    @Test func tokensAreRandom() {
        let a = LocalProxy.randomToken()
        #expect(a.count == 32)
        #expect(a != LocalProxy.randomToken())
    }
}

// MARK: - Relais de bout en bout (amont simulé)

/// Amont simulé : aucune requête ne quitte la machine.
nonisolated final class UpstreamMock: URLProtocol, @unchecked Sendable {
    struct Reply: Sendable {
        var status = 200
        var headers: [String: String] = [:]
        var body: Data
        var honorsRange = true
    }

    static let replies = OSAllocatedUnfairLock<[String: Reply]>(initialState: [:])
    static let seen = OSAllocatedUnfairLock<[(url: String, headers: [String: String])]>(initialState: [])

    static func headers(for url: String) -> [[String: String]] {
        seen.withLock { $0.filter { $0.url == url }.map(\.headers) }
    }

    override class func canInit(with request: URLRequest) -> Bool { true }
    override class func canonicalRequest(for request: URLRequest) -> URLRequest { request }

    override func startLoading() {
        let url = request.url!.absoluteString
        Self.seen.withLock { $0.append((url, request.allHTTPHeaderFields ?? [:])) }
        guard let reply = Self.replies.withLock({ $0[url] }) else {
            client?.urlProtocol(self, didFailWithError: URLError(.cannotConnectToHost))
            return
        }
        var status = reply.status
        var headers = reply.headers
        var body = reply.body
        if reply.honorsRange, let range = request.value(forHTTPHeaderField: "Range"),
           let bounds = LocalProxy.parseRangeHeader(range, total: body.count) {
            status = 206
            headers["Content-Range"] = "bytes \(bounds.lowerBound)-\(bounds.upperBound)/\(body.count)"
            body = body.subdata(in: bounds.lowerBound..<(bounds.upperBound + 1))
        }
        headers["Content-Length"] = String(body.count)
        let response = HTTPURLResponse(url: request.url!, statusCode: status, httpVersion: "HTTP/1.1", headerFields: headers)!
        client?.urlProtocol(self, didReceive: response, cacheStoragePolicy: .notAllowed)
        client?.urlProtocol(self, didLoad: body)
        client?.urlProtocolDidFinishLoading(self)
    }

    override func stopLoading() {}
}

@Suite(.serialized)
struct LocalProxyEndToEndTests {
    private let proxy: LocalProxy = {
        let config = URLSessionConfiguration.ephemeral
        config.protocolClasses = [UpstreamMock.self]
        return LocalProxy(session: URLSession(configuration: config))
    }()

    /// Le lecteur : une session ordinaire qui parle au relais local.
    private let player = URLSession(configuration: .ephemeral)

    private func serve(_ url: String, _ reply: UpstreamMock.Reply) {
        UpstreamMock.replies.withLock { $0[url] = reply }
    }

    private func get(_ url: URL, range: String? = nil, method: String = "GET") async throws -> (Data, HTTPURLResponse) {
        var request = URLRequest(url: url)
        request.httpMethod = method
        if let range { request.setValue(range, forHTTPHeaderField: "Range") }
        let (data, response) = try await player.data(for: request)
        return (data, response as! HTTPURLResponse)
    }

    @Test func hlsChainIsRewrittenAndCleaned() async throws {
        defer { proxy.stop() }
        let master = "https://e2e1.test/hls/master.m3u8"
        serve(master, .init(headers: ["Content-Type": "application/vnd.apple.mpegurl"], body: Data("""
            #EXTM3U
            #EXT-X-STREAM-INF:BANDWIDTH=1
            v/index.m3u8
            """.utf8)))
        serve("https://e2e1.test/hls/v/index.m3u8", .init(headers: ["Content-Type": "text/plain"], body: Data("""
            #EXTM3U
            #EXT-X-TARGETDURATION:4
            #EXT-X-KEY:METHOD=AES-128,URI="key.bin"
            #EXTINF:4,
            seg0.png
            #EXT-X-ENDLIST
            """.utf8)))
        serve("https://e2e1.test/hls/v/seg0.png", .init(headers: ["Content-Type": "image/png"], body: png + ts))
        serve("https://e2e1.test/hls/v/key.bin", .init(body: Data(repeating: 9, count: 16)))

        let start = try await proxy.url(for: URL(string: master)!, headers: ["Referer": "https://site.test/"])
        #expect(start.host == "127.0.0.1")

        let (masterBody, masterResponse) = try await get(start)
        #expect(masterResponse.statusCode == 200)
        #expect(masterResponse.value(forHTTPHeaderField: "Content-Type") == "application/vnd.apple.mpegurl")
        let variant = try #require(String(decoding: masterBody, as: UTF8.self)
            .components(separatedBy: "\n").first { $0.hasPrefix("http://127.0.0.1") }.flatMap(URL.init(string:)))
        #expect(variant.lastPathComponent == "index.m3u8")

        let media = String(decoding: try await get(variant).0, as: UTF8.self)
        let lines = media.components(separatedBy: "\n")
        let segment = try #require(lines.first { $0.hasPrefix("http://127.0.0.1") }.flatMap(URL.init(string:)))
        #expect(segment.lastPathComponent == "seg.ts")
        #expect(lines.contains { $0.hasPrefix("#EXT-X-KEY:METHOD=AES-128,URI=\"http://127.0.0.1") })
        #expect(!media.contains("e2e1.test"))

        let (segBody, segResponse) = try await get(segment)
        #expect(segBody == ts)
        #expect(segResponse.value(forHTTPHeaderField: "Content-Type") == "video/mp2t")
        #expect(segResponse.value(forHTTPHeaderField: "Content-Length") == String(ts.count))

        // Plage locale sur le segment nettoyé.
        let (part, partResponse) = try await get(segment, range: "bytes=188-375")
        #expect(partResponse.statusCode == 206)
        #expect(part == ts[188..<376])
        #expect(partResponse.value(forHTTPHeaderField: "Content-Range") == "bytes 188-375/\(ts.count)")

        // Les en-têtes de la source suivent jusqu'au segment.
        #expect(UpstreamMock.headers(for: "https://e2e1.test/hls/v/seg0.png").allSatisfy { $0["Referer"] == "https://site.test/" })
    }

    @Test func vodixByteRangeIsFetchedAndStripped() async throws {
        defer { proxy.stop() }
        let payload = bytes(VodixBlocks.chunk * 2 + 500, seed: 42)
        let blocked = vodixRange(payload)
        let file = Data(count: 1_000) + blocked + Data(count: 50)
        serve("https://e2e2.test/v.jpg", .init(headers: ["Content-Type": "image/jpeg"], body: file))
        serve("https://e2e2.test/index.m3u8", .init(body: Data("""
            #EXTM3U
            #EXTINF:4,
            #EXT-X-BYTERANGE:\(blocked.count)@1000
            v.jpg
            """.utf8)))
        let start = try await proxy.url(for: URL(string: "https://e2e2.test/index.m3u8")!, headers: [:])
        let media = String(decoding: try await get(start).0, as: UTF8.self)
        #expect(!media.contains("BYTERANGE"))
        let segment = try #require(media.components(separatedBy: "\n").first { $0.hasPrefix("http://") }.flatMap(URL.init(string:)))
        let (body, response) = try await get(segment)
        #expect(body == payload)
        #expect(response.value(forHTTPHeaderField: "Content-Type") == "application/octet-stream")
        #expect(UpstreamMock.headers(for: "https://e2e2.test/v.jpg").last?["Range"] == "bytes=1000-\(1000 + blocked.count - 1)")
    }

    @Test func fileIsStreamedWithRangesAndHostRules() async throws {
        defer { proxy.stop() }
        let movie = bytes(300_000, seed: 7)
        let url = "https://cdn.vidzy.cc/film.mp4"
        serve(url, .init(headers: ["Content-Type": "video/mp4", "Accept-Ranges": "bytes"], body: movie))
        let local = try await proxy.url(for: URL(string: url)!, headers: [:])
        #expect(local.lastPathComponent == "film.mp4")

        let (whole, wholeResponse) = try await get(local)
        #expect(wholeResponse.statusCode == 200)
        #expect(whole == movie)

        let (part, partResponse) = try await get(local, range: "bytes=100000-100099")
        #expect(partResponse.statusCode == 206)
        #expect(part == movie[100_000..<100_100])
        #expect(partResponse.value(forHTTPHeaderField: "Content-Range") == "bytes 100000-100099/300000")

        let (_, head) = try await get(local, method: "HEAD")
        #expect(head.value(forHTTPHeaderField: "Content-Length") == "300000")

        let sent = try #require(UpstreamMock.headers(for: url).last)
        #expect(sent["Referer"] == "https://vidzy.org/")
        #expect(sent["User-Agent"] == ProxyHeaders.signedUserAgent)
    }

    @Test func unknownTokenAndUpstreamErrors() async throws {
        defer { proxy.stop() }
        serve("https://e2e4.test/gone.m3u8", .init(status: 404, body: Data()))
        let local = try await proxy.url(for: URL(string: "https://e2e4.test/gone.m3u8")!, headers: [:])
        #expect(try await get(local).1.statusCode == 404)

        var forged = URLComponents(url: local, resolvingAgainstBaseURL: false)!
        var parts = forged.path.split(separator: "/").map(String.init)
        parts[0] = String(repeating: "0", count: 32)
        forged.path = "/" + parts.joined(separator: "/")
        #expect(try await get(forged.url!).1.statusCode == 404)

        // Hôte injoignable : 502, le relais reste debout.
        let dead = try await proxy.url(for: URL(string: "https://e2e4.test/absent.mp4")!, headers: [:])
        #expect(try await get(dead).1.statusCode == 502)
        #expect(try await get(local).1.statusCode == 404)
    }
}
