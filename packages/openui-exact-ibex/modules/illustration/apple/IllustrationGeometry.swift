// SVG path data, transform lists and paints as Core Graphics values. The
// adapter has already checked each string's alphabet and size; these parsers
// still stop at the first malformed argument and draw only what came before,
// as a browser does, so a streamed prefix never draws a shortcut.
import CoreGraphics
import Foundation

#if os(macOS)
  import AppKit
  typealias PlatformColor = NSColor
#else
  import UIKit
  typealias PlatformColor = UIColor
#endif

/// Reads numbers and single-letter commands from SVG micro-syntax.
struct SvgScanner {
  private let bytes: [UInt8]
  private(set) var index = 0

  init(_ text: String) { bytes = Array(text.utf8) }

  var atEnd: Bool { index >= bytes.count }

  mutating func skipSeparators() {
    while index < bytes.count, [0x20, 0x09, 0x0A, 0x0D, 0x0C, 0x2C].contains(bytes[index]) {
      index += 1
    }
  }

  /// The next command letter, without consuming it, or nil when a number or the end is next.
  mutating func peekLetter() -> UInt8? {
    skipSeparators()
    guard index < bytes.count else { return nil }
    let c = bytes[index] | 0x20
    return (0x61...0x7A).contains(c) && c != 0x65 ? bytes[index] : nil
  }

  mutating func advance() { index += 1 }

  /// One arc flag: a single 0 or 1, which may run into the next number.
  mutating func flag() -> Bool? {
    skipSeparators()
    guard index < bytes.count, bytes[index] == 0x30 || bytes[index] == 0x31 else { return nil }
    defer { index += 1 }
    return bytes[index] == 0x31
  }

  mutating func number() -> CGFloat? {
    skipSeparators()
    let start = index
    if index < bytes.count, bytes[index] == 0x2B || bytes[index] == 0x2D { index += 1 }
    var digits = 0
    while index < bytes.count, (0x30...0x39).contains(bytes[index]) {
      index += 1
      digits += 1
    }
    if index < bytes.count, bytes[index] == 0x2E {
      index += 1
      while index < bytes.count, (0x30...0x39).contains(bytes[index]) {
        index += 1
        digits += 1
      }
    }
    guard digits > 0 else {
      index = start
      return nil
    }
    if index < bytes.count, bytes[index] | 0x20 == 0x65 {
      var probe = index + 1
      if probe < bytes.count, bytes[probe] == 0x2B || bytes[probe] == 0x2D { probe += 1 }
      if probe < bytes.count, (0x30...0x39).contains(bytes[probe]) {
        index = probe
        while index < bytes.count, (0x30...0x39).contains(bytes[index]) { index += 1 }
      }
    }
    let text = String(decoding: bytes[start..<index], as: UTF8.self)
    guard let value = Double(text), value.isFinite else {
      index = start
      return nil
    }
    return CGFloat(value)
  }

  mutating func numbers() -> [CGFloat] {
    var out: [CGFloat] = []
    while let n = number() { out.append(n) }
    return out
  }
}

