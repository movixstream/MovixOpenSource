import Foundation
import Network
import NetworkExtension

private enum DnsError: String {
  case invalidServer = "DNS_INVALID_SERVER"
  case loadFailed = "DNS_LOAD_FAILED"
  case saveFailed = "DNS_SAVE_FAILED"
  case removeFailed = "DNS_REMOVE_FAILED"

  var message: String {
    switch self {
    case .invalidServer:
      return "Invalid DNS server configuration"
    case .loadFailed:
      return "Unable to load DNS settings"
    case .saveFailed:
      return "Unable to save DNS settings"
    case .removeFailed:
      return "Unable to remove DNS settings"
    }
  }
}

private final class DnsPromiseCompletion {
  private let lock = NSLock()
  private var completed = false
  private let resolveBlock: RCTPromiseResolveBlock
  private let rejectBlock: RCTPromiseRejectBlock
  private let onComplete: () -> Void

  init(
    resolve: @escaping RCTPromiseResolveBlock,
    reject: @escaping RCTPromiseRejectBlock,
    onComplete: @escaping () -> Void
  ) {
    resolveBlock = resolve
    rejectBlock = reject
    self.onComplete = onComplete
  }

  func resolve(_ value: Any) {
    guard beginCompletion() else { return }
    resolveBlock(value)
    onComplete()
  }

  func reject(_ error: DnsError) {
    guard beginCompletion() else { return }
    rejectBlock(error.rawValue, error.message, nil)
    onComplete()
  }

  private func beginCompletion() -> Bool {
    lock.lock()
    defer { lock.unlock() }
    guard !completed else { return false }
    completed = true
    return true
  }
}

/// Serializes asynchronous preference transactions so two bridge calls cannot
/// interleave their load/mutate/save sequences on the shared system manager.
private final class DnsOperationScheduler {
  typealias Operation = (@escaping () -> Void) -> Void

  private let queue = DispatchQueue(label: "com.movix.dns-settings")
  private var pending = [Operation]()
  private var operationIsRunning = false

  func enqueue(_ operation: @escaping Operation) {
    queue.async { [weak self] in
      guard let self else { return }
      pending.append(operation)
      startNextIfNeeded()
    }
  }

  private func startNextIfNeeded() {
    guard !operationIsRunning, !pending.isEmpty else { return }
    operationIsRunning = true
    let operation = pending.removeFirst()
    operation { [weak self] in
      self?.queue.async { [weak self] in
        guard let self else { return }
        operationIsRunning = false
        startNextIfNeeded()
      }
    }
  }
}

/// Serveurs DNS-over-HTTPS possibles. iOS n'en accepte qu'un à la fois : FDN
/// (fdn.fr) remplace Cloudflare quand celui-ci est coupé ou refuse Movix, ce
/// que certains pays, comme la Belgique, lui imposent.
private enum DohProvider: CaseIterable {
  case cloudflare
  case fdn

  var endpoint: URL {
    switch self {
    case .cloudflare: return URL(string: "https://cloudflare-dns.com/dns-query")!
    case .fdn: return URL(string: "https://ns0.fdn.fr/dns-query")!
    }
  }

  /// Adresse jointe pour l'essai, sans passer par le DNS du système.
  private var probeAddress: NWEndpoint.Host {
    switch self {
    case .cloudflare: return "1.1.1.1"
    case .fdn: return "80.67.169.12"
    }
  }

  func servers(cloudflare: [String]) -> [String] {
    switch self {
    case .cloudflare: return cloudflare
    case .fdn: return ["80.67.169.12", "2001:910:800::12"]
    }
  }

  /// Vrai si le serveur donne l'adresse de movix.online, en 4 s au plus.
  func answers(_ completion: @escaping (Bool) -> Void) {
    let host = endpoint.host ?? ""
    let tls = NWProtocolTLS.Options()
    sec_protocol_options_set_tls_server_name(tls.securityProtocolOptions, host)
    // Les deux serveurs parlent HTTP/2 ; FDN refuse le reste.
    sec_protocol_options_add_tls_application_protocol(tls.securityProtocolOptions, "h2")
    let connection = NWConnection(host: probeAddress, port: 443, using: NWParameters(tls: tls))
    let queue = DispatchQueue(label: "com.movix.dns-probe")
    var buffer = Data()
    var done = false
    func finish(_ ok: Bool) {
      guard !done else { return }
      done = true
      connection.cancel()
      completion(ok)
    }
    func receive() {
      connection.receive(minimumIncompleteLength: 1, maximumLength: 16_384) { data, _, isComplete, error in
        if let data { buffer.append(data) }
        if let answer = Http2Probe.body(in: buffer) {
          finish(Http2Probe.hasAddress(answer))
        } else if isComplete || error != nil || buffer.count > 65_536 {
          finish(false)
        } else {
          receive()
        }
      }
    }
    connection.stateUpdateHandler = { state in
      switch state {
      case .ready:
        connection.send(content: Http2Probe.request(host: host), completion: .contentProcessed { error in
          if error != nil { finish(false) }
        })
        receive()
      case .failed, .cancelled:
        finish(false)
      default:
        break
      }
    }
    connection.start(queue: queue)
    queue.asyncAfter(deadline: .now() + 4) { finish(false) }
  }

