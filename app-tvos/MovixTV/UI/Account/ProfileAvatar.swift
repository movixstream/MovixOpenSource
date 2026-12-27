import SwiftUI

/// Avatar rond d'un profil : l'image du site (`/avatars/…`, servie par le
/// domaine actuel du site) ou, sans image, l'initiale du nom sur une couleur
/// tirée de l'identifiant (la même à chaque lancement). `isCurrent` ajoute la
/// pastille « profil actuel ».
struct ProfileAvatar: View {
    let profile: LinkedProfile
    let siteHost: String?
    var size: CGFloat = 220
    var isCurrent = false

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
        .overlay(alignment: .bottomTrailing) {
            if isCurrent {
                Image(systemName: "checkmark")
                    .font(.system(size: size * 0.11, weight: .bold))
                    .foregroundStyle(Theme.text)
                    .frame(width: size * 0.24, height: size * 0.24)
                    .background(Circle().fill(Theme.accent))
                    .overlay(Circle().stroke(Theme.background, lineWidth: size * 0.025))
                    .offset(x: -size * 0.02, y: -size * 0.02)
                    .accessibilityLabel(Text("Profil actuel"))
            }
        }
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
        Color(hex: 0xB91C1C), Color(hex: 0x1D4ED8), Color(hex: 0x047857), Color(hex: 0x7C3AED),
        Color(hex: 0xC2410C), Color(hex: 0x0E7490), Color(hex: 0xA21CAF), Color(hex: 0x4D7C0F),
    ]

    /// Couleur stable : `hashValue` change à chaque lancement, d'où ce petit hachage (djb2).
    static func color(for id: String) -> Color {
        var hash: UInt32 = 5381
        for byte in id.utf8 { hash = (hash &* 33) &+ UInt32(byte) }
        return palette[Int(hash % UInt32(palette.count))]
    }
}

/// Pastille de la restriction d'âge d'un profil enfant (« 12+ »).
struct ProfileAgeBadge: View {
    let limit: Int

    var body: some View {
        Text(verbatim: "\(limit)+")
            .font(Theme.body(22, weight: .bold))
            .foregroundStyle(Theme.text)
            .padding(.horizontal, 14)
            .padding(.vertical, 4)
            .background(Capsule().fill(Theme.chip))
            .accessibilityLabel(Text("Profil limité aux \(limit) ans"))
    }
}