enum SvgGeometry {
  /// SVG path data (`M`, `L`, `H`, `V`, `C`, `S`, `Q`, `T`, `A`, `Z`, absolute and relative).
  static func path(_ d: String) -> CGPath? {
    var s = SvgScanner(d)
    let path = CGMutablePath()
    var command: UInt8 = 0
    var current = CGPoint.zero
    var start = CGPoint.zero
    var control = CGPoint.zero
    var previous: UInt8 = 0
    func at(_ x: CGFloat, _ y: CGFloat, _ relative: Bool) -> CGPoint {
      relative ? CGPoint(x: current.x + x, y: current.y + y) : CGPoint(x: x, y: y)
    }
    loop: while !s.atEnd {
      if let letter = s.peekLetter() {
        command = letter
        s.advance()
      } else {
        s.skipSeparators()
        if s.atEnd { break }
        // A number needs a command to repeat; after Z none is implied.
        if command == 0 || command | 0x20 == 0x7A { break }
      }
      let relative = command >= 0x61
      let upper = command & ~0x20
      if path.isEmpty && upper != 0x4D { break }
      switch upper {
      case 0x4D:  // M
        guard let x = s.number(), let y = s.number() else { break loop }
        current = at(x, y, relative)
        start = current
        path.move(to: current)
        command = relative ? 0x6C : 0x4C
      case 0x4C:  // L
        guard let x = s.number(), let y = s.number() else { break loop }
        current = at(x, y, relative)
        path.addLine(to: current)
      case 0x48:  // H
        guard let x = s.number() else { break loop }
        current = CGPoint(x: relative ? current.x + x : x, y: current.y)
        path.addLine(to: current)
      case 0x56:  // V
        guard let y = s.number() else { break loop }
        current = CGPoint(x: current.x, y: relative ? current.y + y : y)
        path.addLine(to: current)
      case 0x43:  // C
        guard let x1 = s.number(), let y1 = s.number(), let x2 = s.number(),
          let y2 = s.number(), let x = s.number(), let y = s.number()
        else { break loop }
        let c1 = at(x1, y1, relative)
        control = at(x2, y2, relative)
        current = at(x, y, relative)
        path.addCurve(to: current, control1: c1, control2: control)
      case 0x53:  // S
        guard let x2 = s.number(), let y2 = s.number(), let x = s.number(), let y = s.number()
        else { break loop }
        let c1 = previous == 0x43 || previous == 0x53 ? reflect(control, current) : current
        control = at(x2, y2, relative)
        current = at(x, y, relative)
        path.addCurve(to: current, control1: c1, control2: control)
      case 0x51:  // Q
        guard let x1 = s.number(), let y1 = s.number(), let x = s.number(), let y = s.number()
        else { break loop }
        control = at(x1, y1, relative)
        current = at(x, y, relative)
        path.addQuadCurve(to: current, control: control)
      case 0x54:  // T
        guard let x = s.number(), let y = s.number() else { break loop }
        control = previous == 0x51 || previous == 0x54 ? reflect(control, current) : current
        current = at(x, y, relative)
        path.addQuadCurve(to: current, control: control)
      case 0x41:  // A
        guard let rx = s.number(), let ry = s.number(), let angle = s.number(),
          let large = s.flag(), let sweep = s.flag(), let x = s.number(), let y = s.number()
        else { break loop }
        let end = at(x, y, relative)
        arc(path, from: current, rx: rx, ry: ry, degrees: angle, large: large, sweep: sweep, to: end)
        current = end
      case 0x5A:  // Z
        path.closeSubpath()
        current = start
      default:
        break loop
      }
      previous = upper
    }
    return path.isEmpty ? nil : path
  }

  private static func reflect(_ p: CGPoint, _ about: CGPoint) -> CGPoint {
    CGPoint(x: 2 * about.x - p.x, y: 2 * about.y - p.y)
  }

