import Foundation

/// Domaine actuel de la Main API, trouvé comme l'appli Android TV
/// (`ApiHost.kt`) : rentry.co/movix donne un miroir, son `address.json` la
/// liste des domaines actifs, principal en tête.
///
/// Les FAI bloquent les anciens domaines par DNS : on garde le premier
/// `api.<domaine>` qui répond vraiment en HTTPS. Une page de blocage n'a pas de
/// certificat valide, elle est écartée.
///
/// Ni rentry ni `address.json` ne sont signés, et le jeton du compte comme la
/// clé VIP partent vers l'hôte choisi : ces pages ne font qu'ordonner les
/// domaines de confiance (`officialDomains`, plus ceux acceptés sur la télé).
/// Un domaine inconnu n'est jamais utilisé seul : il est proposé
/// (`proposals`), et ne sert qu'une fois accepté (`trust`).
actor ApiHostResolver {
    /// Hôte de repli quand rien ne répond.
    static let canonical = "api.movix.men"

    private static let defaultsKey = "movix_tv_api_host"
    private static let resolverHosts = ["movix.online"]
    private static let trustedKey = "movix_tv_trusted_domains"
    /// Domaines du projet, dans l'ordre d'`address.json` au 2026-12-23. Un
    /// domaine abandonné doit en sortir : un tiers pourrait le racheter.
    static let officialDomains = ["movix.ninja", "movix.tokyo", "movix.miami", "movix.dog", "movix.luxe", "movix.men", "movix.fun",
                                  "movix.show", "movix.date", "movix.chat", "movix.golf", "movix.cloud", "movix.cash"]

    /// Domaine inconnu annoncé quand aucun domaine de confiance ne convient :
    /// à montrer à l'utilisateur, qui l'accepte ou non.
    nonisolated let proposals: AsyncStream<String>
    private let propose: AsyncStream<String>.Continuation
    private var proposed: Set<String> = []

    private let defaults: UserDefaults
    private let session: URLSession
    private var host: String?
    /// Recherche en cours : les appels concurrents attendent la même.
    private var search: Task<Found, Never>?
    private var trusted: [String]

    /// `session` nil : session éphémère aux délais courts, sans cache.
    init(defaults: UserDefaults = .standard, session: URLSession? = nil, official: [String] = ApiHostResolver.officialDomains) {
        self.defaults = defaults
        self.session = session ?? Self.makeProbeSession()
        (proposals, propose) = AsyncStream.makeStream(bufferingPolicy: .bufferingNewest(1))
        let trusted = official + (defaults.stringArray(forKey: Self.trustedKey) ?? []).filter { !official.contains($0) }
        self.trusted = trusted
        // Hôte gardé par une version qui ne vérifiait rien : oublié s'il est inconnu.
        host = defaults.string(forKey: Self.defaultsKey).flatMap { kept in
            Self.siteHost(ofApiHost: kept).map(trusted.contains) == true ? kept : nil
        }
    }

    static func makeProbeSession() -> URLSession {
        let config = URLSessionConfiguration.ephemeral
        config.timeoutIntervalForRequest = 4
        config.timeoutIntervalForResource = 8
        config.requestCachePolicy = .reloadIgnoringLocalCacheData
        config.urlCache = nil
        return URLSession(configuration: config)
    }

    /// Hôte à utiliser : celui gardé, sinon une recherche (premier lancement).
    func current() async -> String {
        if let forced = Self.forcedHost { return forced }
        if let host { return host }
        return await resolve(excluding: nil)
    }

    /// `failed` ne répond plus : nouvelle recherche, une seule à la fois.
    func refresh(failed: String) async -> String {
        if let forced = Self.forcedHost { return forced }
        if let host, host != failed { return host }
        return await resolve(excluding: failed)
    }

    /// Domaine proposé, accepté par l'utilisateur : il devient l'hôte et le reste.
    func trust(_ domain: String) {
        guard proposed.contains(domain) else { return }
        if !trusted.contains(domain) {
            trusted.append(domain)
            defaults.set((defaults.stringArray(forKey: Self.trustedKey) ?? []) + [domain], forKey: Self.trustedKey)
        }
        keep("api.\(domain)")
    }

    /// Développement : hôte imposé (faux compte ou variable `MOVIX_API_HOST`).
    private static var forcedHost: String? {
        #if DEBUG
        if DebugFakeAccount.enabled { return DebugFakeAccount.host }
        if let raw = ProcessInfo.processInfo.environment["MOVIX_API_HOST"], !raw.isEmpty { return raw }
        #endif
        return nil
    }

    private func resolve(excluding failed: String?) async -> String {
        // Une recherche tourne déjà : son résultat vaut aussi pour cet appel.
        if let search { return await search.value.host ?? Self.canonical }
        let (session, trusted) = (session, trusted)
        let task = Task { await Self.find(session: session, trusted: trusted, excluding: failed) }
        search = task
        let found = await task.value
        search = nil
        if let unknown = found.unknown {
            proposed.insert(unknown)
            propose.yield(unknown)
        }
        let chosen = found.host ?? Self.canonical
        keep(chosen)
        return chosen
    }

    private func keep(_ chosen: String) {
        host = chosen
        defaults.set(chosen, forKey: Self.defaultsKey)
    }

    // MARK: Recherche

    private struct Found {
        /// Hôte de confiance qui répond.
        var host: String?
        /// Domaine inconnu à proposer.
        var unknown: String?
    }

    private static func find(session: URLSession, trusted: [String], excluding failed: String?) async -> Found {
        let active = await activeDomains(session)
        let known = candidates(active: active, trusted: trusted).filter { "api.\($0)" != failed }
        let host = await firstAnswering(known.map { "api.\($0)" }, session: session)
        // Une adresse encore annoncée répond : rien à demander.
        if host != nil, active.isEmpty || active.contains(where: trusted.contains) { return Found(host: host) }
        let unknown = active.filter { !trusted.contains($0) && isPlainDomain($0) }
        let answering = await firstAnswering(unknown.map { "api.\($0)" }, session: session)
        return Found(host: host, unknown: answering.flatMap(siteHost(ofApiHost:)))
    }

    /// Sondes en parallèle ; on rend le premier de la liste qui répond, dès que
    /// tous ceux qui le précèdent ont échoué.
    private static func firstAnswering(_ candidates: [String], session: URLSession) async -> String? {
        guard !candidates.isEmpty else { return nil }
        return await withTaskGroup(of: (Int, Bool).self) { group in
            for (index, candidate) in candidates.enumerated() {
                group.addTask { (index, await answers(candidate, session: session)) }
            }
            var results = [Bool?](repeating: nil, count: candidates.count)
            for await (index, ok) in group {
                results[index] = ok
                for (i, result) in results.enumerated() {
                    guard let result else { break }
                    if result {
                        group.cancelAll()
                        return candidates[i]
                    }
                }
            }
            return nil
        }
    }

    /// N'importe quelle réponse HTTP compte : seule une erreur DNS, TLS ou
    /// réseau l'écarte, ou une redirection vers un autre domaine.
    private static func answers(_ apiHost: String, session: URLSession) async -> Bool {
        guard let url = URL(string: "https://\(apiHost)/") else { return false }
        var request = URLRequest(url: url, cachePolicy: .reloadIgnoringLocalCacheData)
        request.httpMethod = "HEAD"
        return (try? await SameHostRedirects.data(for: request, session: session)) != nil
    }

    /// Domaines actifs d'après address.json, en passant par le miroir de rentry.
    private static func activeDomains(_ session: URLSession) async -> [String] {
        var mirrors: [String] = []
        if let html = await fetch("https://rentry.co/movix", session: session).map({ String(decoding: $0, as: UTF8.self) }),
           let mirror = rentryMirror(html: html) {
            mirrors.append(mirror)
        }
        for host in resolverHosts where !mirrors.contains(host) { mirrors.append(host) }
        for mirror in mirrors {
            guard let data = await fetch("https://\(mirror)/address.json", session: session) else { continue }
            let list = parseActiveDomains(data)
            if !list.isEmpty { return list }
        }
        return []
    }

    private static func fetch(_ raw: String, session: URLSession) async -> Data? {
        guard let url = URL(string: raw) else { return nil }
        let request = URLRequest(url: url, cachePolicy: .reloadIgnoringLocalCacheData)
        guard let (data, response) = try? await session.data(for: request),
              let code = (response as? HTTPURLResponse)?.statusCode, (200..<300).contains(code) else { return nil }
        return data
    }

    // MARK: Fonctions pures

    /// Domaines à essayer : ceux de confiance, les annoncés d'abord.
    nonisolated static func candidates(active: [String], trusted: [String]) -> [String] {
        let announced = active.filter(trusted.contains)
        return announced + trusted.filter { !announced.contains($0) }
    }

    /// Nom écrit en ASCII simple : montré tel quel, il ne peut pas en imiter un
    /// autre avec des lettres qui se ressemblent.
    nonisolated static func isPlainDomain(_ domain: String) -> Bool {
        domain.contains(".") && !domain.contains("xn--")
            && domain.allSatisfy { ("a"..."z").contains($0) || ("0"..."9").contains($0) || $0 == "." || $0 == "-" }
    }

    /// `api.movix.dog` → `movix.dog` ; nil sans préfixe `api.` ou sans point après.
    nonisolated static func siteHost(ofApiHost apiHost: String) -> String? {
        guard apiHost.hasPrefix("api.") else { return nil }
        let site = String(apiHost.dropFirst(4))
        return site.contains(".") ? site : nil
    }

    /// Adresse du QR sur le domaine actuel du site (un domaine que le FAI ne
    /// bloque pas) ; le chemin et le code restent ceux donnés par le serveur.
    nonisolated static func verificationURL(_ start: LinkStart, apiHost: String) -> String {
        guard let site = siteHost(ofApiHost: apiHost) else { return start.verificationUrl }
        guard var components = URLComponents(string: start.verificationUrl), components.host != nil else {
            var fallback = URLComponents()
            fallback.scheme = "https"
            fallback.host = site
            fallback.path = "/tv"
            fallback.queryItems = [URLQueryItem(name: "code", value: start.userCode)]
            return fallback.string ?? start.verificationUrl
        }
        components.scheme = "https"
        components.host = site
        components.port = nil
        return components.string ?? start.verificationUrl
    }

    /// `address.json` : `primary.url` puis `active[].url`, réduits à leur hôte sans `www.`.
    nonisolated static func parseActiveDomains(_ data: Data) -> [String] {
        guard let root = try? JSONSerialization.jsonObject(with: data) as? [String: Any] else { return [] }
        var urls: [String] = []
        if let primary = root["primary"] as? [String: Any], let url = primary["url"] as? String { urls.append(url) }
        if let active = root["active"] as? [Any] {
            for case let entry as [String: Any] in active {
                if let url = entry["url"] as? String { urls.append(url) }
            }
        }
        var seen = Set<String>()
        return urls.compactMap { raw -> String? in
            guard let host = URLComponents(string: raw)?.host?.lowercased(), !host.isEmpty else { return nil }
            return host.hasPrefix("www.") ? String(host.dropFirst(4)) : host
        }.filter { seen.insert($0).inserted }
    }

    /// Premier lien de la page rentry (dans `<article>` s'il y en a un) qui ne
    /// pointe pas vers rentry lui-même.
    nonisolated static func rentryMirror(html: String) -> String? {
        var scope = html
        if let article = try? NSRegularExpression(pattern: "<article\\b[^>]*>([\\s\\S]*?)</article>", options: .caseInsensitive),
           let match = article.firstMatch(in: html, range: NSRange(html.startIndex..., in: html)),
           let range = Range(match.range(at: 1), in: html) {
            scope = String(html[range])
        }
        guard let link = try? NSRegularExpression(pattern: "href=[\"']https?://([^/\"'\\s?#]+)", options: .caseInsensitive) else { return nil }
        for match in link.matches(in: scope, range: NSRange(scope.startIndex..., in: scope)) {
            guard let range = Range(match.range(at: 1), in: scope) else { continue }
            let host = scope[range].lowercased()
            if !host.hasSuffix("rentry.co") && host.contains(".") { return host }
        }
        return nil
    }
}

