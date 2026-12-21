// `openui-drawing`: one `SvgProps` row (packages/openui-exact/src/schema.ts),
// as the Svg adapter flattened it, painted with Core Graphics and Core Text.
// Each layer and each group inside it composites as one, as SVG composites a
// `g`. A Motion layer orbits the viewBox centre or pulses; an InteractiveSvg
// layer with a label reports a tap on its shapes as that label.
import CoreGraphics
import CoreText
import ExactAppModules
import Foundation
import QuartzCore

#if os(macOS)
  import AppKit
  typealias PlatformView = NSView
  typealias PlatformFont = NSFont
#else
  import UIKit
  typealias PlatformView = UIView
  typealias PlatformFont = UIFont
#endif

/// The fields of `SvgProps` this host draws from. Every field is optional so a
/// partial row draws what it has.
private struct SvgRow: Decodable {
  struct Group: Decodable {
    var id: String?
    var transform: String?
    var opacity: Double?
    var start: Int?
    var count: Int?
  }
  struct Shape: Decodable {
    var kind: String?
    var d: String?
    var x, y, width, height, r, rx, ry, x2, y2, strokeWidth, opacity, size: Double?
    var fill, stroke, text, points, transform, anchor, weight: String?
  }
  struct Track: Decodable {
    var effect: String?
    var durationMs: Double?
    var offsetMs: Double?
  }
  var viewBox: String?
  var width, height: Double?
  var cssHeight: String?
  var shapes: [Shape]?
  var layers: [Group]?
  var groups: [Group]?
  var parts: [String]?
  var active: [String]?
  var tracks: [Track]?
  var playing: Bool?
  var elapsedMs: Double?
}

/// A drawable shape: a path to fill and stroke, or a line of text.
private struct Mark {
  var path: CGPath?
  var line: CTLine?
  var origin = CGPoint.zero
  var bounds = CGRect.null
  var fill: PlatformColor?
  var stroke: PlatformColor?
  var lineWidth: CGFloat = 0
  var opacity: CGFloat = 1
  var transform = CGAffineTransform.identity
}

private struct Group {
  var transform = CGAffineTransform.identity
  var opacity: CGFloat = 1
  var marks: [Mark] = []
}

private struct Layer {
  var transform = CGAffineTransform.identity
  var opacity: CGFloat = 1
  var groups: [Group] = []
  var label = ""
  var effect = ""
  var durationMs: Double = 0
  var offsetMs: Double = 0
}

private struct Scene {
  var box = CGRect(x: 0, y: 0, width: 24, height: 24)
  var layers: [Layer] = []
  var active: Set<String> = []
  var playing = false
  var elapsedMs: Double = 0
  var fixedHeight: CGFloat?

  var animated: Bool { playing && layers.contains { !$0.effect.isEmpty } }

  /// Bounds on what one row may cost to draw; the adapter's own limits are lower in practice.
  static let maxShapes = 8192
  static let maxText = 4096

  init() {}

  init?(_ payload: String) {
    guard !payload.isEmpty,
      let row = try? JSONDecoder().decode(SvgRow.self, from: Data(payload.utf8))
    else { return nil }
    var s = SvgScanner(row.viewBox ?? "")
    let v = s.numbers()
    if v.count == 4, v[2] > 0, v[3] > 0 {
      box = CGRect(x: v[0], y: v[1], width: v[2], height: v[3])
    } else if let w = row.width, let h = row.height, w > 0, h > 0, w.isFinite, h.isFinite {
      box = CGRect(x: 0, y: 0, width: w, height: h)
    }
    if let css = row.cssHeight, css.hasSuffix("px"), let px = Double(css.dropLast(2)), px > 0 {
      fixedHeight = CGFloat(px)
    }
    let shapes = Array((row.shapes ?? []).prefix(Self.maxShapes))
    let groups = row.groups ?? []
    let tracks = row.tracks ?? []
    let parts = row.parts ?? []
    for (index, l) in (row.layers ?? []).enumerated() {
      var layer = Layer()
      layer.transform = SvgGeometry.transform(l.transform ?? "")
      layer.opacity = Self.unit(l.opacity)
      layer.label = index < parts.count ? parts[index] : ""
      if index < tracks.count, let effect = tracks[index].effect,
        effect == "orbit" || effect == "pulse",
        let duration = tracks[index].durationMs, duration.isFinite, duration > 0
      {
        layer.effect = effect
        layer.durationMs = duration
        let offset = tracks[index].offsetMs ?? 0
        layer.offsetMs = offset.isFinite ? offset : 0
      }
      for g in Self.slice(groups, l.start, l.count) {
        var group = Group()
        group.transform = SvgGeometry.transform(g.transform ?? "")
        group.opacity = Self.unit(g.opacity)
        group.marks = Self.slice(shapes, g.start, g.count).compactMap(Self.mark)
        layer.groups.append(group)
      }
      layers.append(layer)
    }
    active = Set(row.active ?? [])
    playing = row.playing ?? false
    let elapsed = row.elapsedMs ?? 0
    elapsedMs = elapsed.isFinite ? max(0, elapsed) : 0
  }

