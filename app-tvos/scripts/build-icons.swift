// Génère l'icône en couches et les images Top Shelf de l'appli à partir du
// logo horizontal d'app-tv (`app-tv/maquette/logo.svg`).
// Usage, depuis app-tvos/ : swift scripts/build-icons.swift
import AppKit

let root = URL(fileURLWithPath: FileManager.default.currentDirectoryPath)
let logoURL = root.appendingPathComponent("../app-tv/maquette/logo.svg").standardized
let brand = root.appendingPathComponent("MovixTV/Resources/Assets.xcassets/App Icon & Top Shelf Image.brandassets")
guard let logo = NSImage(contentsOf: logoURL) else { fatalError("logo introuvable : \(logoURL.path)") }

let ink = NSColor(srgbRed: 0x0A / 255, green: 0x0A / 255, blue: 0x0A / 255, alpha: 1)
let red = NSColor(srgbRed: 0xDC / 255, green: 0x26 / 255, blue: 0x26 / 255, alpha: 1)

/// Dessine dans une image PNG de `w`×`h` pixels (sans alpha si `opaque`).
func png(_ w: Int, _ h: Int, opaque: Bool, _ draw: (CGRect) -> Void) -> Data {
    let info = opaque ? CGImageAlphaInfo.noneSkipLast.rawValue : CGImageAlphaInfo.premultipliedLast.rawValue
    let context = CGContext(data: nil, width: w, height: h, bitsPerComponent: 8, bytesPerRow: 0,
                            space: CGColorSpace(name: CGColorSpace.sRGB)!, bitmapInfo: info)!
    NSGraphicsContext.saveGraphicsState()
    NSGraphicsContext.current = NSGraphicsContext(cgContext: context, flipped: false)
    draw(CGRect(x: 0, y: 0, width: w, height: h))
    NSGraphicsContext.restoreGraphicsState()
    let image = context.makeImage()!
    let data = NSMutableData()
    let dest = CGImageDestinationCreateWithData(data, "public.png" as CFString, 1, nil)!
    CGImageDestinationAddImage(dest, image, nil)
    CGImageDestinationFinalize(dest)
    return data as Data
}

/// Fond : noir de la marque, éclairé de rouge par le bas.
func background(_ rect: CGRect) {
    ink.setFill()
    rect.fill()
    let glow = NSGradient(colors: [red.withAlphaComponent(0.38), red.withAlphaComponent(0.0)])!
    let center = NSPoint(x: rect.midX, y: rect.minY - rect.height * 0.15)
    glow.draw(fromCenter: center, radius: 0, toCenter: center, radius: rect.width * 0.75, options: [])
}

/// Logo centré, sur `fraction` de la largeur.
func logoLayer(_ rect: CGRect, fraction: CGFloat) {
    let width = rect.width * fraction
    let height = width * logo.size.height / logo.size.width
    logo.draw(in: CGRect(x: rect.midX - width / 2, y: rect.midY - height / 2, width: width, height: height))
}

func write(_ data: Data, _ path: String) {
    let url = brand.appendingPathComponent(path)
    try! FileManager.default.createDirectory(at: url.deletingLastPathComponent(), withIntermediateDirectories: true)
    try! data.write(to: url)
}

func json(_ object: Any, _ path: String) {
    let data = try! JSONSerialization.data(withJSONObject: object, options: [.prettyPrinted, .sortedKeys])
    write(data + Data("\n".utf8), path)
}

let info: [String: Any] = ["author": "xcode", "version": 1]

/// Une pile d'icône : fond opaque derrière, logo devant (relief au focus).
func stack(_ name: String, _ w: Int, _ h: Int, scales: [Int]) {
    json(["info": info, "layers": [["filename": "Front.imagestacklayer"], ["filename": "Back.imagestacklayer"]]],
         "\(name).imagestack/Contents.json")
    for (layer, opaque) in [("Front", false), ("Back", true)] {
        let dir = "\(name).imagestack/\(layer).imagestacklayer"
        json(["info": info], "\(dir)/Contents.json")
        var images: [[String: String]] = []
        for scale in scales {
            let file = "\(layer.lowercased())@\(scale)x.png"
            write(png(w * scale, h * scale, opaque: opaque) { rect in
                if opaque { background(rect) } else { logoLayer(rect, fraction: 0.72) }
            }, "\(dir)/Content.imageset/\(file)")
            images.append(["filename": file, "idiom": "tv", "scale": "\(scale)x"])
        }
        json(["images": images, "info": info], "\(dir)/Content.imageset/Contents.json")
    }
}

/// Image du haut de l'écran d'accueil de tvOS.
func shelf(_ name: String, _ w: Int, _ h: Int) {
    var images: [[String: String]] = []
    for scale in [1, 2] {
        let file = "shelf@\(scale)x.png"
        write(png(w * scale, h * scale, opaque: true) { rect in
            background(rect)
            logoLayer(rect, fraction: 0.34 * 1920 / CGFloat(w))
        }, "\(name).imageset/\(file)")
        images.append(["filename": file, "idiom": "tv", "scale": "\(scale)x"])
    }
    json(["images": images, "info": info], "\(name).imageset/Contents.json")
}

try? FileManager.default.removeItem(at: brand)
stack("App Icon", 400, 240, scales: [1, 2])
stack("App Icon - App Store", 1280, 768, scales: [1])
shelf("Top Shelf Image", 1920, 720)
shelf("Top Shelf Image Wide", 2320, 720)
json(["assets": [
    ["filename": "App Icon - App Store.imagestack", "idiom": "tv", "role": "primary-app-icon", "size": "1280x768"],
    ["filename": "App Icon.imagestack", "idiom": "tv", "role": "primary-app-icon", "size": "400x240"],
    ["filename": "Top Shelf Image Wide.imageset", "idiom": "tv", "role": "top-shelf-image-wide", "size": "2320x720"],
    ["filename": "Top Shelf Image.imageset", "idiom": "tv", "role": "top-shelf-image", "size": "1920x720"],
], "info": info], "Contents.json")
print("icônes écrites dans \(brand.path)")
