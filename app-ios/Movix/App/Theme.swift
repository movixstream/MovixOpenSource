import SwiftUI
import UIKit

/// Palette et typographie Movix (alignées sur `app-tv/.../Theme.kt`).
enum MovixColors {
  static let ink = Color(red: 0x0A / 255, green: 0x0A / 255, blue: 0x0A / 255)
  static let panel = Color(red: 0x15 / 255, green: 0x15 / 255, blue: 0x15 / 255)
  static let elevated = Color(red: 0x1D / 255, green: 0x1D / 255, blue: 0x1D / 255)
  static let line = Color(red: 0x2A / 255, green: 0x2A / 255, blue: 0x2A / 255)
  static let text = Color(red: 0xF4 / 255, green: 0xF4 / 255, blue: 0xF0 / 255)
  static let soft = Color(red: 0xD2 / 255, green: 0xD2 / 255, blue: 0xCE / 255)
  static let muted = Color(red: 0xA1 / 255, green: 0xA1 / 255, blue: 0xA1 / 255)
  static let dim = Color(red: 0x6B / 255, green: 0x6B / 255, blue: 0x6B / 255)
  static let red = Color(red: 0xDC / 255, green: 0x26 / 255, blue: 0x26 / 255)
  static let gold = Color(red: 0xE8 / 255, green: 0xC4 / 255, blue: 0x68 / 255)
  static let chip = Color.white.opacity(0.12)
}

enum MovixFonts {
  private static let displayPostScript = "BricolageGrotesque-96ptExtraBold"
  private static let bodyPostScript = "InstrumentSans-Regular"

  static func display(_ size: CGFloat, extraBold: Bool = true) -> Font {
    if UIFont(name: displayPostScript, size: size) != nil {
      return Font.custom(displayPostScript, size: size)
        .weight(extraBold ? .heavy : .bold)
    }
    return .system(size: size, weight: extraBold ? .heavy : .bold, design: .rounded)
  }

  static func body(_ size: CGFloat, weight: Font.Weight = .regular) -> Font {
    if UIFont(name: bodyPostScript, size: size) != nil {
      return Font.custom(bodyPostScript, size: size).weight(weight)
    }
    return .system(size: size, weight: weight)
  }
}

struct MovixMarkView: View {
  var size: CGFloat = 24

  var body: some View {
    HStack(spacing: 1) {
      Text("[")
        .foregroundColor(MovixColors.red)
      Text("M")
        .foregroundColor(MovixColors.text)
      Text("]")
        .foregroundColor(MovixColors.red)
    }
    .font(MovixFonts.display(size))
  }
}
