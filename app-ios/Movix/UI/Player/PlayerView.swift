import AVKit
import SwiftUI

struct PlayerView: View {
  @Environment(\.dismiss) private var dismiss
  @StateObject private var viewModel: PlayerViewModel
  @State private var showSourcesSheet = false
  @State private var showChrome = true
  @State private var hideChromeTask: Task<Void, Never>?

  init(request: PlayRequest, container: AppContainer) {
    _viewModel = StateObject(wrappedValue: PlayerViewModel(request: request, container: container))
  }

  var body: some View {
    ZStack {
      Color.black.ignoresSafeArea()

      // Le tap est capté côté UIKit : AVPlayerViewController absorbe les
      // gestes SwiftUI posés sur la vue.
      AVPlayerViewControllerRepresentable(player: viewModel.engine.player) {
        toggleChrome()
      }
      .ignoresSafeArea()

      statusOverlay

      if showChrome {
        VStack {
          topBar
          Spacer()
        }
        .transition(.opacity)
      }
    }
    .sheet(isPresented: $showSourcesSheet) {
      sourcesSheet
    }
    .task {
      await viewModel.start()
    }
    .onChange(of: viewModel.phase) { _ in
      revealChrome()
    }
    .onChange(of: showSourcesSheet) { _ in
      revealChrome()
    }
    .onDisappear {
      hideChromeTask?.cancel()
      viewModel.stop()
    }
  }

  /// La barre du haut reste visible pendant le chargement, une erreur ou le
  /// choix de source ; en lecture elle disparaît après quelques secondes,
  /// comme les contrôles natifs, et un tap la fait revenir.
  private func revealChrome() {
    withAnimation(.easeInOut(duration: 0.2)) { showChrome = true }
    scheduleChromeHide()
  }

  private func toggleChrome() {
    if showChrome, viewModel.phase == .playing, !showSourcesSheet {
      hideChromeTask?.cancel()
      withAnimation(.easeInOut(duration: 0.2)) { showChrome = false }
    } else {
      revealChrome()
    }
  }

  private func scheduleChromeHide() {
    hideChromeTask?.cancel()
    guard viewModel.phase == .playing, !showSourcesSheet else { return }
    hideChromeTask = Task { @MainActor in
      try? await Task.sleep(nanoseconds: 3_500_000_000)
      guard !Task.isCancelled, viewModel.phase == .playing, !showSourcesSheet else { return }
      withAnimation(.easeInOut(duration: 0.3)) { showChrome = false }
    }
  }

  private var topBar: some View {
    HStack(spacing: 12) {
      Button {
        viewModel.stop()
        dismiss()
      } label: {
        Image(systemName: "xmark")
          .font(.system(size: 16, weight: .bold))
          .foregroundColor(MovixColors.text)
          .frame(width: 38, height: 38)
          .background(.black.opacity(0.65))
          .clipShape(Circle())
      }

      VStack(alignment: .leading, spacing: 2) {
        Text(viewModel.request.title)
          .font(MovixFonts.display(16, extraBold: false))
          .foregroundColor(MovixColors.text)
          .lineLimit(1)

        if let s = viewModel.request.season, let e = viewModel.request.episode {
          Text("S\(s) E\(e)" + (viewModel.request.episodeTitle.map { " · \($0)" } ?? ""))
            .font(MovixFonts.body(12))
            .foregroundColor(MovixColors.soft)
            .lineLimit(1)
        }
      }

      Spacer()

      if !viewModel.playableSources.isEmpty {
        Button {
          showSourcesSheet = true
        } label: {
          HStack(spacing: 6) {
            Image(systemName: "square.stack.3d.up")
            Text(viewModel.selectedSource?.label ?? "Sources")
              .lineLimit(1)
          }
          .font(MovixFonts.body(12.5, weight: .semibold))
          .foregroundColor(MovixColors.text)
          .padding(.horizontal, 12)
          .padding(.vertical, 8)
          .background(.black.opacity(0.65))
          .clipShape(Capsule())
        }
      }

      Menu {
        ForEach([Float(0.75), 1.0, 1.25, 1.5, 2.0], id: \.self) { rate in
          Button {
            viewModel.engine.setRate(rate)
            scheduleChromeHide()
          } label: {
            if viewModel.engine.playbackRate == rate {
              Label("\(rate, specifier: "%.2g")×", systemImage: "checkmark")
            } else {
              Text("\(rate, specifier: "%.2g")×")
            }
          }
        }
      } label: {
        Text("\(viewModel.engine.playbackRate, specifier: "%.2g")×")
          .font(MovixFonts.body(12.5, weight: .semibold))
          .foregroundColor(MovixColors.text)
          .padding(.horizontal, 10)
          .padding(.vertical, 8)
          .background(.black.opacity(0.65))
          .clipShape(Capsule())
      }
    }
    .padding(.horizontal, 16)
    .padding(.top, 12)
  }