  private static func unit(_ value: Double?) -> CGFloat {
    guard let value, value.isFinite else { return 1 }
    return CGFloat(min(1, max(0, value)))
  }

  private static func slice<T>(_ items: [T], _ start: Int?, _ count: Int?) -> ArraySlice<T> {
    let from = min(max(0, start ?? 0), items.count)
    let to = min(items.count, from + max(0, count ?? 0))
    return items[from..<to]
  }

  private static func number(_ value: Double?) -> CGFloat? {
    guard let value, value.isFinite else { return value == nil ? 0 : nil }
    return CGFloat(value)
  }

  private static func mark(_ s: SvgRow.Shape) -> Mark? {
    guard let x = number(s.x), let y = number(s.y), let w = number(s.width),
      let h = number(s.height), let r = number(s.r), let rx = number(s.rx),
      let ry = number(s.ry), let x2 = number(s.x2), let y2 = number(s.y2)
    else { return nil }
    var mark = Mark()
    mark.fill = SvgPaint.color(s.fill ?? "none")
    mark.stroke = SvgPaint.color(s.stroke ?? "none")
    mark.lineWidth = max(0, number(s.strokeWidth) ?? 0)
    mark.opacity = unit(s.opacity)
    mark.transform = SvgGeometry.transform(s.transform ?? "")
    switch s.kind ?? "" {
    case "circle":
      guard r > 0 else { return nil }
      mark.path = CGPath(ellipseIn: CGRect(x: x - r, y: y - r, width: 2 * r, height: 2 * r), transform: nil)
    case "ellipse":
      guard rx > 0, ry > 0 else { return nil }
      mark.path = CGPath(
        ellipseIn: CGRect(x: x - rx, y: y - ry, width: 2 * rx, height: 2 * ry), transform: nil)
    case "rect":
      guard w > 0, h > 0 else { return nil }
      // SVG takes a missing ry from rx, and clamps both to half the side.
      let cx = min(max(0, rx), w / 2)
      let cy = min(max(0, ry > 0 ? ry : rx), h / 2)
      let rect = CGRect(x: x, y: y, width: w, height: h)
      mark.path =
        cx > 0 && cy > 0
        ? CGPath(roundedRect: rect, cornerWidth: cx, cornerHeight: cy, transform: nil)
        : CGPath(rect: rect, transform: nil)
    case "line":
      let path = CGMutablePath()
      path.move(to: CGPoint(x: x, y: y))
      path.addLine(to: CGPoint(x: x2, y: y2))
      mark.path = path
    case "path":
      mark.path = SvgGeometry.path(s.d ?? "")
    case "polyline", "polygon":
      mark.path = SvgGeometry.polyline(s.points ?? "", closed: s.kind == "polygon")
    case "text":
      let text = String((s.text ?? "").prefix(maxText))
      guard !text.isEmpty else { return nil }
      let size = max(1, number(s.size) ?? 12)
      let weight: PlatformFont.Weight =
        s.weight == "semibold" ? .semibold : s.weight == "medium" ? .medium : .regular
      let font = PlatformFont.systemFont(ofSize: size, weight: weight)
      let attributes: [NSAttributedString.Key: Any] = [
        .font: font,
        NSAttributedString.Key(kCTForegroundColorFromContextAttributeName as String): true,
      ]
      let line = CTLineCreateWithAttributedString(NSAttributedString(string: text, attributes: attributes))
      var ascent: CGFloat = 0
      var descent: CGFloat = 0
      let width = CGFloat(CTLineGetTypographicBounds(line, &ascent, &descent, nil))
      let shift = s.anchor == "middle" ? width / 2 : s.anchor == "end" ? width : 0
      mark.line = line
      mark.origin = CGPoint(x: x - shift, y: y)
      mark.bounds = CGRect(x: x - shift, y: y - ascent, width: width, height: ascent + descent)
      mark.stroke = nil
    default:
      return nil
    }
    if mark.line == nil {
      guard let path = mark.path else { return nil }
      mark.bounds = path.boundingBoxOfPath
    }
    return mark
  }
}

/// The view that paints a scene and reports taps on labelled layers.
final class DrawingCanvas: PlatformView {
  var onPick: ((String) -> Void)?
  var onSize: ((CGSize) -> Void)?
  private let context: ExactModuleContext
  private var payload = ""
  private var scene = Scene()
  private var loadedAt = CACurrentMediaTime()
  private var ticket: ExactTicket?
  private var reported = CGSize.zero