/// Une redirection vers un autre domaine n'est pas suivie : URLSession retire le
/// jeton, mais y enverrait la clé VIP (`x-access-key`).
nonisolated final class SameHostRedirects: NSObject, URLSessionTaskDelegate {
    /// Corps et code HTTP. Un domaine qui renvoie ailleurs ne sert plus l'API :
    /// l'erreur compte comme une panne (`AccountApi.isUnreachable`), pour en essayer un autre.
    static func data(for request: URLRequest, session: URLSession) async throws -> (Data, Int) {
        let (data, response) = try await session.data(for: request, delegate: SameHostRedirects())
        let code = (response as? HTTPURLResponse)?.statusCode ?? 0
        guard !(300..<400).contains(code) else { throw URLError(.redirectToNonExistentLocation) }
        return (data, code)
    }

    // Pas la forme `async` : Swift 6.4.4 (Xcode 27.3) plante en la compilant.
    func urlSession(_ session: URLSession, task: URLSessionTask, willPerformHTTPRedirection response: HTTPURLResponse,
                    newRequest request: URLRequest, completionHandler: @escaping @Sendable (URLRequest?) -> Void) {
        let from = response.url
        completionHandler(request.url?.scheme == from?.scheme && request.url?.host() == from?.host() ? request : nil)
    }
}