  /// Premier serveur qui donne Movix ; `nil` si aucun (hors ligne).
  static func firstAnswering(_ candidates: [DohProvider] = allCases, _ completion: @escaping (DohProvider?) -> Void) {
    guard let provider = candidates.first else { return completion(nil) }
    provider.answers { ok in
      if ok { completion(provider) } else { firstAnswering(Array(candidates.dropFirst()), completion) }
    }
  }
}

/// Une seule question DNS en HTTP/2, écrite à la main : URLSession passerait par
/// le DNS du système, justement celui qu'on met à l'épreuve.
private enum Http2Probe {
  /// « movix.online », type A.
  private static let question: Data = {
    var data = Data([0, 0, 1, 0, 0, 1, 0, 0, 0, 0, 0, 0])
    for label in ["movix", "online"] {
      data.append(UInt8(label.utf8.count))
      data.append(contentsOf: label.utf8)
    }
    data.append(contentsOf: [0, 0, 1, 0, 1])
    return data
  }()

  static func request(host: String) -> Data {
    let query = question.base64EncodedString()
      .replacingOccurrences(of: "+", with: "-").replacingOccurrences(of: "/", with: "_").replacingOccurrences(of: "=", with: "")
    var headers = Data([0x82, 0x87]) // :method GET, :scheme https (table statique HPACK)
    headers.append(literal(index: 4, "/dns-query?dns=\(query)")) // :path
    headers.append(literal(index: 1, host)) // :authority
    headers.append(0x0F) // accept, index 19 sur 4 bits puis la suite
    headers.append(19 - 15)
    headers.append(string("application/dns-message"))
    var out = Data("PRI * HTTP/2.0\r\n\r\nSM\r\n\r\n".utf8)
    out.append(frame(type: 4, flags: 0, stream: 0, Data())) // SETTINGS
    out.append(frame(type: 1, flags: 0x05, stream: 1, headers)) // HEADERS, fin du flux
    return out
  }

  /// Corps de la réponse, une fois complet.
  static func body(in buffer: Data) -> Data? {
    let bytes = [UInt8](buffer)
    var position = 0
    var body = Data()
    while position + 9 <= bytes.count {
      let length = Int(bytes[position]) << 16 | Int(bytes[position + 1]) << 8 | Int(bytes[position + 2])
      let type = bytes[position + 3]
      let flags = bytes[position + 4]
      let start = position + 9
      guard start + length <= bytes.count else { return nil }
      if type == 0 {
        let padding = flags & 0x08 != 0 && length > 0 ? Int(bytes[start]) + 1 : 0
        guard padding <= length else { return Data() }
        let from = start + (flags & 0x08 != 0 ? 1 : 0)
        let to = start + length - (flags & 0x08 != 0 ? padding - 1 : 0)
        if from <= to { body.append(contentsOf: bytes[from..<to]) }
      }
      if type == 3 || type == 7 { return Data() } // RST_STREAM, GOAWAY
      if (type == 0 || type == 1) && flags & 0x01 != 0 { return body }
      position = start + length
    }
    return nil
  }

  /// Réponse sans erreur, avec au moins une adresse IPv4 qui n'est pas celle d'un blocage.
  static func hasAddress(_ message: Data) -> Bool {
    let bytes = [UInt8](message)
    guard bytes.count > question.count, bytes[3] & 0x0F == 0 else { return false }
    var position = question.count
    for _ in 0..<(Int(bytes[6]) << 8 | Int(bytes[7])) {
      while position < bytes.count, bytes[position] != 0, bytes[position] & 0xC0 != 0xC0 { position += 1 + Int(bytes[position]) }
      guard position < bytes.count else { return false }
      position += bytes[position] == 0 ? 1 : 2
      guard position + 10 <= bytes.count else { return false }
      let length = Int(bytes[position + 8]) << 8 | Int(bytes[position + 9])
      let data = position + 10
      guard data + length <= bytes.count else { return false }
      if bytes[position] == 0, bytes[position + 1] == 1, length == 4, bytes[data] != 0, bytes[data] != 127 { return true }
      position = data + length
    }
    return false
  }

  private static func frame(type: UInt8, flags: UInt8, stream: UInt8, _ payload: Data) -> Data {
    Data([UInt8(payload.count >> 16 & 0xFF), UInt8(payload.count >> 8 & 0xFF), UInt8(payload.count & 0xFF), type, flags, 0, 0, 0, stream]) + payload
  }

  private static func literal(index: UInt8, _ value: String) -> Data { Data([index]) + string(value) }

  /// Textes courts seulement (moins de 127 octets), sans Huffman.
  private static func string(_ value: String) -> Data { Data([UInt8(value.utf8.count)]) + Data(value.utf8) }
}

