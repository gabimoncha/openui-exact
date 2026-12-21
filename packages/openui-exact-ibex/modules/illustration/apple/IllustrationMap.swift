// `openui-map`: the Map adapter's validated `geography` (markers, a GeoJSON
// route of [lon, lat] pairs, and a mode) on MapKit. A tapped marker reports
// its label; `selected` tints that marker and brings it into view; `command`
// moves the camera once per new value: `fit:…`, `in:…` or `out:…`.
import MapKit

#if os(macOS)
  import AppKit
  private typealias Insets = NSEdgeInsets
#else
  import UIKit
  private typealias Insets = UIEdgeInsets
#endif

private struct Journey: Decodable {
  struct Stop: Decodable {
    let label: String
    let lat, lon: Double
  }
  let markers: [Stop]
  let route: [[Double]]
  let mode: String?
}

/// A map that fits its route once it has a usable size.
final class JourneySurface: MKMapView {
  var fitWhenReady: (() -> Void)?
  #if os(macOS)
    override func layout() {
      super.layout()
      fitWhenReady?()
    }
  #else
    override func layoutSubviews() {
      super.layoutSubviews()
      fitWhenReady?()
    }
  #endif
}

@MainActor
final class JourneyMap: NSObject, MKMapViewDelegate {
  let map = JourneySurface(frame: .zero)
  var onPick: ((String) -> Void)?
  private var geography: String?
  private var selection = ""
  private var command = ""
  private var extent = MKMapRect.null
  private var tint: PlatformColor = .systemBlue
  private let ink = PlatformColor(red: 0.08, green: 0.14, blue: 0.23, alpha: 1)

  override init() {
    super.init()
    map.delegate = self
    map.isRotateEnabled = false
    map.isPitchEnabled = false
    map.pointOfInterestFilter = .excludingAll
    #if os(macOS)
      map.setAccessibilityLabel("Map")
    #else
      map.accessibilityLabel = "Map"
    #endif
  }

  func update(geography next: String, selected: String, command op: String) {
    let changed = next != geography
    if changed {
      geography = next
      load(next)
    }
    if changed || selected != selection {
      selection = selected
      for case let pin as MKPointAnnotation in map.annotations {
        if let marker = map.view(for: pin) as? MKMarkerAnnotationView { style(marker, pin) }
        if !changed, pin.title == selected, !map.visibleMapRect.contains(MKMapPoint(pin.coordinate)) {
          map.setCenter(pin.coordinate, animated: true)
        }
      }
    }
    guard !op.isEmpty, op != command else { return }
    command = op
    move(op)
  }

  func stop() {
    onPick = nil
    map.delegate = nil
    map.fitWhenReady = nil
    map.removeAnnotations(map.annotations)
    map.removeOverlays(map.overlays)
  }

  /// Replaces the markers and route. Geography that fails to decode clears the map.
  private func load(_ text: String) {
    map.removeAnnotations(map.annotations)
    map.removeOverlays(map.overlays)
    extent = .null
    guard !text.isEmpty, let data = try? JSONDecoder().decode(Journey.self, from: Data(text.utf8))
    else { return }
    tint = data.mode == "rail" ? .systemBlue : .systemOrange
    let points = data.route.compactMap { pair -> CLLocationCoordinate2D? in
      guard pair.count == 2 else { return nil }
      let point = CLLocationCoordinate2D(latitude: pair[1], longitude: pair[0])
      return CLLocationCoordinate2DIsValid(point) ? point : nil
    }
    // The adapter drops a route with any bad point; a partial one would draw a shortcut.
    if points.count > 1, points.count == data.route.count {
      let line = MKPolyline(coordinates: points, count: points.count)
      map.addOverlay(line)
      extent = line.boundingMapRect
    }
    var seen = Set<String>()
    for stop in data.markers.prefix(64) where !stop.label.isEmpty && seen.insert(stop.label).inserted {
      let coordinate = CLLocationCoordinate2D(latitude: stop.lat, longitude: stop.lon)
      guard CLLocationCoordinate2DIsValid(coordinate) else { continue }
      let pin = MKPointAnnotation()
      pin.coordinate = coordinate
      pin.title = stop.label
      let p = MKMapPoint(coordinate)
      extent = extent.union(MKMapRect(x: p.x - 600, y: p.y - 600, width: 1200, height: 1200))
      map.addAnnotation(pin)
    }
    fit(animated: false)
  }

  private func fit(animated: Bool) {
    guard !extent.isNull else { return }
    guard min(map.bounds.width, map.bounds.height) > 100 else {
      map.fitWhenReady = { [weak self] in self?.fit(animated: false) }
      return
    }
    map.fitWhenReady = nil
    let padding = Insets(top: 62, left: 36, bottom: 40, right: 36)
    map.setVisibleMapRect(extent, edgePadding: padding, animated: animated)
  }

  private func move(_ op: String) {
    if op.hasPrefix("fit:") {
      fit(animated: true)
      return
    }
    guard op.hasPrefix("in:") || op.hasPrefix("out:") else { return }
    let rect = map.visibleMapRect
    let scale = op.hasPrefix("in:") ? 0.25 : -0.5
    var target = rect.insetBy(dx: rect.width * scale, dy: rect.height * scale)
    if scale > 0,
      let pin = map.annotations.first(where: { ($0 as? MKPointAnnotation)?.title == selection })
    {
      let centre = MKMapPoint(pin.coordinate)
      target.origin = MKMapPoint(x: centre.x - target.width / 2, y: centre.y - target.height / 2)
    }
    map.setVisibleMapRect(target, animated: true)
  }

  private func style(_ marker: MKMarkerAnnotationView, _ pin: MKPointAnnotation) {
    let selected = pin.title == selection
    marker.markerTintColor = selected ? tint : ink
    marker.glyphText = String(pin.title?.prefix(1) ?? "")
    marker.titleVisibility = .visible
    marker.displayPriority = .required
    marker.zPriority = selected ? .max : .defaultUnselected
    #if os(macOS)
      marker.setAccessibilityLabel(pin.title)
    #else
      marker.accessibilityLabel = pin.title
      marker.accessibilityTraits = selected ? [.button, .selected] : .button
    #endif
  }

  func mapView(_ mapView: MKMapView, viewFor annotation: MKAnnotation) -> MKAnnotationView? {
    guard let pin = annotation as? MKPointAnnotation else { return nil }
    let marker = MKMarkerAnnotationView(annotation: pin, reuseIdentifier: nil)
    style(marker, pin)
    return marker
  }

  func mapView(_ mapView: MKMapView, didSelect view: MKAnnotationView) {
    guard let pin = view.annotation as? MKPointAnnotation, let label = pin.title else { return }
    mapView.deselectAnnotation(pin, animated: false)
    if selection != label { onPick?(label) }
  }

  func mapView(_ mapView: MKMapView, rendererFor overlay: MKOverlay) -> MKOverlayRenderer {
    guard let line = overlay as? MKPolyline else { return MKOverlayRenderer(overlay: overlay) }
    let renderer = MKPolylineRenderer(polyline: line)
    renderer.strokeColor = tint
    renderer.lineWidth = 6
    renderer.lineJoin = .round
    renderer.lineCap = .round
    return renderer
  }
}