  @ViewBuilder
  private var statusOverlay: some View {
    switch viewModel.phase {
    case .searchingSources:
      loadingOverlay("Recherche des sources…")
    case let .preparingStream(name):
      loadingOverlay("Chargement de \(name)…")
    case .playing:
      EmptyView()
    case let .error(message):
      VStack(spacing: 14) {
        Image(systemName: "exclamationmark.triangle.fill")
          .font(.largeTitle)
          .foregroundColor(MovixColors.red)
        Text(message)
          .font(MovixFonts.body(14))
          .foregroundColor(MovixColors.text)
          .multilineTextAlignment(.center)
          .padding(.horizontal, 24)
        HStack(spacing: 12) {
          if !viewModel.playableSources.isEmpty {
            Button("Changer de source") {
              showSourcesSheet = true
            }
            .font(MovixFonts.body(14, weight: .semibold))
            .foregroundColor(MovixColors.ink)
            .padding(.horizontal, 16)
            .padding(.vertical, 10)
            .background(MovixColors.text)
            .clipShape(Capsule())
          }
          Button("Fermer") {
            dismiss()
          }
          .font(MovixFonts.body(14, weight: .semibold))
          .foregroundColor(MovixColors.text)
          .padding(.horizontal, 16)
          .padding(.vertical, 10)
          .background(MovixColors.panel)
          .clipShape(Capsule())
        }
      }
      .padding(24)
      .background(MovixColors.ink.opacity(0.92))
      .clipShape(RoundedRectangle(cornerRadius: 16, style: .continuous))
      .padding(24)
    }
  }

  private func loadingOverlay(_ label: String) -> some View {
    VStack(spacing: 12) {
      ProgressView()
        .tint(MovixColors.red)
        .scaleEffect(1.2)
      Text(label)
        .font(MovixFonts.body(13.5, weight: .medium))
        .foregroundColor(MovixColors.text)
    }
    .padding(.horizontal, 24)
    .padding(.vertical, 18)
    .background(.black.opacity(0.78))
    .clipShape(RoundedRectangle(cornerRadius: 14, style: .continuous))
  }

  private var sourcesSheet: some View {
    NavigationView {
      List {
        ForEach(viewModel.playableSources) { source in
          Button {
            showSourcesSheet = false
            Task { await viewModel.select(source: source) }
          } label: {
            HStack {
              VStack(alignment: .leading, spacing: 3) {
                Text(source.label)
                  .font(MovixFonts.body(14.5, weight: .semibold))
                  .foregroundColor(MovixColors.text)
                HStack(spacing: 6) {
                  Text(source.provider.label)
                  if let lang = source.langLabel {
                    Text("· \(lang)")
                  }
                  if let quality = source.quality {
                    Text("· \(quality)")
                  }
                }
                .font(MovixFonts.body(12))
                .foregroundColor(MovixColors.muted)
              }
              Spacer()
              if viewModel.selectedSource?.id == source.id {
                Image(systemName: "checkmark.circle.fill")
                  .foregroundColor(MovixColors.red)
              }
            }
          }
        }
      }
      .navigationTitle("Sources (\(viewModel.playableSources.count))")
      .navigationBarTitleDisplayMode(.inline)
      .toolbar {
        ToolbarItem(placement: .cancellationAction) {
          Button("Fermer") { showSourcesSheet = false }
        }
      }
    }
  }
}

private struct AVPlayerViewControllerRepresentable: UIViewControllerRepresentable {
  let player: AVPlayer
  let onTap: () -> Void

  func makeCoordinator() -> Coordinator { Coordinator(onTap: onTap) }

  func makeUIViewController(context: Context) -> AVPlayerViewController {
    let controller = AVPlayerViewController()
    let tap = UITapGestureRecognizer(
      target: context.coordinator,
      action: #selector(Coordinator.handleTap)
    )
    tap.cancelsTouchesInView = false
    tap.delegate = context.coordinator
    controller.view.addGestureRecognizer(tap)
    controller.player = player
    controller.allowsPictureInPicturePlayback = true
    controller.canStartPictureInPictureAutomaticallyFromInline = true
    controller.showsPlaybackControls = true
    return controller
  }

  func updateUIViewController(_ controller: AVPlayerViewController, context: Context) {
    context.coordinator.onTap = onTap
    if controller.player !== player {
      controller.player = player
    }
  }

  final class Coordinator: NSObject, UIGestureRecognizerDelegate {
    var onTap: () -> Void

    init(onTap: @escaping () -> Void) { self.onTap = onTap }

    @objc func handleTap() { onTap() }

    // Laisse les contrôles natifs (play, barre de progression) recevoir le tap.
    func gestureRecognizer(
      _ gestureRecognizer: UIGestureRecognizer,
      shouldRecognizeSimultaneouslyWith otherGestureRecognizer: UIGestureRecognizer
    ) -> Bool {
      true
    }
  }
}
