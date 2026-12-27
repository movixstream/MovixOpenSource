import SwiftUI

/// Réglages « Sous-titres » : aperçu sur une image du catalogue, puis taille,
/// couleur, police, fond, position et contour. Le lecteur suit le même
/// réglage (`SubtitleOverlay`) ; style par défaut = clé retirée.
struct SubtitleStyleSettingsView: View {
    @Environment(AppModel.self) private var model
    @AppStorage(SubtitleStyle.key) private var stored: String?
    @State private var backdrop: URL?

    private var style: SubtitleStyle { SubtitleStyle.decode(stored) }

    var body: some View {
        VStack(alignment: .leading, spacing: 32) {
            Text("S'applique à toutes les vidéos.")
                .font(Theme.body(24))
                .foregroundStyle(Theme.textMuted)
            preview
            row("Taille") {
                ForEach(SubtitleStyle.sizes, id: \.self) { size in
                    pill(Text(verbatim: Self.percent(size)), selected: style.size == size) { update { $0.size = size } }
                }
            }
            row("Couleur") {
                ForEach(SubtitleStyle.colors, id: \.self) { color in
                    pill(Text(Self.colorName(color)), selected: style.color == color) { update { $0.color = color } }
                }
            }
            row("Police") {
                ForEach(SubtitleStyle.fonts, id: \.self) { font in
                    // Chaque nom est écrit dans sa police.
                    pill(Text(Self.fontName(font)).font(SubtitleStyle.font(font, size: 26)),
                         selected: style.font == font) { update { $0.font = font } }
                }
            }
            row("Fond") {
                ForEach(SubtitleStyle.backgrounds, id: \.self) { value in
                    pill(value == 0 ? Text("Aucun") : Text(verbatim: Self.percent(value)),
                         selected: style.background == value) { update { $0.background = value } }
                }
            }
            row("Position") {
                pill(Text("En bas"), selected: !style.raised) { update { $0.position = "bottom" } }
                pill(Text("Plus haut"), selected: style.raised) { update { $0.position = "raised" } }
            }
            row("Contour") {
                pill(Text("Oui"), selected: style.outline) { update { $0.outline = true } }
                pill(Text("Non"), selected: !style.outline) { update { $0.outline = false } }
            }
            Button { stored = nil } label: { Text("Rétablir le style par défaut") }
                .buttonStyle(PillButtonStyle())
        }
        .task(id: model.accounts.ageLimit) { await loadBackdrop() }
    }

    /// Une image du catalogue (première rangée de l'accueil) avec une réplique d'exemple.
    private var preview: some View {
        ZStack(alignment: .bottom) {
            LinearGradient(colors: [Color(hex: 0x3A4A5C), Color(hex: 0x1C232B), Color(hex: 0x2B2118)],
                           startPoint: .top, endPoint: .bottom)
            if let backdrop {
                RemoteImage(url: backdrop, maxPixel: 1280, placeholder: .clear)
            }
            // L'aperçu fait un tiers de l'écran : le texte suit la même échelle.
            SubtitleLine(text: String(localized: "On se retrouve demain à l'aube.\nEt cette fois, ne sois pas en retard.",
                                      bundle: L10n.bundle),
                         style: style, baseSize: 18)
                .padding(.horizontal, 24)
                .padding(.bottom, style.raised ? 90 : 24)
        }
        .frame(width: 640, height: 360)
        .clipShape(RoundedRectangle(cornerRadius: Theme.Layout.cornerRadius))
        .animation(.easeOut(duration: 0.15), value: style)
    }

    private func loadBackdrop() async {
        guard let spec = model.registry.rows(for: .home).first,
              let found = try? await model.catalog.page(spec, page: 1) else { return }
        backdrop = found.items.lazy.compactMap { TmdbImage.backdrop($0.backdropPath) }.first
    }

    private func update(_ change: (inout SubtitleStyle) -> Void) {
        var next = style
        change(&next)
        stored = SubtitleStyle.encode(next)
    }