  /// An elliptical arc as cubic Béziers of at most 90° each (SVG 1.1 F.6.5, F.6.6).
  static func arc(
    _ path: CGMutablePath, from p0: CGPoint, rx: CGFloat, ry: CGFloat, degrees: CGFloat,
    large: Bool, sweep: Bool, to p1: CGPoint
  ) {
    if p0 == p1 { return }
    var rx = abs(rx)
    var ry = abs(ry)
    guard rx > 0, ry > 0 else {
      path.addLine(to: p1)
      return
    }
    let phi = degrees * .pi / 180
    let cosA = cos(phi)
    let sinA = sin(phi)
    let dx = (p0.x - p1.x) / 2
    let dy = (p0.y - p1.y) / 2
    let x1 = cosA * dx + sinA * dy
    let y1 = -sinA * dx + cosA * dy
    let lambda = (x1 * x1) / (rx * rx) + (y1 * y1) / (ry * ry)
    if lambda > 1 {
      rx *= lambda.squareRoot()
      ry *= lambda.squareRoot()
    }
    let rx2 = rx * rx
    let ry2 = ry * ry
    let den = rx2 * y1 * y1 + ry2 * x1 * x1
    var coef = den == 0 ? 0 : (max(0, rx2 * ry2 - den) / den).squareRoot()
    if large == sweep { coef = -coef }
    let cx1 = coef * rx * y1 / ry
    let cy1 = -coef * ry * x1 / rx
    let cx = cosA * cx1 - sinA * cy1 + (p0.x + p1.x) / 2
    let cy = sinA * cx1 + cosA * cy1 + (p0.y + p1.y) / 2
    func angle(_ ux: CGFloat, _ uy: CGFloat, _ vx: CGFloat, _ vy: CGFloat) -> CGFloat {
      atan2(ux * vy - uy * vx, ux * vx + uy * vy)
    }
    let ux = (x1 - cx1) / rx
    let uy = (y1 - cy1) / ry
    let theta = angle(1, 0, ux, uy)
    var delta = angle(ux, uy, (-x1 - cx1) / rx, (-y1 - cy1) / ry)
    if !sweep && delta > 0 { delta -= 2 * .pi }
    if sweep && delta < 0 { delta += 2 * .pi }
    guard cx.isFinite, cy.isFinite, theta.isFinite, delta.isFinite else {
      path.addLine(to: p1)
      return
    }
    let count = max(1, Int((abs(delta) / (.pi / 2)).rounded(.up)))
    let step = delta / CGFloat(count)
    let k = 4 / 3 * tan(step / 4)
    func map(_ x: CGFloat, _ y: CGFloat) -> CGPoint {
      CGPoint(x: cx + rx * x * cosA - ry * y * sinA, y: cy + rx * x * sinA + ry * y * cosA)
    }
    var a = theta
    for i in 0..<count {
      let b = a + step
      let (c1, s1, c2, s2) = (cos(a), sin(a), cos(b), sin(b))
      let end = i == count - 1 ? p1 : map(c2, s2)
      path.addCurve(
        to: end, control1: map(c1 - k * s1, s1 + k * c1), control2: map(c2 + k * s2, s2 - k * c2))
      a = b
    }
  }

  /// A `points` list ("x,y x,y …") as a polyline, closed for a polygon.
  static func polyline(_ text: String, closed: Bool) -> CGPath? {
    var s = SvgScanner(text)
    let values = s.numbers()
    guard values.count >= 4 else { return nil }
    let path = CGMutablePath()
    path.move(to: CGPoint(x: values[0], y: values[1]))
    var i = 2
    while i + 1 < values.count {
      path.addLine(to: CGPoint(x: values[i], y: values[i + 1]))
      i += 2
    }
    if closed { path.closeSubpath() }
    return path
  }

  /// An SVG transform list. `"A B"` maps a point through B, then A.
  static func transform(_ text: String) -> CGAffineTransform {
    var result = CGAffineTransform.identity
    let bytes = Array(text.utf8)
    var i = 0
    while i < bytes.count {
      while i < bytes.count, !isLetter(bytes[i]) { i += 1 }
      let nameStart = i
      while i < bytes.count, isLetter(bytes[i]) { i += 1 }
      let name = String(decoding: bytes[nameStart..<i], as: UTF8.self)
      while i < bytes.count, bytes[i] == 0x20 { i += 1 }
      guard i < bytes.count, bytes[i] == 0x28 else { continue }
      let argStart = i + 1
      while i < bytes.count, bytes[i] != 0x29 { i += 1 }
      guard i < bytes.count else { break }
      var scanner = SvgScanner(String(decoding: bytes[argStart..<i], as: UTF8.self))
      let a = scanner.numbers()
      i += 1
      guard let step = function(name, a) else { continue }
      result = step.concatenating(result)
    }
    return result
  }

  private static func isLetter(_ c: UInt8) -> Bool { (0x61...0x7A).contains(c | 0x20) }

