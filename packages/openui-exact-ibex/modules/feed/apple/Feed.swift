// The `local/feed` provider on iOS and macOS: `openui-feed` reads one OpenUI
// Lang SSE stream per distinct `endpoint` and reports the program so far as
// `partial(value)`, at most every 50 ms, the whole program as
// `complete(value)` on the server's `end` event, and any failure as `problem()`.
// The view itself is an empty native view.
import ExactAppModules
import Foundation

final class FeedModule: ExactModule {
  override class var views: [String: ExactNativeFactory] {
    [FeedView.tag: FeedView.factory { _, events in FeedView(events: events) }]
  }
}

private final class FeedView: LocalFeed_OpenuiFeed {
  private static let interval: Duration = .milliseconds(50)

  private let blank = ExactNativeView(frame: .zero)
  private var endpoint: String?
  /// Bumped whenever the current read stops, so results from an older read are dropped.
  private var generation: UInt64 = 0
  private var reader: Task<Void, Never>?
  private var flush: Task<Void, Never>?
  private var text = ""
  private var dirty = false
  private var lastPartial: ContinuousClock.Instant?

  override var view: ExactNativeView { blank }

  override func update(_ props: Props) {
    guard props.endpoint != endpoint else { return }
    endpoint = props.endpoint
    stop()
    guard !props.endpoint.isEmpty else { return }
    let generation = self.generation
    let sink: @MainActor @Sendable (FeedSignal) -> Void = { [weak self] signal in
      self?.receive(signal, generation)
    }
    guard let url = FeedStream.url(props.endpoint) else {
      // Report after the update returns, never while the host is applying props.
      reader = Task { sink(.problem) }
      return
    }
    reader = Task.detached(priority: .userInitiated) { await FeedStream.run(url, sink) }
  }

  override func destroy() {
    endpoint = nil
    stop()
  }

  private func stop() {
    generation &+= 1
    reader?.cancel()
    reader = nil
    flush?.cancel()
    flush = nil
    text = ""
    dirty = false
    lastPartial = nil
  }

  private func receive(_ signal: FeedSignal, _ generation: UInt64) {
    guard generation == self.generation else { return }
    switch signal {
    case .delta(let piece):
      text += piece
      dirty = true
      schedule()
    case .complete:
      let program = text
      stop()
      try? emitComplete(program)
    case .problem:
      stop()
      try? emitProblem()
    }
  }

  /// Emits the first partial at once, then at most one per interval, always ending on the latest text.
  private func schedule() {
    guard flush == nil else { return }
    if let last = lastPartial, ContinuousClock.now < last + Self.interval {
      let generation = self.generation
      flush = Task { [weak self] in
        try? await Task.sleep(until: last + Self.interval, clock: .continuous)
        self?.flushPartial(generation)
      }
    } else {
      emitPending()
    }
  }

  private func flushPartial(_ generation: UInt64) {
    guard generation == self.generation else { return }
    flush = nil
    emitPending()
  }

  private func emitPending() {
    guard dirty else { return }
    dirty = false
    lastPartial = .now
    try? emitPartial(text)
  }
}
