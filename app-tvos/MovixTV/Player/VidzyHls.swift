import Foundation

/// Jeton de lecture de Vidzy. Depuis le 2026-12-28, le master porte `?s=…&e=…`
/// mais ses playlists donnent des adresses qui ne l'ont pas, refusées en 403 :
/// on le recopie sur chacune, comme leur lecteur. Même règle dans `VidzyHls.kt`
/// d'Android TV et `MediaProxyPolicy.swift` de l'appli iPhone.
nonisolated enum VidzyHls {
    private static let hosts = ["vidzy.org", "vidzy.cc"]

    /// `url` avec le jeton de `playlist` ; inchangée hors de Vidzy ou si elle en a déjà un.
    static func sign(_ url: URL, playlist: URL) -> URL {
        guard let playlistParameters = parameters(of: playlist),
              let signature = playlistParameters.first(where: { $0.hasPrefix("s=") }),
              let expires = playlistParameters.first(where: { $0.hasPrefix("e=") }),
              let own = parameters(of: url), !own.contains(where: { $0.hasPrefix("s=") }),
              var components = URLComponents(url: url, resolvingAgainstBaseURL: true) else { return url }
        components.percentEncodedQuery = (own + [signature, expires]).joined(separator: "&")
        return components.url ?? url
    }

    /// Paramètres d'un média `/hls/…` de Vidzy (vides s'il n'en a pas), sinon `nil`.
    private static func parameters(of url: URL) -> [Substring]? {
        guard let components = URLComponents(url: url, resolvingAgainstBaseURL: true),
              components.scheme?.lowercased() == "https",
              let host = components.host?.lowercased(),
              hosts.contains(where: { host == $0 || host.hasSuffix("." + $0) }),
              components.percentEncodedPath.hasPrefix("/hls/") else { return nil }
        return (components.percentEncodedQuery ?? "").split(separator: "&")
    }
}
