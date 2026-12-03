import Combine
import Foundation

@MainActor
final class PlayerViewModel: ObservableObject {
  enum Phase: Equatable {
    case searchingSources
    case preparingStream(String)
    case playing
    case error(String)
  }

  @Published private(set) var phase: Phase = .searchingSources
  @Published private(set) var playableSources: [PlaybackSource] = []
  @Published private(set) var selectedSource: PlaybackSource?
  @Published private(set) var totalFoundCount = 0

  let engine = NativePlayerEngine()
  let request: PlayRequest

  private let container: AppContainer
  private var triedSourceIds = Set<String>()
  private var cancellables = Set<AnyCancellable>()
  private var lastSavedAt: Date = .distantPast

  init(request: PlayRequest, container: AppContainer) {
    self.request = request
    self.container = container

    engine.$state
      .receive(on: RunLoop.main)
      .sink { [weak self] state in
        self?.handleEngineState(state)
      }
      .store(in: &cancellables)

    engine.$currentTime
      .receive(on: RunLoop.main)
      .sink { [weak self] _ in
        self?.saveProgressIfNeeded(force: false)
      }
      .store(in: &cancellables)
  }

  func start() async {
    phase = .searchingSources
    let all = await container.sources.load(
      req: request,
      vipKey: container.library.effectiveVipKey
    )
    totalFoundCount = all.count
    let candidates = SourceSelector.playable(all, prefer: container.library.preferredLang)
    playableSources = candidates

    guard let first = candidates.first else {
      if container.library.effectiveVipKey == nil, !all.isEmpty {
        phase = .error("Sources trouvées (\(all.count)), mais la lecture directe sans navigateur nécessite une clé VIP dans Réglages (sauf Vodix/KissKH).")
      } else {
        phase = .error("Aucune source disponible pour ce titre.")
      }
      return
    }

    await select(source: first)
  }

  func select(source: PlaybackSource) async {
    triedSourceIds.insert(source.id)
    selectedSource = source
    phase = .preparingStream(source.label)
    let savedPos = container.library.progress(for: request.progressKey)?.position ?? 0
    await engine.load(source: source, resumeAt: savedPos)
  }

  func stop() {
    saveProgressIfNeeded(force: true)
    engine.stop()
  }

  private func handleEngineState(_ state: NativePlayerEngine.State) {
    switch state {
    case .idle, .loading:
      break
    case .ready:
      phase = .playing
    case let .failed(reason):
      if let next = playableSources.first(where: { !triedSourceIds.contains($0.id) }) {
        Task {
          await select(source: next)
        }
      } else {
        phase = .error(reason)
      }
    }
  }

  private func saveProgressIfNeeded(force: Bool) {
    let position = engine.currentTime
    guard position >= 3 else { return }
    let now = Date()
    if !force, now.timeIntervalSince(lastSavedAt) < 5 {
      return
    }
    lastSavedAt = now
    let item = MediaItem(
      id: request.tmdbId,
      type: request.type,
      title: request.title,
      posterPath: request.posterPath,
      backdropPath: request.backdropPath,
      overview: "",
      rating: nil,
      year: nil,
      adult: false
    )
    container.library.saveProgress(
      req: request,
      item: item,
      position: position,
      duration: engine.duration
    )
  }
}
