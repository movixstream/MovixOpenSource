import Foundation

/// Liste de chaînes du serveur (`/api/livetv/manifest`) : un pays, ou un sport.
nonisolated struct LiveCatalog: Sendable, Hashable, Identifiable {
    var id: String
    var name: String

    /// Chaînes favorites de toutes les listes.
    static let favorites = LiveCatalog(id: "favorites", name: "Favoris")

    /// Rencontres à heure fixe : le relais du serveur demande une clé VIP.
    var isEvents: Bool { id.hasPrefix("matches_") }

    /// Pays d'une liste de chaînes, pour écrire son nom dans la langue de l'appli.
    var region: String? {
        let regions = ["france": "FR", "united-kingdom": "GB", "germany": "DE", "italy": "IT", "spain": "ES", "portugal": "PT", "netherlands": "NL",
                       "poland": "PL", "romania": "RO", "bulgaria": "BG", "croatia": "HR", "albania": "AL", "turkey": "TR", "russia": "RU"]
        return id.hasPrefix("vavoo_") ? regions[String(id.dropFirst(6))] : nil
    }
}

/// Une chaîne, ou une rencontre ; `variants` : ses serveurs, le meilleur d'abord.
nonisolated struct LiveChannel: Sendable, Hashable, Identifiable {
    struct Variant: Sendable, Hashable, Identifiable {
        var id: String
        /// « FHD · Serveur 7 », ou « Standard » si le nom ne dit rien, comme sur le site.
        var label: String
        var rank: Int
        var backup: Bool
        /// Ouverte seulement pendant un événement, ou bloquée dans certains pays.
        var limited: Bool
        /// Numéro ou lettre du serveur ; vide si le nom ne le dit pas.
        var server = ""
        /// Nom et logo donnés par le serveur : la recherche lit aussi ce nom.
        var original = ""
        var logo: String?

        /// Sans serveur, puis les numéros dans l'ordre, puis les lettres.
        var order: (Int, String) { (server.isEmpty ? -1 : Int(server) ?? .max, server) }
    }

    var id: String
    var name: String
    var logo: String?
    /// Genre donné par le serveur (« Sport », « News »…).
    var genre: String?
    var variants: [Variant] = []
    var event: Event?
    /// Liste d'où elle vient.
    var catalog: String?

    struct Event: Sendable, Hashable {
        var start: Date?
        var competition: String?
        /// Dit par le serveur seul : certaines rencontres « à venir » gardent une heure passée.
        var live: Bool
        /// Serveurs annoncés : sans aucun, rien à lire.
        var servers: Int
        /// « 2 - 1 », quand le serveur le donne.
        var score: String?
    }

    var playable: Bool { event.map { $0.servers > 0 } ?? true }
}

/// Place de la lecture par rapport au direct, en secondes.
nonisolated enum LiveEdge {
    /// La liste avance par morceaux de quelques secondes : en dessous, ce n'est pas un retard.
    static let margin = 15.0
    /// Attente, en secondes, avant de relancer une chaîne qui n'a plus le passage demandé.
    static let patience = 4

    static func isLate(gap: Double, usual: Double) -> Bool { gap - usual > margin }

    /// Le passage est-il encore dans ce que garde la chaîne ?
    static func isKept(_ position: Double, from start: Double) -> Bool { position >= start }
}

/// Flux d'une chaîne.
nonisolated struct LiveStream: Sendable, Hashable {
    var title: String
    var url: String
    var headers: [String: String] = [:]
}