/// Gestion du DNS via NEDNSSettingsManager et DNS-over-HTTPS (iOS 14+).
@objc(DnsManager)
final class DnsManager: NSObject {
  private static let scheduler = DnsOperationScheduler()
  private static let cloudflareServers = ["1.1.1.1", "1.0.0.1"]
  /// Une seule vérification par lancement : l'écran des réglages relit l'état souvent.
  private static var checkedThisLaunch = false

  @objc
  static func enable(
    primaryDns: String,
    secondaryDns: String,
    resolve: @escaping RCTPromiseResolveBlock,
    reject: @escaping RCTPromiseRejectBlock
  ) {
    guard
      isIPAddressLiteral(primaryDns),
      isIPAddressLiteral(secondaryDns)
    else {
      DnsPromiseCompletion(
        resolve: resolve,
        reject: reject,
        onComplete: {}
      ).reject(.invalidServer)
      return
    }

    scheduler.enqueue { finish in
      let completion = DnsPromiseCompletion(
        resolve: resolve,
        reject: reject,
        onComplete: finish
      )
      let manager = NEDNSSettingsManager.shared()
      DohProvider.firstAnswering { found in
        let provider = found ?? .cloudflare
        manager.loadFromPreferences { error in
          guard error == nil else {
            completion.reject(.loadFailed)
            return
          }

          install(provider, on: manager, cloudflare: [primaryDns, secondaryDns])
          manager.saveToPreferences { error in
            guard error == nil else {
              completion.reject(.saveFailed)
              return
            }

            // Saving installs the configuration, but iOS still requires the user
            // to enable it in Settings. Reload so the promise reports the actual
            // system state instead of claiming that the DNS is already active.
            manager.loadFromPreferences { error in
              guard error == nil else {
                completion.reject(.loadFailed)
                return
              }
              completion.resolve(manager.isEnabled)
            }
          }
        }
      }
    }
  }

  @objc
  static func disable(
    resolve: @escaping RCTPromiseResolveBlock,
    reject: @escaping RCTPromiseRejectBlock
  ) {
    scheduler.enqueue { finish in
      let completion = DnsPromiseCompletion(
        resolve: resolve,
        reject: reject,
        onComplete: finish
      )
      let manager = NEDNSSettingsManager.shared()
      manager.loadFromPreferences { error in
        guard error == nil else {
          completion.reject(.loadFailed)
          return
        }

        manager.removeFromPreferences { error in
          guard error == nil else {
            completion.reject(.removeFailed)
            return
          }
          completion.resolve(true)
        }
      }
    }
  }

  @objc
  static func isEnabled(
    resolve: @escaping RCTPromiseResolveBlock,
    reject: @escaping RCTPromiseRejectBlock
  ) {
    scheduler.enqueue { finish in
      let completion = DnsPromiseCompletion(
        resolve: resolve,
        reject: reject,
        onComplete: finish
      )
      let manager = NEDNSSettingsManager.shared()
      manager.loadFromPreferences { error in
        guard error == nil else {
          completion.reject(.loadFailed)
          return
        }

        guard
          manager.isEnabled,
          let settings = manager.dnsSettings as? NEDNSOverHTTPSSettings,
          let serverURL = settings.serverURL,
          serverURL.scheme?.lowercased() == "https",
          serverURL.host != nil
        else {
          completion.resolve(false)
          return
        }
        completion.resolve(true)
        if !checkedThisLaunch {
          checkedThisLaunch = true
          replaceIfUnusable(serverURL)
        }
      }
    }
  }

  private static func install(_ provider: DohProvider, on manager: NEDNSSettingsManager, cloudflare: [String]) {
    let settings = NEDNSOverHTTPSSettings(servers: provider.servers(cloudflare: cloudflare))
    settings.serverURL = provider.endpoint
    manager.dnsSettings = settings
  }

  /// Le serveur installé ne donne plus Movix : l'autre le remplace, s'il
  /// répond. Un serveur qui marche n'est jamais changé.
  private static func replaceIfUnusable(_ current: URL) {
    scheduler.enqueue { finish in
      let installed = DohProvider.allCases.first { $0.endpoint.host == current.host } ?? .cloudflare
      let others = DohProvider.allCases.filter { $0 != installed }
      DohProvider.firstAnswering([installed] + others) { found in
        guard let found, found != installed else { return finish() }
        let manager = NEDNSSettingsManager.shared()
        manager.loadFromPreferences { error in
          guard error == nil, manager.isEnabled else { return finish() }
          install(found, on: manager, cloudflare: cloudflareServers)
          manager.saveToPreferences { _ in finish() }
        }
      }
    }
  }

  private static func isIPAddressLiteral(_ server: String) -> Bool {
    guard
      !server.isEmpty,
      server.count <= 64,
      !server.contains("%"),
      server.rangeOfCharacter(from: .whitespacesAndNewlines) == nil
    else {
      return false
    }
    return IPv4Address(server) != nil || IPv6Address(server) != nil
  }
}