  init(context: ExactModuleContext) {
    self.context = context
    super.init(frame: .zero)
    #if os(macOS)
      wantsLayer = true
      layerContentsRedrawPolicy = .onSetNeedsDisplay
      addGestureRecognizer(NSClickGestureRecognizer(target: self, action: #selector(tap(_:))))
      setAccessibilityElement(true)
      setAccessibilityRole(.image)
    #else
      isOpaque = false
      backgroundColor = .clear
      contentMode = .redraw
      addGestureRecognizer(UITapGestureRecognizer(target: self, action: #selector(tap(_:))))
      isAccessibilityElement = true
      accessibilityTraits = .image
      if #available(iOS 17.0, *) {
        registerForTraitChanges([UITraitUserInterfaceStyle.self, UITraitAccessibilityContrast.self]) {
          (view: DrawingCanvas, _) in view.setNeedsDisplay()
        }
      }
    #endif
  }

  @available(*, unavailable)
  required init?(coder: NSCoder) { fatalError("init(coder:) is unavailable") }

  func load(_ next: String) {
    guard next != payload else { return }
    payload = next
    scene = Scene(next) ?? Scene()
    loadedAt = CACurrentMediaTime()
    let labels = scene.layers.map(\.label).filter { !$0.isEmpty }
    let summary = labels.isEmpty ? "Drawing" : "Drawing: " + labels.joined(separator: ", ")
    #if os(macOS)
      setAccessibilityLabel(summary)
      needsDisplay = true
    #else
      accessibilityLabel = summary
      setNeedsDisplay()
    #endif
    reportSize()
    schedule()
  }

  func stop() {
    ticket?.stop()
    ticket = nil
    onPick = nil
    onSize = nil
  }

  // MARK: Time

  private var reduceMotion: Bool {
    #if os(macOS)
      NSWorkspace.shared.accessibilityDisplayShouldReduceMotion
    #else
      UIAccessibility.isReduceMotionEnabled
    #endif
  }

  private var elapsedMs: Double {
    guard scene.playing, !reduceMotion else { return scene.elapsedMs }
    return scene.elapsedMs + (CACurrentMediaTime() - loadedAt) * 1000
  }

  /// Runs the frame clock only while a visible drawing has a playing track.
  private func schedule() {
    let run = scene.animated && !reduceMotion && window != nil && onPick != nil
    if run, ticket == nil {
      ticket = context.frames { [weak self] _ in
        guard let self else { return }
        #if os(macOS)
          self.needsDisplay = true
        #else
          self.setNeedsDisplay()
        #endif
      }
    } else if !run {
      ticket?.stop()
      ticket = nil
    }
  }

  #if os(macOS)
    override var isFlipped: Bool { true }
    override func viewDidMoveToWindow() {
      super.viewDidMoveToWindow()
      schedule()
    }
    override func viewDidChangeEffectiveAppearance() {
      super.viewDidChangeEffectiveAppearance()
      needsDisplay = true
    }
    override func layout() {
      super.layout()
      reportSize()
    }
  #else
    override func didMoveToWindow() {
      super.didMoveToWindow()
      schedule()
    }
    override func layoutSubviews() {
      super.layoutSubviews()
      reportSize()
    }
  #endif

  /// The drawing's height at the current width, from the viewBox or the program's fixed height.
  private func reportSize() {
    let width = bounds.width
    guard width > 0, !scene.layers.isEmpty else { return }
    let height = scene.fixedHeight ?? width * scene.box.height / scene.box.width
    let size = CGSize(width: width, height: height.rounded())
    guard abs(size.height - reported.height) > 0.5 || abs(size.width - reported.width) > 0.5 else {
      return
    }
    reported = size
    onSize?(size)
  }

  // MARK: Geometry

  /// The viewBox fitted and centred in the view (`preserveAspectRatio="xMidYMid meet"`).
  private var fit: CGAffineTransform {
    let box = scene.box
    let scale = min(bounds.width / box.width, bounds.height / box.height)
    guard scale.isFinite, scale > 0 else { return .identity }
    let dx = (bounds.width - box.width * scale) / 2 - box.minX * scale
    let dy = (bounds.height - box.height * scale) / 2 - box.minY * scale
    return CGAffineTransform(a: scale, b: 0, c: 0, d: scale, tx: dx, ty: dy)
  }

  /// A layer's track at `elapsed`: an extra transform and an opacity factor.
  private func motion(_ layer: Layer, _ elapsed: Double) -> (CGAffineTransform, CGFloat) {
    guard !layer.effect.isEmpty else { return (.identity, 1) }
    let cycle = (elapsed + layer.offsetMs).truncatingRemainder(dividingBy: layer.durationMs)
    let phase = CGFloat(cycle / layer.durationMs)
    if layer.effect == "pulse" { return (.identity, 0.15 + 1.7 * abs(phase - 0.5)) }
    let centre = CGPoint(x: scene.box.midX, y: scene.box.midY)
    return (SvgGeometry.rotation(phase * 360, about: centre), 1)
  }

  // MARK: Drawing

  #if os(macOS)
    override func draw(_ dirtyRect: NSRect) {
      guard let ctx = NSGraphicsContext.current?.cgContext else { return }
      effectiveAppearance.performAsCurrentDrawingAppearance { self.paint(ctx) }
    }
    private func cg(_ color: PlatformColor) -> CGColor { color.cgColor }
  #else
    override func draw(_ rect: CGRect) {
      guard let ctx = UIGraphicsGetCurrentContext() else { return }
      paint(ctx)
    }
    private func cg(_ color: PlatformColor) -> CGColor {
      color.resolvedColor(with: traitCollection).cgColor
    }
  #endif

  private func paint(_ ctx: CGContext) {
    guard !scene.layers.isEmpty else { return }
    let elapsed = elapsedMs
    ctx.saveGState()
    ctx.concatenate(fit)
    ctx.setLineJoin(.miter)
    ctx.setLineCap(.butt)
    ctx.setMiterLimit(4)
    for layer in scene.layers {
      let (spin, pulse) = motion(layer, elapsed)
      composite(ctx, spin, layer.transform, layer.opacity * pulse) {
        for group in layer.groups {
          composite(ctx, .identity, group.transform, group.opacity) {
            for mark in group.marks { draw(ctx, mark) }
          }
        }
      }
    }
    ctx.restoreGState()
  }

  /// Draws `body` under `outer` then `inner`, as one composited layer when translucent.
  private func composite(
    _ ctx: CGContext, _ outer: CGAffineTransform, _ inner: CGAffineTransform, _ opacity: CGFloat,
    _ body: () -> Void
  ) {
    guard opacity > 0 else { return }
    ctx.saveGState()
    ctx.concatenate(outer)
    ctx.concatenate(inner)
    if opacity < 1 {
      ctx.setAlpha(opacity)
      ctx.beginTransparencyLayer(auxiliaryInfo: nil)
    }
    body()
    if opacity < 1 { ctx.endTransparencyLayer() }
    ctx.restoreGState()
  }

  private func draw(_ ctx: CGContext, _ mark: Mark) {
    let stroke = mark.lineWidth > 0 ? mark.stroke : nil
    guard mark.fill != nil || stroke != nil else { return }
    // A shape with both paints composites them together, as SVG's `opacity` does.
    composite(ctx, .identity, mark.transform, mark.opacity) {
      if let line = mark.line, let fill = mark.fill {
        ctx.setFillColor(cg(fill))
        ctx.textMatrix = CGAffineTransform(scaleX: 1, y: -1)
        ctx.textPosition = mark.origin
        CTLineDraw(line, ctx)
        return
      }
      guard let path = mark.path else { return }
      if let fill = mark.fill {
        ctx.addPath(path)
        ctx.setFillColor(cg(fill))
        ctx.fillPath()
      }
      if let stroke {
        ctx.addPath(path)
        ctx.setStrokeColor(cg(stroke))
        ctx.setLineWidth(mark.lineWidth)
        ctx.strokePath()
      }
    }
  }

  // MARK: Picking

  #if os(macOS)
    @objc private func tap(_ gesture: NSClickGestureRecognizer) {
      pick(at: gesture.location(in: self))
    }
  #else
    @objc private func tap(_ gesture: UITapGestureRecognizer) {
      pick(at: gesture.location(in: self))
    }
  #endif

  /// Reports the topmost labelled layer under `point`, within a finger's reach of its edges.
  private func pick(at point: CGPoint) {
    let base = fit
    let elapsed = elapsedMs
    let reach: CGFloat = 22
    for layer in scene.layers.reversed() where !layer.label.isEmpty {
      let (spin, _) = motion(layer, elapsed)
      let outer = layer.transform.concatenating(spin).concatenating(base)
      for group in layer.groups.reversed() {
        let middle = group.transform.concatenating(outer)
        for mark in group.marks.reversed() {
          let t = mark.transform.concatenating(middle)
          let shape = mark.line == nil ? mark.path : CGPath(rect: mark.bounds, transform: nil)
          guard let shape else { continue }
          let filled = mark.fill != nil && shape.contains(point, using: .winding, transform: t)
          let width = max(reach, mark.lineWidth * abs(base.a))
          let outline = shape.copy(
            strokingWithWidth: width, lineCap: .round, lineJoin: .round, miterLimit: 4, transform: t)
          if filled || outline.contains(point) {
            onPick?(layer.label)
            return
          }
        }
      }
    }
  }
}
