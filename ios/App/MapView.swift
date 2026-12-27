import CoreImage
import MapKit
import SearchCore
import SwiftUI

/// Apple's map with everything about a search on it.
struct MapView: UIViewRepresentable {
    let live: Live?
    var me: Fix?
    var photo: UIImage?
    var satellite = false
    var follow = 0 // changes when the map should jump to my position
    var showJobs = false
    var layers = Layers()
    var covered = UIEdgeInsets.zero // by the panel; the center of the map is the middle of the rest
    var focus: Focus? // a place or an outline to show, whenever it changes
    var draft: [CLLocationCoordinate2D] = [] // corners of the area being drawn
    var onTap: ((CLLocationCoordinate2D) -> Void)?
    var onPin: ((String) -> Void)?
    var center: Binding<CLLocationCoordinate2D>?
    @Environment(\.colorScheme) private var scheme

    struct Focus: Equatable {
        let id = UUID()
        let at: [CLLocationCoordinate2D]
        static func == (a: Focus, b: Focus) -> Bool { a.id == b.id }
    }

    func makeCoordinator() -> Coordinator { Coordinator() }
    func makeUIView(context: Context) -> MKMapView {
        let m = MKMapView(frame: .zero)
        m.delegate = context.coordinator
        m.isRotateEnabled = false
        m.isPitchEnabled = false
        m.showsCompass = false
        m.insetsLayoutMarginsFromSafeArea = false
        m.layoutMargins = covered
        m.setCameraZoomRange(.init(minCenterCoordinateDistance: 150), animated: false)
        let tap = UITapGestureRecognizer(target: context.coordinator, action: #selector(Coordinator.tapped))
        m.addGestureRecognizer(tap)
        context.coordinator.tap = tap
        let at = me.map { CLLocationCoordinate2D(latitude: $0.lat, longitude: $0.lng) } ?? live.map { CLLocationCoordinate2D(latitude: $0.info.seen_lat, longitude: $0.info.seen_lng) } ?? center?.wrappedValue ?? CLLocationCoordinate2D()
        let metres = live?.info.vague == true ? 12_000.0 : live == nil ? 5000 : center != nil ? 700 : 1500
        m.setRegion(MKCoordinateRegion(center: at, latitudinalMeters: metres, longitudinalMeters: metres), animated: false)
        return m
    }
    func updateUIView(_ m: MKMapView, context: Context) {
        let c = context.coordinator
        c.view = self
        if c.satellite != satellite {
            c.satellite = satellite
            if satellite { m.preferredConfiguration = MKHybridMapConfiguration(elevationStyle: .flat) }
            else { let plain = MKStandardMapConfiguration(elevationStyle: .flat, emphasisStyle: .muted); plain.showsTraffic = false; m.preferredConfiguration = plain }
        }
        if m.layoutMargins != covered { m.layoutMargins = covered }
        c.drawing(onTap != nil, m)
        if c.follow != follow, let me { go(m, CLLocationCoordinate2D(latitude: me.lat, longitude: me.lng)) }
        c.follow = follow
        if let focus, focus != c.focus {
            if focus.at.count > 1 {
                let all = focus.at.map(MKMapPoint.init).reduce(MKMapRect.null) { $0.union(MKMapRect(origin: $1, size: MKMapSize())) }
                m.setVisibleMapRect(all, edgePadding: UIEdgeInsets(top: 70, left: 50, bottom: 50, right: 50), animated: true)
            } else if let p = focus.at.first { go(m, p) }
        }
        c.focus = focus
        c.draw(m, dark: scheme == .dark)
    }
    /// Moves there, and closer if the map shows more than the surroundings.
    private func go(_ m: MKMapView, _ to: CLLocationCoordinate2D) {
        let now = m.region.span.latitudeDelta * 111_195, metres = min(now, 600)
        m.setRegion(MKCoordinateRegion(center: to, latitudinalMeters: metres, longitudinalMeters: 1), animated: true)
    }

    /// Something at one point. The kinds are listed from the bottom to the top.
    enum Kind: Int { case ring, area, person, offer, pin, seen, corner, me }
    struct Look: Equatable { var color: UIColor?, label: String?, name: String? }
    final class Spot: NSObject, MKAnnotation {
        @objc dynamic var coordinate: CLLocationCoordinate2D
        let id: String, kind: Kind
        var look: Look
        init(_ id: String, _ kind: Kind, _ at: CLLocationCoordinate2D, _ look: Look) { (self.id, self.kind, coordinate, self.look) = (id, kind, at, look) }
    }
    /// An outline on the ground. They are drawn in the order of `rank`.
    final class Shape: MKPolygon {
        var id = "", rank = 1, fill: UIColor?, line: UIColor?, width = 0.0, dashed = false
    }

    @MainActor final class Coordinator: NSObject, MKMapViewDelegate {
        var view: MapView?, satellite: Bool?, follow = 0, focus: Focus?, tap: UITapGestureRecognizer?
        private var spots: [String: Spot] = [:], shapes: [String: Shape] = [:]
        private var heat: Heat?, drawnCells: [Int] = [], drawnPhoto: UIImage?, dark: Bool?, isDrawing: Bool?

        /// While an area is being drawn, corners tapped quickly must not count as a double tap that zooms, nor open a pin.
        func drawing(_ on: Bool, _ m: MKMapView) {
            guard isDrawing != on else { return }
            isDrawing = on
            tap?.isEnabled = on
            func all(_ v: UIView, _ depth: Int) -> [UIGestureRecognizer] { (v.gestureRecognizers ?? []) + (depth == 0 ? [] : v.subviews.flatMap { all($0, depth - 1) }) }
            for g in all(m, 2) where g !== tap && ((g as? UITapGestureRecognizer)?.numberOfTapsRequired == 2 || (g as? UILongPressGestureRecognizer)?.numberOfTapsRequired == 1) { g.isEnabled = !on }
            for s in spots.values { m.view(for: s)?.isEnabled = !on && s.kind == .pin }
        }
        @objc func tapped(_ g: UITapGestureRecognizer) {
            guard let m = g.view as? MKMapView else { return }
            view?.onTap?(m.convert(g.location(in: m), toCoordinateFrom: m))
        }
        func mapView(_ m: MKMapView, didSelect a: any MKAnnotation) {
            m.deselectAnnotation(a, animated: false)
            if let s = a as? Spot, s.kind == .pin { view?.onPin?(s.id) }
        }
        func mapViewDidChangeVisibleRegion(_ m: MKMapView) { view?.center?.wrappedValue = m.centerCoordinate }

        func mapView(_ m: MKMapView, viewFor a: any MKAnnotation) -> MKAnnotationView? {
            guard let s = a as? Spot else { return nil }
            let v = m.dequeueReusableAnnotationView(withIdentifier: "spot") as? SpotView ?? SpotView(annotation: a, reuseIdentifier: "spot")
            v.annotation = a
            v.show(s, view?.photo)
            v.isEnabled = s.kind == .pin && isDrawing != true
            return v
        }
        func mapView(_ m: MKMapView, rendererFor o: any MKOverlay) -> MKOverlayRenderer {
            if let h = o as? Heat { return HeatRenderer(h) }
            guard let s = o as? Shape else { return MKOverlayRenderer(overlay: o) }
            let r = MKPolygonRenderer(polygon: s)
            r.fillColor = s.fill
            r.strokeColor = s.line
            r.lineWidth = s.width
            r.lineJoin = .round
            if s.dashed { r.lineDashPattern = [6, 5] }
            return r
        }

        func draw(_ m: MKMapView, dark: Bool) {
            guard let v = view, let l = v.live else { return }
            if self.dark != dark { // the colours of what is drawn do not change by themselves
                self.dark = dark
                m.removeOverlays(Array(shapes.values)); shapes = [:]; drawnCells = []
            }
            let on = v.layers, since = on.recent ? nowMs() - 86_400_000 : 0
            var points: [Spot] = [], outlines: [Shape] = []
            func at(_ lat: Double, _ lng: Double) -> CLLocationCoordinate2D { CLLocationCoordinate2D(latitude: lat, longitude: lng) }
            func spot(_ id: String, _ kind: Kind, _ p: CLLocationCoordinate2D, _ color: UIColor? = nil, label: String? = nil, name: String? = nil) { points.append(Spot(id, kind, p, Look(color: color, label: label, name: name))) }
            func outline(_ id: String, _ p: [CLLocationCoordinate2D], rank: Int, fill: UIColor? = nil, line: UIColor? = nil, width: Double = 0, dashed: Bool = false) {
                guard p.count > 2 else { return }
                let s = Shape(coordinates: p, count: p.count)
                (s.rank, s.fill, s.line, s.width, s.dashed) = (rank, fill, line, width, dashed)
                var h = Hasher(); for c in p { h.combine(c.latitude); h.combine(c.longitude) }
                s.id = "\(id) \(h.finalize())"
                outlines.append(s)
            }
            func corners(_ p: [[Double]]) -> [CLLocationCoordinate2D] { p.filter { $0.count == 2 }.map { at($0[0], $0[1]) } }

            // Searched without the app: the same colour, but flat and dashed, because it is somebody's word.
            for (i, g) in l.grounds.enumerated() where g.status == "verified" && (g.t ?? since) >= since {
                outline("ground \(i)", corners(g.polygon), rank: 1, fill: UIColor(resource: .ground).withAlphaComponent(0.32), line: UIColor(resource: .ground), width: 2, dashed: true)
            }
            if v.showJobs && on.jobs {
                for (i, a) in l.areas.enumerated() {
                    guard let p = a.polygon.map(corners), p.count > 2 else { continue }
                    outline("area \(i) \(a.status)", p, rank: 2, line: a.status == "done" ? UIColor(resource: .live) : a.status == "taken" ? UIColor(resource: .go) : UIColor(resource: .ink), width: 2.5)
                    if let name = a.name, !name.isEmpty { spot("area \(i)", .area, at(p.map(\.latitude).reduce(0, +) / Double(p.count), p.map(\.longitude).reduce(0, +) / Double(p.count)), label: name) }
                }
            }
            if v.showJobs && on.offers && l.staff { for (i, o) in l.offers.enumerated() { spot("offer \(i)", .offer, at(o.lat, o.lng), UIColor(resource: .teal)) } }
            outline("draft", v.draft, rank: 4, fill: UIColor(resource: .go).withAlphaComponent(0.2), line: UIColor(resource: .go), width: 2)
            for (i, c) in v.draft.enumerated() { spot("corner \(i)", .corner, c, UIColor(resource: .go)) }
            for s in l.searchers where on.people && !(v.me != nil && l.mine.contains(s.id)) { spot("person \(s.id)", .person, at(s.lat, s.lng), s.live ? UIColor(resource: .live) : UIColor(resource: .gone), name: t("Searchers")) }
            for p in l.pins where on.pins && p.hidden != true && p.status != "rejected" {
                if let lat = p.lat, let lng = p.lng { spot(p.id, .pin, at(lat, lng), p.type == "sos" && p.status == "open" ? UIColor(resource: .red) : UIColor(resource: .violet), name: t("Reports")) }
            }
            if v.center == nil { spot("seen", .seen, at(l.info.seen_lat, l.info.seen_lng), label: l.info.vague == true ? t("Somewhere around here") : t("Last seen here")) }
            if let me = v.me { spot("me", .me, at(me.lat, me.lng), UIColor(resource: .go), name: t("My position")) }
            if on.rings && l.info.vague != true && v.center == nil {
                for km in [1.0, 3, 5] {
                    let k = km * 1000 / 111_195, c = cos(l.info.seen_lat * .pi / 180)
                    outline("ring \(km)", (0..<72).map { let a = Double($0) * .pi / 36; return at(l.info.seen_lat + k * sin(a), l.info.seen_lng + k * cos(a) / c) }, rank: 3, line: UIColor(resource: .ink).withAlphaComponent(0.5), width: 1.5)
                    spot("ring \(km)", .ring, at(l.info.seen_lat + k, l.info.seen_lng), label: "\(Int(km)) km")
                }
            }
            place(points, m)

            // What has not changed stays, so that nothing flickers.
            let wanted = Dictionary(outlines.map { ($0.id, $0) }, uniquingKeysWith: { a, _ in a })
            m.removeOverlays(shapes.filter { wanted[$0.key] == nil }.map(\.value))
            shapes = shapes.filter { wanted[$0.key] != nil }
            for (id, s) in wanted where shapes[id] == nil { shapes[id] = s; add(s, s.rank, m) }

            let picture = [l.cellsVersion, on.heat ? 1 : 0, on.recent ? 1 : 0]
            if drawnCells != picture {
                drawnCells = picture
                if let heat { m.removeOverlay(heat) }
                heat = Heat(!on.heat ? [:] : on.recent ? l.cells.filter { l.walked[$0.key] ?? 0 >= since } : l.cells)
                if let heat { add(heat, 0, m) }
            }
        }
        private func add(_ o: any MKOverlay, _ rank: Int, _ m: MKMapView) {
            let there = m.overlays(in: .aboveRoads)
            m.insertOverlay(o, at: there.firstIndex { ($0 as? Shape)?.rank ?? 0 > rank } ?? there.count, level: .aboveRoads)
        }
        private func place(_ points: [Spot], _ m: MKMapView) {
            let wanted = Dictionary(points.map { ($0.id, $0) }, uniquingKeysWith: { a, _ in a }), newPhoto = drawnPhoto !== view?.photo
            drawnPhoto = view?.photo
            m.removeAnnotations(spots.filter { wanted[$0.key] == nil }.map(\.value))
            spots = spots.filter { wanted[$0.key] != nil }
            var fresh: [Spot] = []
            for (id, s) in wanted {
                guard let old = spots[id] else { spots[id] = s; fresh.append(s); continue }
                if old.coordinate.latitude != s.coordinate.latitude || old.coordinate.longitude != s.coordinate.longitude { UIView.animate(withDuration: 0.3) { old.coordinate = s.coordinate } }
                if old.look != s.look || (newPhoto && s.kind == .seen) { old.look = s.look; (m.view(for: old) as? SpotView)?.show(old, view?.photo) }
            }
            m.addAnnotations(fresh)
        }
    }
}

/// A dot, a photo or a short text on the map.
private final class SpotView: MKAnnotationView {
    private let dot = UIView(), face = UIImageView(), label = Tag()
    override init(annotation: (any MKAnnotation)?, reuseIdentifier: String?) {
        super.init(annotation: annotation, reuseIdentifier: reuseIdentifier)
        for v in [dot, face, label] as [UIView] { addSubview(v) }
        dot.layer.borderColor = UIColor.white.cgColor
        dot.layer.borderWidth = 2.5
        face.contentMode = .scaleAspectFill
        face.clipsToBounds = true
        face.layer.borderColor = UIColor.white.cgColor
        face.layer.borderWidth = 3
        face.backgroundColor = .systemRed
        for v in [dot, self] { v.isUserInteractionEnabled = v === self }
        displayPriority = .required
        collisionMode = .none
    }
    required init?(coder: NSCoder) { fatalError("not used") }