  private static func function(_ name: String, _ a: [CGFloat]) -> CGAffineTransform? {
    switch (name, a.count) {
    case ("translate", 1): return CGAffineTransform(translationX: a[0], y: 0)
    case ("translate", 2): return CGAffineTransform(translationX: a[0], y: a[1])
    case ("scale", 1): return CGAffineTransform(scaleX: a[0], y: a[0])
    case ("scale", 2): return CGAffineTransform(scaleX: a[0], y: a[1])
    case ("rotate", 1): return CGAffineTransform(rotationAngle: a[0] * .pi / 180)
    case ("rotate", 3): return rotation(a[0], about: CGPoint(x: a[1], y: a[2]))
    case ("skewX", 1): return CGAffineTransform(a: 1, b: 0, c: tan(a[0] * .pi / 180), d: 1, tx: 0, ty: 0)
    case ("skewY", 1): return CGAffineTransform(a: 1, b: tan(a[0] * .pi / 180), c: 0, d: 1, tx: 0, ty: 0)
    case ("matrix", 6): return CGAffineTransform(a: a[0], b: a[1], c: a[2], d: a[3], tx: a[4], ty: a[5])
    default: return nil
    }
  }

  static func rotation(_ degrees: CGFloat, about c: CGPoint) -> CGAffineTransform {
    CGAffineTransform(translationX: -c.x, y: -c.y)
      .concatenating(CGAffineTransform(rotationAngle: degrees * .pi / 180))
      .concatenating(CGAffineTransform(translationX: c.x, y: c.y))
  }
}

/// A paint from the adapter: `none`, an `-exact-` colour role, or a CSS colour.
enum SvgPaint {
  static func color(_ text: String) -> PlatformColor? {
    let word = text.trimmingCharacters(in: .whitespaces).lowercased()
    if word.isEmpty || word == "none" || word == "transparent" { return nil }
    if word.hasPrefix("-exact-") { return role(String(word.dropFirst(7))) }
    if word.hasPrefix("#") { return hex(String(word.dropFirst())) }
    if let open = word.firstIndex(of: "("), word.hasSuffix(")") {
      let name = String(word[..<open])
      return function(name, String(word[word.index(after: open)..<word.index(before: word.endIndex)]))
    }
    if word == "currentcolor" { return role("label") }
    return named[word].map { rgb(Double(($0 >> 16) & 255), Double(($0 >> 8) & 255), Double($0 & 255), 1) }
  }

  private static func rgb(_ r: Double, _ g: Double, _ b: Double, _ a: Double) -> PlatformColor {
    let c = { (v: Double) in CGFloat(min(1, max(0, v / 255))) }
    #if os(macOS)
      return NSColor(srgbRed: c(r), green: c(g), blue: c(b), alpha: CGFloat(min(1, max(0, a))))
    #else
      return UIColor(red: c(r), green: c(g), blue: c(b), alpha: CGFloat(min(1, max(0, a))))
    #endif
  }

  private static func role(_ name: String) -> PlatformColor {
    #if os(macOS)
      switch name {
      case "label": return .labelColor
      case "secondary-label": return .secondaryLabelColor
      case "tertiary-label": return .tertiaryLabelColor
      case "quaternary-label": return .quaternaryLabelColor
      case "secondary-background", "secondary-system-background": return .controlBackgroundColor
      case "background", "system-background": return .windowBackgroundColor
      case "separator": return .separatorColor
      default: break
      }
    #else
      switch name {
      case "label": return .label
      case "secondary-label": return .secondaryLabel
      case "tertiary-label": return .tertiaryLabel
      case "quaternary-label": return .quaternaryLabel
      case "secondary-background", "secondary-system-background": return .secondarySystemBackground
      case "background", "system-background": return .systemBackground
      case "separator": return .separator
      default: break
      }
    #endif
    switch name {
    case "system-blue": return .systemBlue
    case "system-green": return .systemGreen
    case "system-orange": return .systemOrange
    case "system-red": return .systemRed
    case "system-purple": return .systemPurple
    case "system-pink": return .systemPink
    case "system-indigo": return .systemIndigo
    case "system-teal": return .systemTeal
    case "system-yellow": return .systemYellow
    case "system-brown": return .systemBrown
    case "system-mint": return .systemMint
    case "system-cyan": return .systemCyan
    case "system-gray": return .systemGray
    default: return role("label")
    }
  }

