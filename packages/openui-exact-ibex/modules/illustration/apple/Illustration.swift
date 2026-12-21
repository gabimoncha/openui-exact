// The `local/illustration` provider on iOS and macOS: `openui-drawing` paints
// a validated `SvgProps` row with Core Graphics, and `openui-map` shows a
// validated journey with MapKit. Both report a pick as `picked(value)`.
import ExactAppModules
import Foundation

final class IllustrationModule: ExactModule {
  override class var views: [String: ExactNativeFactory] {
    [
      DrawingView.tag: DrawingView.factory { module, events in
        DrawingView(context: module.context, events: events)
      },
      MapView.tag: MapView.factory { _, events in MapView(events: events) },
    ]
  }
}

private final class DrawingView: LocalIllustration_OpenuiDrawing {
  private let canvas: DrawingCanvas
  override var view: ExactNativeView { canvas }

  init(context: ExactModuleContext, events: ExactNativeEvents) {
    canvas = DrawingCanvas(context: context)
    super.init(events: events)
    canvas.onPick = { [weak self] label in try? self?.emitPicked(label) }
    canvas.onSize = { [weak self] size in self?.events.intrinsicSize(size) }
  }

  override func update(_ props: Props) {
    canvas.load(props.payload)
  }

  override func destroy() {
    canvas.stop()
  }
}

private final class MapView: LocalIllustration_OpenuiMap {
  private let route = JourneyMap()
  override var view: ExactNativeView { route.map }

  override init(events: ExactNativeEvents) {
    super.init(events: events)
    route.onPick = { [weak self] label in try? self?.emitPicked(label) }
  }

  override func update(_ props: Props) {
    route.update(geography: props.geography, selected: props.selected, command: props.command)
  }

  override func destroy() {
    route.stop()
  }
}