    func show(_ s: MapView.Spot, _ photo: UIImage?) {
        let size: CGFloat = switch s.kind { case .me: 22; case .pin: 20; case .person, .offer, .corner: 18; case .seen: 52; case .ring, .area: 0 }
        bounds = CGRect(x: 0, y: 0, width: max(size, 44), height: max(size, 44)) // big enough for a finger
        let middle = CGRect(x: (bounds.width - size) / 2, y: (bounds.height - size) / 2, width: size, height: size)
        dot.isHidden = s.kind == .seen || size == 0
        dot.frame = middle
        dot.layer.cornerRadius = size / 2
        dot.backgroundColor = s.look.color
        dot.layer.shadowOpacity = 0.25; dot.layer.shadowRadius = 2; dot.layer.shadowOffset = CGSize(width: 0, height: 1)
        face.isHidden = s.kind != .seen
        face.frame = middle
        face.layer.cornerRadius = size / 2
        face.image = photo
        label.isHidden = s.look.label == nil
        label.text = s.look.label
        label.sizeToFit()
        label.center = CGPoint(x: bounds.midX, y: size == 0 ? bounds.midY : middle.maxY + 4 + label.bounds.height / 2)
        zPriority = MKAnnotationViewZPriority(Float(100 + s.kind.rawValue * 100))
        isAccessibilityElement = true
        accessibilityLabel = s.look.label ?? s.look.name
        accessibilityTraits = s.kind == .pin ? .button : .staticText
    }
}
private final class Tag: UILabel {
    override init(frame: CGRect) {
        super.init(frame: frame)
        font = .systemFont(ofSize: 13, weight: .semibold)
        textColor = UIColor(resource: .ink)
        textAlignment = .center
        backgroundColor = UIColor(resource: .solid).withAlphaComponent(0.88)
        layer.cornerRadius = 9
        clipsToBounds = true
    }
    required init?(coder: NSCoder) { fatalError("not used") }
    override func sizeThatFits(_ size: CGSize) -> CGSize { let s = super.sizeThatFits(size); return CGSize(width: s.width + 14, height: s.height + 4) }
}

/// Where people have walked: one pixel per grid square, smoothed, as on the web.
private final class Heat: NSObject, MKOverlay {
    let picture: CGImage, boundingMapRect: MKMapRect
    var coordinate: CLLocationCoordinate2D { MKMapPoint(x: boundingMapRect.midX, y: boundingMapRect.midY).coordinate }