nonisolated enum LiveTv {
    /// Une liste ouverte est relue à ce rythme : le serveur garde la sienne aussi longtemps.
    static let refresh: Duration = .seconds(60)

    /// Listes lisibles sans navigateur : chaînes en HLS direct, et rencontres
    /// relayées par le serveur avec une clé VIP. Les lecteurs web n'y sont pas.
    static func catalogs(_ data: Data, vip: Bool) -> [LiveCatalog] {
        struct Answer: Decodable {
            struct Entry: Decodable, Sendable { var id: String; var name: String }
            var catalogs: [Lenient<Entry>]
        }
        let all = (try? JSONDecoder().decode(Answer.self, from: data))?.catalogs.compactMap(\.value) ?? []
        return all.map { LiveCatalog(id: $0.id, name: $0.name) }.filter { $0.id.hasPrefix("vavoo_") || (vip && $0.isEvents) }
    }

    static func channels(_ data: Data, catalog: LiveCatalog) -> [LiveChannel] {
        struct Answer: Decodable {
            struct Entry: Decodable, Sendable {
                var id: String
                var name: String
                var logo: String?
                var poster: String?
                var description: String?
                var _timestamp: Double?
                var _competition: String?
                var _isLive: Bool?
                var _score: String?
                var _serverCount: Int?
            }
            var metas: [Lenient<Entry>]
        }
        let entries = (try? JSONDecoder().decode(Answer.self, from: data))?.metas.compactMap(\.value) ?? []
        if catalog.isEvents {
            return entries.map { e in
                LiveChannel(id: e.id, name: e.name, logo: e.poster,
                            genre: nil, event: .init(start: e._timestamp.map { Date(timeIntervalSince1970: $0 / 1000) }, competition: e._competition,
                                         live: e._isLive ?? false, servers: e._serverCount ?? 0,
                                         score: e._score.flatMap { $0.isEmpty ? nil : $0 }), catalog: catalog.id)
            }
        }
        // Séparateurs de la liste (« ### FRANCE ### »), pas des chaînes.
        let real = entries.filter { $0.name.trimmingCharacters(in: .whitespaces).wholeMatch(of: /#.*#/) == nil }
        let channels = group(real.map { LiveChannel(id: $0.id, name: $0.name, logo: $0.logo ?? $0.poster, genre: $0.description, catalog: catalog.id) })
        // Les chaînes connues (avec un logo) d'abord, les canaux à la carte ensuite.
        return channels.filter { $0.logo != nil } + channels.filter { $0.logo == nil }
    }

    static func streams(_ data: Data) -> [LiveStream] {
        struct Answer: Decodable {
            struct Entry: Decodable, Sendable {
                var title: String?
                var url: String?
                var proxyUrl: String?
                var referer: String?
                var userAgent: String?
                var _isEmbed: Bool?
            }
            var streams: [Lenient<Entry>]
        }
        let entries = (try? JSONDecoder().decode(Answer.self, from: data))?.streams.compactMap(\.value) ?? []
        return entries.compactMap { e in
            guard e._isEmbed != true else { return nil }
            // Relais du serveur : il pose lui-même les en-têtes.
            if let proxied = e.proxyUrl, !proxied.isEmpty { return LiveStream(title: e.title ?? "", url: proxied) }
            guard let url = e.url, !url.isEmpty else { return nil }
            var headers: [String: String] = [:]
            if let referer = e.referer, let link = URL(string: referer), let host = link.host() {
                headers["Referer"] = referer
                headers["Origin"] = "\(link.scheme ?? "https")://\(host)"
                headers["User-Agent"] = e.userAgent
            }
            return LiveStream(title: e.title ?? "", url: url, headers: headers)
        }
    }

    // MARK: Regroupement

    /// Une chaîne par nom, ses serveurs et qualités derrière. Port de
    /// `vavooChannelGroups.ts` du site : « TF1 FHD (7) » et « TF1 (1) » n'en font qu'une.
    static func group(_ channels: [LiveChannel]) -> [LiveChannel] {
        var order: [String] = []
        var groups: [String: LiveChannel] = [:]
        for channel in channels {
            let parsed = parse(channel)
            if groups[parsed.key] == nil {
                order.append(parsed.key)
                var first = channel
                first.name = parsed.name
                groups[parsed.key] = first
            }
            if groups[parsed.key]?.variants.contains(where: { $0.id == channel.id }) == false {
                groups[parsed.key]?.variants.append(parsed.variant)
            }
            if groups[parsed.key]?.logo == nil { groups[parsed.key]?.logo = channel.logo }
            if groups[parsed.key]?.genre == nil { groups[parsed.key]?.genre = channel.genre }
        }
        return order.compactMap { key in
            guard var channel = groups[key] else { return nil }
            channel.variants.sort { a, b in
                if a.rank != b.rank { return a.rank > b.rank }
                if a.backup != b.backup { return !a.backup }
                if a.limited != b.limited { return !a.limited }
                return a.order < b.order
            }
            channel.logo = channel.variants.lazy.compactMap(\.logo).first ?? channel.logo
            // L'identifiant du serveur préféré, comme sur le site : les favoris se retrouvent.
            channel.id = channel.variants.first?.id ?? channel.id
            return channel
        }
    }

    private static func parse(_ channel: LiveChannel) -> (name: String, key: String, variant: LiveChannel.Variant) {
        var name = channel.name.trimmingCharacters(in: .whitespaces)
        var server = ""
        var quality = ""
        var rank = 40
        var backup = false
        var limited = false
        // Serveur en fin de nom : « .b » ou « (7) ».
        if let m = name.firstMatch(of: #/\s+(?:\.([A-Za-z0-9]+)|\((\d{1,3})\))$/#) {
            server = String(m.1 ?? m.2 ?? "").uppercased()
            name.removeSubrange(m.range)
        }
        while true {
            if let m = name.firstMatch(of: #/\s+(?:\((BACKUP|MATCH TIME)\)|\[(LIVE DURING EVENTS ONLY|NOT 24/7|GEO-BLOCKED)\])$/#.ignoresCase()) {
                if m.1?.uppercased() == "BACKUP" { backup = true } else { limited = true }
                name.removeSubrange(m.range)
            } else if let m = name.firstMatch(of: #/\s+\(?(ULTRA\s+4K|4K\s+ULTRA|FULL\s*HD|FHD\+?|UHD|4K|HD\+?|SD|\d{3,4}P)\)?$/#.ignoresCase()) {
                (quality, rank) = Self.quality(String(m.1))
                name.removeSubrange(m.range)
            } else {
                break
            }
        }
        name = name.split(separator: " ").joined(separator: " ")
        if name.isEmpty { name = channel.name }
        let named = server.isEmpty ? "" : String(localized: "Serveur \(server)", bundle: L10n.bundle)
        let label = [quality, named].filter { !$0.isEmpty }.joined(separator: " · ")
        return (name, key(name), LiveChannel.Variant(id: channel.id, label: label.isEmpty ? String(localized: "Standard", bundle: L10n.bundle) : label, rank: rank,
                                                     backup: backup, limited: limited, server: server, original: channel.name, logo: channel.logo))
    }

    private static func quality(_ raw: String) -> (String, Int) {
        let name = raw.uppercased().split(separator: " ").joined(separator: " ")
        switch name {
        case "4K", "ULTRA 4K", "4K ULTRA": return ("4K", 100)
        case "UHD": return ("UHD", 90)
        case "FHD+": return (name, 82)
        case "FULL HD", "FULLHD": return ("FHD", 82)
        case "FHD": return (name, 80)
        case "HD+": return (name, 70)
        case "HD": return (name, 60)
        case "SD": return (name, 20)
        default:
            let lines = Int(name.dropLast()) ?? 0
            return ("\(lines)p", lines >= 2160 ? 100 : lines >= 1080 ? 80 : lines >= 720 ? 60 : 20)
        }
    }

    /// Nom sans accents, espaces ni ponctuation ; le « + » fait partie d'une marque.
    static func key(_ name: String) -> String {
        name.folding(options: [.diacriticInsensitive, .caseInsensitive], locale: Locale(identifier: "fr_FR")).uppercased()
            .replacing("&", with: "ET").replacing("+", with: "PLUS")
            .filter { $0.isLetter || $0.isNumber }
    }

    /// Genres du plus fourni au moins fourni, puis par ordre alphabétique.
    static func genres(_ channels: [LiveChannel]) -> [String] {
        Dictionary(grouping: channels.compactMap(\.genre), by: { $0 })
            .sorted { ($0.value.count, $1.key) > ($1.value.count, $0.key) }.map(\.key)
    }

    static func search(_ channels: [LiveChannel], _ query: String) -> [LiveChannel] {
        let wanted = key(query)
        guard !wanted.isEmpty else { return channels }
        let found = channels.filter { key($0.name).contains(wanted) || $0.variants.contains { key($0.original).contains(wanted) } }
        return found.filter { key($0.name).hasPrefix(wanted) } + found.filter { !key($0.name).hasPrefix(wanted) }
    }
}

extension MovixApi {
    nonisolated func liveCatalogs(vip: Bool) async throws -> [LiveCatalog] {
        LiveTv.catalogs(try await live("manifest"), vip: vip)
    }

    nonisolated func liveChannels(_ catalog: LiveCatalog) async throws -> [LiveChannel] {
        LiveTv.channels(try await live("catalog/tv/\(catalog.id)"), catalog: catalog)
    }

    /// Flux d'une chaîne ou d'un de ses serveurs ; vide si le serveur n'en a pas.
    nonisolated func liveStreams(_ id: String, vipKey: String?) async throws -> [LiveStream] {
        do {
            return LiveTv.streams(try await live("stream/tv/\(id)", headers: vipKey.map { ["x-access-key": $0] } ?? [:]))
        } catch MovixApiError.http(404) {
            return []
        }
    }

    private nonisolated func live(_ path: String, headers: [String: String] = [:]) async throws -> Data {
        let (data, code) = try await request("GET", "api/livetv/\(path)", headers: headers, timeout: MovixApi.sourceTimeout)
        guard (200..<300).contains(code) else { throw MovixApiError.http(code) }
        return data
    }
}

// MARK: - Favoris

nonisolated extension Library {
    static let liveFavoritesKey = "live_tv_favorite_channels"

    /// Chaînes favorites, la dernière ajoutée d'abord ; celles d'une source que l'appli ne lit pas sont ignorées.
    static func liveFavorites(_ values: [String: String]) -> [LiveChannel] {
        array(values[liveFavoritesKey]).reversed().compactMap { element in
            guard let entry = element as? [String: Any], entry["source"] as? String == "vavoo", let id = entry["id"] as? String else { return nil }
            return LiveChannel(id: id, name: entry["name"] as? String ?? id, logo: entry["poster"] as? String,
                               variants: [.init(id: id, label: "", rank: 0, backup: false, limited: false)], catalog: entry["catalogId"] as? String)
        }
    }

    /// Les favoris avec tous leurs serveurs, repris dans les listes d'où ils viennent ;
    /// une chaîne qui n'y est plus garde le serveur retenu.
    static func liveFavorites(_ values: [String: String], in lists: [LiveChannel]) -> [LiveChannel] {
        var seen: Set<String> = []
        return liveFavorites(values).map { kept in
            lists.first { $0.id == kept.id || $0.variants.contains { $0.id == kept.id } } ?? kept
        }.filter { seen.insert($0.id).inserted }
    }

    /// Un favori vaut pour tous les serveurs de la chaîne, comme sur le site.
    static func isLiveFavorite(_ values: [String: String], _ channel: LiveChannel) -> Bool {
        let ids = Set(liveFavorites(values).map(\.id))
        return ids.contains(channel.id) || channel.variants.contains { ids.contains($0.id) }
    }

    static func toggleLiveFavorite(_ values: [String: String], _ channel: LiveChannel, now: String = now()) -> [String: String?] {
        var list = array(values[liveFavoritesKey])
        let keys = Set(([channel.id] + channel.variants.map(\.id)).map { "vavoo:\($0)" })
        let kept = list.filter { !keys.contains(($0 as? [String: Any])?["key"] as? String ?? "") }
        if kept.count == list.count {
            var entry: [String: Any] = ["key": "vavoo:\(channel.id)", "source": "vavoo", "id": channel.id, "name": channel.name,
                                        "poster": channel.logo ?? NSNull(), "addedAt": now, "kind": "channel"]
            entry["catalogId"] = channel.catalog
            list.append(entry)
        } else {
            list = kept
        }
        return [liveFavoritesKey: text(list)]
    }
}
