import SwiftUI

/// Image d'un titre en haut à droite d'une fiche, fondue dans le noir de la page.
private struct CornerBackdrop: View {
    let path: String?
    /// Texte plus large (artiste) : le fondu va plus loin.
    let wideText: Bool

    private static let size = CGSize(width: 1280, height: 800)

    var body: some View {
        ZStack {
            if let path {
                RemoteImage(url: TmdbImage.backdrop(path), maxPixel: 1280, placeholder: .clear)
                    .frame(width: Self.size.width, height: Self.size.height)
                    .id(path)
                    .transition(.opacity)
            }
            LinearGradient(stops: wideText ? [
                .init(color: Theme.background, location: 0),
                .init(color: Theme.background.opacity(0.9), location: 0.55),
                .init(color: Theme.background.opacity(0.35), location: 0.8),
                .init(color: Theme.background.opacity(0.15), location: 1),
            ] : [
                .init(color: Theme.background, location: 0),
                .init(color: Theme.background.opacity(0.6), location: 0.35),
                .init(color: Theme.background.opacity(0), location: 0.7),
            ], startPoint: .leading, endPoint: .trailing)
            LinearGradient(stops: [
                .init(color: Theme.background.opacity(0), location: wideText ? 0.4 : 0.5),
                .init(color: Theme.background, location: 0.98),
            ], startPoint: .top, endPoint: .bottom)
        }
        .frame(width: Self.size.width, height: Self.size.height)
        .clipped()
        .animation(.easeOut(duration: 0.25), value: path)
        .allowsHitTesting(false)
    }
}

extension View {
    /// Image de fond d'une fiche, à poser sur le contenu qui défile : elle monte avec lui, au lieu de rester derrière les rangées.
    func cornerBackdrop(_ path: String?, wideText: Bool = false) -> some View {
        frame(maxWidth: .infinity, alignment: .leading)
            .background(alignment: .topTrailing) { CornerBackdrop(path: path, wideText: wideText) }
    }
}

/// Image d'un titre sur tout l'écran (« Au hasard »).
struct FullBackdrop: View {
    let path: String?

    var body: some View {
        ZStack {
            if let path {
                RemoteImage(url: TmdbImage.backdrop(path), maxPixel: 1920, placeholder: .clear)
                    .frame(width: 1920, height: 1080)
                    .id(path)
                    .transition(.opacity)
            }
            LinearGradient(stops: [
                .init(color: Theme.background, location: 0.04),
                .init(color: Theme.background.opacity(0.85), location: 0.3),
                .init(color: Theme.background.opacity(0.1), location: 0.66),
            ], startPoint: .leading, endPoint: .trailing)
            LinearGradient(stops: [
                .init(color: Theme.background.opacity(0), location: 0.55),
                .init(color: Theme.background, location: 1),
            ], startPoint: .top, endPoint: .bottom)
        }
        .frame(width: 1920, height: 1080)
        .clipped()
        .animation(.easeOut(duration: 0.25), value: path)
        .ignoresSafeArea()
        .allowsHitTesting(false)
    }
}
