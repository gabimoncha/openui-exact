import ExactPackage
import MapKit
#if os(macOS)
import AppKit
private typealias Color = NSColor
private typealias Insets = NSEdgeInsets
#else
import UIKit
private typealias Color = UIColor
private typealias Insets = UIEdgeInsets
#endif

public final class RouteMaps: NSObject, ExactPackage {
    public init(context: ExactPackageContext) { super.init() }

    public func later(_ name: String, _ args: [String: Any], preferred: Any?, reply: @escaping ([String: Any]) -> Void) {
        reply(["error": "NotSupportedError"])
    }

    public func view(_ tag: String, id: String, props: [String: String], events: ExactPackageEvents) throws -> ExactPackageView {
        guard tag == "openui-map" else { throw ExactPackageRefusal("Unknown map view") }
        let route = RouteView(events)
        try route.setProps(props)
        events.load()
        return route
    }
}

private struct Journey: Decodable {
    struct Stop: Decodable {
        let label: String
        let lat, lon: Double
    }
    let markers: [Stop]
    let route: [[Double]]
    let mode: String
}

private final class RouteSurface: MKMapView {
    var fitWhenReady: (() -> Void)?
    #if os(macOS)
    override func layout() { super.layout(); fitWhenReady?() }
    #else
    override func layoutSubviews() { super.layoutSubviews(); fitWhenReady?() }
    #endif
}

private final class RouteView: NSObject, ExactPackageView, MKMapViewDelegate {
    private let map = RouteSurface(frame: .zero)
    private let events: ExactPackageEvents
    private var geography = ""
    private var selection = ""
    private var command = ""
    private var extent = MKMapRect.null
    private var tint: Color = .systemBlue
    var view: ExactPackagePlatformView { map }

    init(_ events: ExactPackageEvents) {
        self.events = events
        super.init()
        map.delegate = self
        #if os(tvOS)
        // MapKit otherwise captures every arrow to pan, trapping the remote.
        // The stop, zoom and Fit buttons below the map drive its camera.
        map.isUserInteractionEnabled = false
        #else
        map.isRotateEnabled = false
        map.isPitchEnabled = false
        #endif
        map.pointOfInterestFilter = .excludingAll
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

    func setProps(_ props: [String: String]) throws {
        let next = props["geography"] ?? ""
        let selected = props["selection"] ?? ""
        let changed = next != geography
        if changed {
            let data = try JSONDecoder().decode(Journey.self, from: Data(next.utf8))
            geography = next
            tint = data.mode == "rail" ? .systemBlue : .systemOrange
            map.removeAnnotations(map.annotations)
            map.removeOverlays(map.overlays)
            extent = .null
            let points = data.route.compactMap { pair -> CLLocationCoordinate2D? in
                guard pair.count == 2 else { return nil }
                return CLLocationCoordinate2D(latitude: pair[1], longitude: pair[0])
            }
            if points.count > 1 {
                let line = MKPolyline(coordinates: points, count: points.count)
                map.addOverlay(line)
                extent = line.boundingMapRect
            }
            for stop in data.markers {
                let pin = MKPointAnnotation()
                pin.coordinate = CLLocationCoordinate2D(latitude: stop.lat, longitude: stop.lon)
                pin.title = stop.label
                let p = MKMapPoint(pin.coordinate)
                extent = extent.union(MKMapRect(x: p.x - 600, y: p.y - 600, width: 1200, height: 1200))
                map.addAnnotation(pin)
            }
            fit(animated: false)
        }
        if changed || selected != selection {
            selection = selected
            for case let pin as MKPointAnnotation in map.annotations {
                if let marker = map.view(for: pin) as? MKMarkerAnnotationView {
                    style(marker, pin)
                }
                if !changed && pin.title == selected && !map.visibleMapRect.contains(MKMapPoint(pin.coordinate)) {
                    map.setCenter(pin.coordinate, animated: true)
                }
            }
        }
        let op = props["cameraCommand"] ?? ""
        guard !op.isEmpty, op != command else { return }
        command = op
        if op.hasPrefix("fit:") { fit(animated: true); return }
        let rect = map.visibleMapRect
        let scale = op.hasPrefix("in:") ? 0.25 : -0.5
        var target = rect.insetBy(dx: rect.width * scale, dy: rect.height * scale)
        if scale > 0, let pin = map.annotations.first(where: { ($0 as? MKPointAnnotation)?.title == selection }) {
            let center = MKMapPoint(pin.coordinate)
            target.origin = MKMapPoint(x: center.x - target.width/2, y: center.y - target.height/2)
        }
        map.setVisibleMapRect(target, animated: true)
    }

    private func style(_ marker: MKMarkerAnnotationView, _ pin: MKPointAnnotation) {
        marker.markerTintColor = pin.title == selection ? tint : Color(red: 0.08, green: 0.14, blue: 0.23, alpha: 1)
        marker.glyphText = String(pin.title?.prefix(1) ?? "")
        marker.titleVisibility = .visible
        marker.displayPriority = .required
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
        if selection != label { events.change(label) }
    }

    func mapView(_ mapView: MKMapView, rendererFor overlay: MKOverlay) -> MKOverlayRenderer {
        guard let line = overlay as? MKPolyline else { return MKOverlayRenderer(overlay: overlay) }
        let renderer = MKPolylineRenderer(polyline: line)
        renderer.strokeColor = tint
        renderer.lineWidth = 6
        renderer.lineJoin = .round
        return renderer
    }

    func destroy() {
        map.delegate = nil
        map.fitWhenReady = nil
    }
}