  private static func hex(_ digits: String) -> PlatformColor? {
    guard let value = UInt64(digits, radix: 16) else { return nil }
    switch digits.count {
    case 3, 4:
      let parts: [UInt64] = digits.count == 3 ? [8, 4, 0] : [12, 8, 4, 0]
      let v = parts.map { Double((value >> $0) & 0xF) * 17 }
      return rgb(v[0], v[1], v[2], digits.count == 4 ? v[3] / 255 : 1)
    case 6, 8:
      let parts: [UInt64] = digits.count == 6 ? [16, 8, 0] : [24, 16, 8, 0]
      let v = parts.map { Double((value >> $0) & 0xFF) }
      return rgb(v[0], v[1], v[2], digits.count == 8 ? v[3] / 255 : 1)
    default:
      return nil
    }
  }

  /// Arguments split on commas, spaces and `/`; a percentage keeps its sign as a flag.
  private static func arguments(_ text: String) -> [(Double, Bool)]? {
    let words = text.split(whereSeparator: { $0 == "," || $0 == " " || $0 == "/" })
    var out: [(Double, Bool)] = []
    for word in words {
      var w = String(word)
      let percent = w.hasSuffix("%")
      if percent { w.removeLast() }
      for unit in ["deg", "turn", "rad"] where w.hasSuffix(unit) {
        w.removeLast(unit.count)
        guard let v = Double(w) else { return nil }
        let degrees = unit == "turn" ? v * 360 : unit == "rad" ? v * 180 / .pi : v
        w = String(degrees)
      }
      guard let v = Double(w), v.isFinite else { return nil }
      out.append((v, percent))
    }
    return out
  }

  private static func function(_ name: String, _ body: String) -> PlatformColor? {
    guard let a = arguments(body), a.count == 3 || a.count == 4 else { return nil }
    let alpha = a.count == 4 ? (a[3].1 ? a[3].0 / 100 : a[3].0) : 1
    switch name {
    case "rgb", "rgba":
      let c = a.prefix(3).map { $0.1 ? $0.0 * 2.55 : $0.0 }
      return rgb(c[0], c[1], c[2], alpha)
    case "hsl", "hsla", "hwb":
      let h = a[0].0.truncatingRemainder(dividingBy: 360) + (a[0].0 < 0 ? 360 : 0)
      let p = min(1, max(0, a[1].0 / 100))
      let q = min(1, max(0, a[2].0 / 100))
      // hsl(h p q); hwb(h p q) mixes the pure hue, hsl(h 100% 50%), with white p and black q.
      let (s, l) = name == "hwb" ? (1.0, 0.5) : (p, q)
      func f(_ n: Double) -> Double {
        let k = (n + h / 30).truncatingRemainder(dividingBy: 12)
        let c = l - s * min(l, 1 - l) * max(-1, min(k - 3, 9 - k, 1))
        guard name == "hwb" else { return c * 255 }
        if p + q >= 1 { return p / (p + q) * 255 }
        return (c * (1 - p - q) + p) * 255
      }
      return rgb(f(0), f(8), f(4), alpha)
    case "oklab", "oklch":
      let L = a[0].1 ? a[0].0 / 100 : a[0].0
      var x = a[1].1 ? a[1].0 * 0.004 : a[1].0
      var y = a[2].1 ? a[2].0 * 0.004 : a[2].0
      if name == "oklch" {
        let chroma = a[1].1 ? a[1].0 * 0.004 : a[1].0
        (x, y) = (chroma * cos(a[2].0 * .pi / 180), chroma * sin(a[2].0 * .pi / 180))
      }
      let l = pow(L + 0.3963377774 * x + 0.2158037573 * y, 3)
      let m = pow(L - 0.1055613458 * x - 0.0638541728 * y, 3)
      let s = pow(L - 0.0894841775 * x - 1.2914855480 * y, 3)
      return linear(
        4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s,
        -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
        -0.0041960863 * l - 0.7034186147 * m + 1.7076147010 * s, alpha)
    case "lab", "lch":
      let L = a[0].0
      var x = a[1].1 ? a[1].0 * 1.25 : a[1].0
      var y = a[2].1 ? a[2].0 * 1.25 : a[2].0
      if name == "lch" {
        let chroma = a[1].1 ? a[1].0 * 1.5 : a[1].0
        (x, y) = (chroma * cos(a[2].0 * .pi / 180), chroma * sin(a[2].0 * .pi / 180))
      }
      // CIE Lab (D50) to XYZ, Bradford-adapted to D65, then to linear sRGB.
      let fy = (L + 16) / 116
      let fx = fy + x / 500
      let fz = fy - y / 200
      let e = 216.0 / 24389
      let k = 24389.0 / 27
      let inv = { (t: Double) in t * t * t > e ? t * t * t : (116 * t - 16) / k }
      let X = inv(fx) * 0.96422
      let Y = (L > k * e ? pow(fy, 3) : L / k)
      let Z = inv(fz) * 0.82521
      let X65 = 0.9554734527 * X - 0.0230985368 * Y + 0.0632593086 * Z
      let Y65 = -0.0283697093 * X + 1.0099954580 * Y + 0.0210413989 * Z
      let Z65 = 0.0123140016 * X - 0.0205076964 * Y + 1.3303659366 * Z
      return linear(
        3.2409699419 * X65 - 1.5373831776 * Y65 - 0.4986107603 * Z65,
        -0.9692436363 * X65 + 1.8759675015 * Y65 + 0.0415550574 * Z65,
        0.0556300797 * X65 - 0.2039769589 * Y65 + 1.0569715142 * Z65, alpha)
    default:
      return nil
    }
  }

