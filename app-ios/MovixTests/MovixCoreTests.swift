import CryptoKit
import Foundation
import XCTest
@testable import Movix

final class MovixCoreTests: XCTestCase {
  func testRentryParserHandlesJsonAndHtmlIgnoringRentryLinks() {
    let json = #"{"mirrors": ["rentry.co", "movix.online", "movix.luxe"]}"#
    XCTAssertEqual(ApiHostResolver.parseRentry(json), "movix.online")

    let html = """
    <html><body>
      <a href="https://rentry.co/other">Rentry</a>
      <article>
        <a href="https://rentry.co/faq">FAQ</a>
        <a href="https://movix.luxe/accueil">Movix</a>
      </article>
    </body></html>
    """
    XCTAssertEqual(ApiHostResolver.parseRentry(html), "movix.luxe")
  }

  func testAddressJsonParserExtractsPrimaryAndActiveDomainsWithoutDuplicates() throws {
    let payload = """
    {
      "primary": { "url": "https://www.movix.miami" },
      "active": [
        { "url": "https://movix.miami" },
        { "url": "https://movix.luxe/" },
        { "url": "https://movix.men" }
      ]
    }
    """
    let data = try XCTUnwrap(payload.data(using: .utf8))
    XCTAssertEqual(ApiHostResolver.parseAddressJson(data), ["movix.miami", "movix.luxe", "movix.men"])
  }

  func testSourceParsersAndSelectorPrioritizePreferredLanguageAndPlayableStreams() {
    let fstreamJSON: [String: Any] = [
      "players": [
        "VOSTFR": [
          ["player": "vidmoly", "url": "https://vidmoly.to/e/abc", "m3u8Url": "https://relay.example/vostfr.m3u8"],
        ],
        "VFF": [
          ["player": "vidzy", "url": "https://vidzy.org/e/xyz", "m3u8Url": "https://relay.example/vf.m3u8"],
          ["player": "uqload", "url": "https://uqload.cx/e/unres"],
        ],
      ],
    ]
    let parsed = SourceParsers.fstream(fstreamJSON, episode: nil)
    XCTAssertEqual(parsed.count, 3)

    let playableVF = SourceSelector.playable(parsed, prefer: .vf)
    XCTAssertEqual(playableVF.map(\.language), [.vf, .vostfr])
    XCTAssertEqual(playableVF.first?.streamUrl, "https://relay.example/vf.m3u8")

    let playableVOSTFR = SourceSelector.playable(parsed, prefer: .vostfr)
    XCTAssertEqual(playableVOSTFR.first?.language, .vostfr)
  }

  func testVodixProofOfWorkSatisfiesLeadingZeroBits() {
    let challenge = "movix-test-challenge"
    let bits = 8
    let nonce = VodixSources.solveProofOfWork(challenge: challenge, bits: bits)
    let digest = Array(SHA256.hash(data: Data("\(challenge):\(nonce)".utf8)))
    XCTAssertEqual(digest[0], 0)
  }

  func testPngWrappedMpegTsDetectsValidEnvelopeAndRejectsCorruptData() {
    var bytes: [UInt8] = [
      0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A,
      0x00, 0x00, 0x00, 0x0D, 0x49, 0x48, 0x44, 0x52,
    ]
    bytes.append(contentsOf: [UInt8](repeating: 0, count: 17))
    bytes.append(contentsOf: [
      0x00, 0x00, 0x00, 0x00, 0x49, 0x45, 0x4E, 0x44,
      0xAE, 0x42, 0x60, 0x82,
    ])
    let expectedOffset = bytes.count

    for _ in 0..<3 {
      bytes.append(0x47)
      bytes.append(contentsOf: [UInt8](repeating: 0xAA, count: 187))
    }

    XCTAssertEqual(PngWrappedMpegTs.payloadOffset(Data(bytes)), expectedOffset)

    var invalid = bytes
    invalid[expectedOffset + 188] = 0x00
    XCTAssertNil(PngWrappedMpegTs.payloadOffset(Data(invalid)))
  }
}
