import SwiftUI
import UIKit

final class ImageMemoryCache {
  static let shared = ImageMemoryCache()
  private let cache: NSCache<NSURL, UIImage> = {
    let c = NSCache<NSURL, UIImage>()
    c.countLimit = 300
    c.totalCostLimit = 96 * 1024 * 1024
    return c
  }()

  func image(for url: URL) -> UIImage? {
    cache.object(forKey: url as NSURL)
  }

  func insert(_ image: UIImage, for url: URL) {
    let cost = Int(image.size.width * image.size.height * image.scale * 4)
    cache.setObject(image, forKey: url as NSURL, cost: cost)
  }
}

struct AsyncCachedImage<Placeholder: View>: View {
  let url: URL?
  let contentMode: ContentMode
  @ViewBuilder let placeholder: () -> Placeholder

  @State private var loadedImage: UIImage?
  @State private var loadedURL: URL?

  init(
    url: URL?,
    contentMode: ContentMode = .fill,
    @ViewBuilder placeholder: @escaping () -> Placeholder = {
      Rectangle().fill(MovixColors.panel)
    }
  ) {
    self.url = url
    self.contentMode = contentMode
    self.placeholder = placeholder
  }

  var body: some View {
    Group {
      if let image = currentImage {
        Image(uiImage: image)
          .resizable()
          .aspectRatio(contentMode: contentMode)
      } else {
        placeholder()
      }
    }
    .task(id: url) {
      await fetchIfNeeded()
    }
  }

  private var currentImage: UIImage? {
    if let url, let cached = ImageMemoryCache.shared.image(for: url) {
      return cached
    }
    return loadedURL == url ? loadedImage : nil
  }

  private func fetchIfNeeded() async {
    guard let url else {
      loadedImage = nil
      loadedURL = nil
      return
    }
    if let cached = ImageMemoryCache.shared.image(for: url) {
      loadedImage = cached
      loadedURL = url
      return
    }
    do {
      let (data, response) = try await URLSession.shared.data(from: url)
      guard let http = response as? HTTPURLResponse,
            (200..<300).contains(http.statusCode),
            let image = UIImage(data: data) else {
        return
      }
      ImageMemoryCache.shared.insert(image, for: url)
      if !Task.isCancelled {
        loadedImage = image
        loadedURL = url
      }
    } catch {
      // Ignore canceled or transient image loads
    }
  }
}