  private static func linear(_ r: Double, _ g: Double, _ b: Double, _ a: Double) -> PlatformColor {
    let encode = { (v: Double) -> Double in
      let c = min(1, max(0, v))
      return (c <= 0.0031308 ? 12.92 * c : 1.055 * pow(c, 1 / 2.4) - 0.055) * 255
    }
    return rgb(encode(r), encode(g), encode(b), a)
  }

  /// The CSS named colours.
  private static let named: [String: UInt32] = [
    "aliceblue": 0xF0F8FF, "antiquewhite": 0xFAEBD7, "aqua": 0x00FFFF, "aquamarine": 0x7FFFD4,
    "azure": 0xF0FFFF, "beige": 0xF5F5DC, "bisque": 0xFFE4C4, "black": 0x000000,
    "blanchedalmond": 0xFFEBCD, "blue": 0x0000FF, "blueviolet": 0x8A2BE2, "brown": 0xA52A2A,
    "burlywood": 0xDEB887, "cadetblue": 0x5F9EA0, "chartreuse": 0x7FFF00, "chocolate": 0xD2691E,
    "coral": 0xFF7F50, "cornflowerblue": 0x6495ED, "cornsilk": 0xFFF8DC, "crimson": 0xDC143C,
    "cyan": 0x00FFFF, "darkblue": 0x00008B, "darkcyan": 0x008B8B, "darkgoldenrod": 0xB8860B,
    "darkgray": 0xA9A9A9, "darkgreen": 0x006400, "darkgrey": 0xA9A9A9, "darkkhaki": 0xBDB76B,
    "darkmagenta": 0x8B008B, "darkolivegreen": 0x556B2F, "darkorange": 0xFF8C00,
    "darkorchid": 0x9932CC, "darkred": 0x8B0000, "darksalmon": 0xE9967A, "darkseagreen": 0x8FBC8F,
    "darkslateblue": 0x483D8B, "darkslategray": 0x2F4F4F, "darkslategrey": 0x2F4F4F,
    "darkturquoise": 0x00CED1, "darkviolet": 0x9400D3, "deeppink": 0xFF1493,
    "deepskyblue": 0x00BFFF, "dimgray": 0x696969, "dimgrey": 0x696969, "dodgerblue": 0x1E90FF,
    "firebrick": 0xB22222, "floralwhite": 0xFFFAF0, "forestgreen": 0x228B22, "fuchsia": 0xFF00FF,
    "gainsboro": 0xDCDCDC, "ghostwhite": 0xF8F8FF, "gold": 0xFFD700, "goldenrod": 0xDAA520,
    "gray": 0x808080, "green": 0x008000, "greenyellow": 0xADFF2F, "grey": 0x808080,
    "honeydew": 0xF0FFF0, "hotpink": 0xFF69B4, "indianred": 0xCD5C5C, "indigo": 0x4B0082,
    "ivory": 0xFFFFF0, "khaki": 0xF0E68C, "lavender": 0xE6E6FA, "lavenderblush": 0xFFF0F5,
    "lawngreen": 0x7CFC00, "lemonchiffon": 0xFFFACD, "lightblue": 0xADD8E6, "lightcoral": 0xF08080,
    "lightcyan": 0xE0FFFF, "lightgoldenrodyellow": 0xFAFAD2, "lightgray": 0xD3D3D3,
    "lightgreen": 0x90EE90, "lightgrey": 0xD3D3D3, "lightpink": 0xFFB6C1, "lightsalmon": 0xFFA07A,
    "lightseagreen": 0x20B2AA, "lightskyblue": 0x87CEFA, "lightslategray": 0x778899,
    "lightslategrey": 0x778899, "lightsteelblue": 0xB0C4DE, "lightyellow": 0xFFFFE0,
    "lime": 0x00FF00, "limegreen": 0x32CD32, "linen": 0xFAF0E6, "magenta": 0xFF00FF,
    "maroon": 0x800000, "mediumaquamarine": 0x66CDAA, "mediumblue": 0x0000CD,
    "mediumorchid": 0xBA55D3, "mediumpurple": 0x9370DB, "mediumseagreen": 0x3CB371,
    "mediumslateblue": 0x7B68EE, "mediumspringgreen": 0x00FA9A, "mediumturquoise": 0x48D1CC,
    "mediumvioletred": 0xC71585, "midnightblue": 0x191970, "mintcream": 0xF5FFFA,
    "mistyrose": 0xFFE4E1, "moccasin": 0xFFE4B5, "navajowhite": 0xFFDEAD, "navy": 0x000080,
    "oldlace": 0xFDF5E6, "olive": 0x808000, "olivedrab": 0x6B8E23, "orange": 0xFFA500,
    "orangered": 0xFF4500, "orchid": 0xDA70D6, "palegoldenrod": 0xEEE8AA, "palegreen": 0x98FB98,
    "paleturquoise": 0xAFEEEE, "palevioletred": 0xDB7093, "papayawhip": 0xFFEFD5,
    "peachpuff": 0xFFDAB9, "peru": 0xCD853F, "pink": 0xFFC0CB, "plum": 0xDDA0DD,
    "powderblue": 0xB0E0E6, "purple": 0x800080, "rebeccapurple": 0x663399, "red": 0xFF0000,
    "rosybrown": 0xBC8F8F, "royalblue": 0x4169E1, "saddlebrown": 0x8B4513, "salmon": 0xFA8072,
    "sandybrown": 0xF4A460, "seagreen": 0x2E8B57, "seashell": 0xFFF5EE, "sienna": 0xA0522D,
    "silver": 0xC0C0C0, "skyblue": 0x87CEEB, "slateblue": 0x6A5ACD, "slategray": 0x708090,
    "slategrey": 0x708090, "snow": 0xFFFAFA, "springgreen": 0x00FF7F, "steelblue": 0x4682B4,
    "tan": 0xD2B48C, "teal": 0x008080, "thistle": 0xD8BFD8, "tomato": 0xFF6347,
    "turquoise": 0x40E0D0, "violet": 0xEE82EE, "wheat": 0xF5DEB3, "white": 0xFFFFFF,
    "whitesmoke": 0xF5F5F5, "yellow": 0xFFFF00, "yellowgreen": 0x9ACD32,
  ]
}
