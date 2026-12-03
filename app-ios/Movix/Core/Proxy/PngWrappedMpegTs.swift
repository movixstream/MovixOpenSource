import Foundation

/// Segments MPEG-TS déguisés en PNG (une petite image PNG IHDR..IEND suivie de paquets TS 0x47).
/// Port de `app-tv/.../PngWrappedMpegTs.kt`.
enum PngWrappedMpegTs {
  static let maxEnvelopeBytes = 4_096
  static let tsPacketBytes = 188
  static let requiredTsPackets = 3
  static let maxProbeBytes = maxEnvelopeBytes + tsPacketBytes * requiredTsPackets

  private static let signature: [UInt8] = [0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A]

  static func startsLikePng(_ data: Data) -> Bool {
    guard data.count >= signature.count else { return false }
    return data.prefix(signature.count).elementsEqual(signature)
  }

  static func mightStartLikePng(_ data: Data) -> Bool {
    guard !data.isEmpty else { return false }
    if data.count < signature.count {
      return data.elementsEqual(signature.prefix(data.count))
    }
    return startsLikePng(data)
  }

  static func payloadOffset(_ data: Data) -> Int? {
    guard startsLikePng(data) else { return nil }
    let bytes = [UInt8](data.prefix(maxProbeBytes))
    let available = bytes.count
    var cursor = signature.count
    var sawIhdr = false

    while cursor + 12 <= available, cursor + 12 <= maxEnvelopeBytes {
      let dataLength = (Int(bytes[cursor]) << 24)
        | (Int(bytes[cursor + 1]) << 16)
        | (Int(bytes[cursor + 2]) << 8)
        | Int(bytes[cursor + 3])
      if dataLength < 0 || dataLength > maxEnvelopeBytes { return nil }
      let chunkEnd = cursor + 12 + dataLength
      if chunkEnd > available || chunkEnd > maxEnvelopeBytes { return nil }
      let type = String(bytes: bytes[(cursor + 4)..<(cursor + 8)], encoding: .ascii)
      if !sawIhdr {
        if type != "IHDR" || dataLength != 13 { return nil }
        sawIhdr = true
      }
      if type == "IEND" {
        if dataLength != 0 { return nil }
        if available - chunkEnd < tsPacketBytes * requiredTsPackets { return nil }
        for packet in 0..<requiredTsPackets {
          if bytes[chunkEnd + packet * tsPacketBytes] != 0x47 { return nil }
        }
        return chunkEnd
      }
      cursor = chunkEnd
    }
    return nil
  }
}
