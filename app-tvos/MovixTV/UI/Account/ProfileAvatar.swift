import SwiftUI

/// Avatar rond d'un profil : l'image du site (`/avatars/…`, servie par le
/// domaine actuel du site) ou, sans image, l'initiale du nom sur une couleur
/// tirée de l'identifiant (la même à chaque lancement).
struct ProfileAvatar: View {
    let profile: LinkedProfile
    let siteHost: String?
    var size: CGFloat = 220

    var body: some View {
        ZStack {
            Circle().fill(Self.color(for: profile.id))
            Text(Self.initial(of: profile.name))
                .font(Theme.display(size * 0.42, extraBold: true))
                .foregroundStyle(Theme.text)
            if let url = Self.url(profile.avatar, siteHost: siteHost) {
                RemoteImage(url: url, maxPixel: Int(size * 2), placeholder: .clear)
                    .clipShape(Circle())
            }
        }
        .frame(width: size, height: size)
    }

    /// Adresse de l'avatar : complète telle quelle, chemin du site sur son domaine actuel.
    nonisolated static func url(_ avatar: String?, siteHost: String?) -> URL? {
        guard let avatar = avatar?.trimmingCharacters(in: .whitespaces), !avatar.isEmpty else { return nil }
        if avatar.hasPrefix("https://") || avatar.hasPrefix("http://") { return URL(string: avatar) }
        guard avatar.hasPrefix("/"), let siteHost, !siteHost.isEmpty else { return nil }
        return URL(string: "https://\(siteHost)\(avatar)")
    }

    nonisolated static func initial(of name: String) -> String {
        name.trimmingCharacters(in: .whitespaces).first.map { String($0).uppercased() } ?? "?"
    }

    private static let palette: [Color] = [
        Color(hex: 0xDC2626), Color(hex: 0x2563EB), Color(hex: 0x16A34A), Color(hex: 0x9333EA),
        Color(hex: 0xEA580C), Color(hex: 0xDB2777), Color(hex: 0x0891B2),
    ]

    static func color(for id: String) -> Color { palette[colorIndex(for: id, count: palette.count)] }

    /// Même calcul que `initialColor` (Android TV) et `tint` (LG) : un profil a la même couleur partout.
    nonisolated static func colorIndex(for id: String, count: Int = 7) -> Int {
        var hash: Int32 = 0
        for unit in id.utf16 { hash = (hash &* 31) &+ Int32(unit) }
        let rest = Int(hash) % count
        return rest < 0 ? rest + count : rest
    }
}

/// Pastille de la restriction d'âge d'un profil enfant (« 12+ »).
struct ProfileAgeBadge: View {
    let limit: Int

    var body: some View {
        Text(verbatim: "\(limit)+")
            .font(Theme.body(22, weight: .semibold))
            .foregroundStyle(.white)
            .padding(.horizontal, 14)
            .padding(.vertical, 4)
            .background(Capsule().fill(Color(hex: 0xDC2626)))
            .accessibilityLabel(Text("Profil limité aux \(limit) ans"))
    }
}
