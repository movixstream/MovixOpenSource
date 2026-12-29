import CoreImage
import CoreImage.CIFilterBuiltins
import SwiftUI

/// QR code net (modules carrés, sans lissage), en modules sombres sur la carte
/// claire qui l'entoure. Recalculé seulement quand le texte change.
struct QRCodeView: View {
    let text: String

    @State private var image: CGImage?

    var body: some View {
        ZStack {
            if let image {
                Image(decorative: image, scale: 1)
                    .interpolation(.none)
                    .resizable()
                    .scaledToFit()
            }
        }
        .task(id: text) { image = Self.render(text) }
        .accessibilityHidden(true)
    }

    /// Une image d'un pixel par module, sans marge : le cadre clair vient de la carte.
    nonisolated static func render(_ text: String) -> CGImage? {
        let filter = CIFilter.qrCodeGenerator()
        filter.message = Data(text.utf8)
        filter.correctionLevel = "M"
        guard let output = filter.outputImage else { return nil }
        // Le générateur ajoute une marge blanche d'un module autour du code : retirée.
        let trimmed = output.cropped(to: output.extent.insetBy(dx: 1, dy: 1))
        // Modules sombres couleur du fond de l'appli, clairs couleur de la carte.
        let colored = trimmed.applyingFilter("CIFalseColor", parameters: [
            "inputColor0": CIColor(red: 10 / 255, green: 10 / 255, blue: 10 / 255),
            "inputColor1": CIColor(red: 244 / 255, green: 244 / 255, blue: 240 / 255),
        ])
        let context = CIContext(options: [.useSoftwareRenderer: false])
        return context.createCGImage(colored, from: colored.extent)
    }
}