    // MARK: Éléments

    private func row<Content: View>(_ name: LocalizedStringKey, @ViewBuilder content: () -> Content) -> some View {
        VStack(alignment: .leading, spacing: 16) {
            Text(name)
                .font(Theme.body(30, weight: .semibold))
                .foregroundStyle(Theme.text)
            ScrollView(.horizontal) {
                HStack(spacing: 16) { content() }
                    .padding(.vertical, 12)
            }
            .scrollClipDisabled()
            .focusSection()
        }
    }

    private func pill(_ label: Text, selected: Bool, action: @escaping () -> Void) -> some View {
        Button(action: action) { label }
            .buttonStyle(PillButtonStyle(selected: selected))
    }

    static func percent(_ value: Int) -> String {
        value.formatted(.percent.scale(1).locale(L10n.locale))
    }

    static func colorName(_ id: String) -> LocalizedStringKey {
        switch id {
        case "yellow": "Jaune"
        case "cyan": "Cyan"
        case "green": "Vert"
        default: "Blanc"
        }
    }

    static func fontName(_ id: String) -> LocalizedStringKey {
        switch id {
        case "atkinson": "Atkinson Hyperlegible"
        case "lexend": "Lexend"
        case "opendyslexic": "OpenDyslexic"
        case "system": "Système"
        case "serif": "Serif"
        case "monospace": "Chasse fixe"
        default: "Standard"
        }
    }
}

/// Une réplique dans le style choisi : police, couleur, contour et fond.
/// `baseSize` est la taille à 100 %.
struct SubtitleLine: View {
    let text: String
    let style: SubtitleStyle
    var baseSize: CGFloat = 46

    private var size: CGFloat { baseSize * style.scale }

    var body: some View {
        let font = SubtitleStyle.font(style.font, size: size)
        ZStack {
            if style.outline {
                // Contour : la réplique en noir, décalée tout autour.
                let width = max(1.5, size / 20)
                ForEach(Self.outlineOffsets.indices, id: \.self) { index in
                    let offset = Self.outlineOffsets[index]
                    line(font).foregroundStyle(.black)
                        .offset(x: offset.width * width, y: offset.height * width)
                }
            }
            line(font).foregroundStyle(Color(hex: style.colorHex))
        }
        // Sans fond ni contour, une ombre douce garde le texte lisible.
        .shadow(color: .black.opacity(style.outline || style.background > 0 ? 0 : 0.9), radius: size / 12)
        .padding(.horizontal, size / 2)
        .padding(.vertical, size / 6)
        .background(.black.opacity(style.backgroundOpacity), in: RoundedRectangle(cornerRadius: size / 6))
    }

    private func line(_ font: Font) -> some View {
        Text(verbatim: text)
            .font(font)
            .multilineTextAlignment(.center)
            .lineSpacing(size * 0.1)
    }

    private static let outlineOffsets: [CGSize] = [
        CGSize(width: -1, height: -1), CGSize(width: 0, height: -1), CGSize(width: 1, height: -1),
        CGSize(width: -1, height: 0), CGSize(width: 1, height: 0),
        CGSize(width: -1, height: 1), CGSize(width: 0, height: 1), CGSize(width: 1, height: 1),
    ]
}

nonisolated extension SubtitleStyle {
    /// Police d'un id de `fonts` : celle de l'appli par défaut, une police de
    /// lisibilité embarquée, ou une police du système.
    static func font(_ id: String, size: CGFloat) -> Font {
        if let name = embeddedFontName(id) { return .custom(name, fixedSize: size) }
        return switch id {
        case "system": .system(size: size, weight: .semibold)
        case "serif": .system(size: size, weight: .semibold, design: .serif)
        case "monospace": .system(size: size, weight: .semibold, design: .monospaced)
        default: .custom(Theme.FontName.bodySemiBold, fixedSize: size)
        }
    }
}