    init?(_ cells: [Cell: Int]) {
        guard let first = cells.keys.first else { return nil }
        var x0 = first.x, x1 = first.x, y0 = first.y, y1 = first.y
        for c in cells.keys { x0 = min(x0, c.x); x1 = max(x1, c.x); y0 = min(y0, c.y); y1 = max(y1, c.y) }
        var k = 0
        while max(x1 - x0, y1 - y0) >> k > 1400 { k += 1 }
        let gx = (x0 >> k) - 2, gy = (y0 >> k) - 2, w = (x1 >> k) - gx + 3, h = (y1 >> k) - gy + 3
        let colors = [UIColor(resource: .heat1), UIColor(resource: .heat2), UIColor(resource: .heat3), UIColor(resource: .heat4)].map { color -> [Double] in
            var (r, g, b, a) = (CGFloat(), CGFloat(), CGFloat(), CGFloat())
            color.getRed(&r, green: &g, blue: &b, alpha: &a)
            return [r, g, b, a].map { ($0 * 255).rounded() }
        }
        var level = [Int](repeating: 0, count: w * h)
        for (c, passes) in cells { let i = ((c.y >> k) - gy) * w + (c.x >> k) - gx; level[i] = max(level[i], min(max(passes, 1), 4)) }
        var px = [UInt8](repeating: 0, count: w * h * 4)
        for i in 0..<(w * h) where level[i] > 0 {
            let c = colors[level[i] - 1], a = c[3] / 255
            for j in 0..<3 { px[i * 4 + j] = UInt8(c[j] * a) }
            px[i * 4 + 3] = UInt8(c[3])
        }
        guard let provider = CGDataProvider(data: Data(px) as CFData),
              let image = CGImage(width: w, height: h, bitsPerComponent: 8, bitsPerPixel: 32, bytesPerRow: w * 4, space: CGColorSpaceCreateDeviceRGB(),
                                  bitmapInfo: CGBitmapInfo(rawValue: CGImageAlphaInfo.premultipliedLast.rawValue), provider: provider, decode: nil, shouldInterpolate: true, intent: .defaultIntent) else { return nil }
        let n = Double(1 << k)
        func corner(_ x: Int, _ y: Int) -> MKMapPoint { let c = Geo.center(Double(x) * n - 0.5, Double(y) * n - 0.5); return MKMapPoint(CLLocationCoordinate2D(latitude: c.lat, longitude: c.lng)) }
        let a = corner(gx, gy), b = corner(gx + w, gy + h)
        let up = max(1, min(6, 3000 / max(w, h))) // enlarged once and smoothly; the map would do it for every tile, and roughly
        guard let big = CGContext(data: nil, width: w * up, height: h * up, bitsPerComponent: 8, bytesPerRow: 0, space: CGColorSpaceCreateDeviceRGB(), bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue) else { return nil }
        big.interpolationQuality = .high
        big.draw(image, in: CGRect(x: 0, y: 0, width: w * up, height: h * up))
        guard let steps = big.makeImage() else { return nil }
        let soft = CIImage(cgImage: steps).applyingGaussianBlur(sigma: Double(up) * 0.7)
        picture = CIContext().createCGImage(soft, from: CGRect(x: 0, y: 0, width: w * up, height: h * up)) ?? steps
        boundingMapRect = MKMapRect(x: min(a.x, b.x), y: min(a.y, b.y), width: abs(b.x - a.x), height: abs(b.y - a.y))
    }
}
private final class HeatRenderer: MKOverlayRenderer {
    private let picture: CGImage
    init(_ h: Heat) { picture = h.picture; super.init(overlay: h) }
    override func draw(_ part: MKMapRect, zoomScale: MKZoomScale, in c: CGContext) {
        let r = rect(for: overlay.boundingMapRect)
        c.interpolationQuality = .high
        c.translateBy(x: 0, y: r.minY + r.maxY) // pictures are drawn from the bottom up
        c.scaleBy(x: 1, y: -1)
        c.draw(picture, in: r)
    }
}

/// Only a map, to choose a place before the search exists.
struct PlaceMap: View {
    @Binding var center: CLLocationCoordinate2D
    @State private var focus: MapView.Focus?
    var body: some View {
        MapView(live: nil, focus: focus, center: $center)
            .task { try? await Task.sleep(for: .seconds(0.3)); focus = .init(at: [center]) } // the form learns the place a moment later
    }
}
