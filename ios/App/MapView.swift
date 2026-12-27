import MapLibre
import SearchCore
import SwiftUI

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

    private var style: URL { Bundle.main.url(forResource: satellite ? "map-photo" : scheme == .dark ? "map-dark" : "map-light", withExtension: "json")! }

    struct Focus: Equatable {
        let id = UUID()
        let at: [CLLocationCoordinate2D]
        static func == (a: Focus, b: Focus) -> Bool { a.id == b.id }
    }

    func makeCoordinator() -> Coordinator { Coordinator() }
    func makeUIView(context: Context) -> MLNMapView {
        let m = MLNMapView(frame: .zero, styleURL: style)
        m.delegate = context.coordinator
        m.allowsRotating = false
        m.allowsTilting = false
        m.compassView.isHidden = true
        m.logoView.isHidden = true
        m.automaticallyAdjustsContentInset = false
        m.contentInset = covered
        m.maximumZoomLevel = 19
        let tap = UITapGestureRecognizer(target: context.coordinator, action: #selector(Coordinator.tapped))
        for case let g as UITapGestureRecognizer in m.gestureRecognizers ?? [] where g.numberOfTapsRequired == 2 { tap.require(toFail: g) }
        m.addGestureRecognizer(tap)
        let at = me.map { CLLocationCoordinate2D(latitude: $0.lat, longitude: $0.lng) } ?? live.map { CLLocationCoordinate2D(latitude: $0.info.seen_lat, longitude: $0.info.seen_lng) } ?? center?.wrappedValue ?? CLLocationCoordinate2D()
        m.setCenter(at, zoomLevel: live?.info.vague == true ? 11 : live == nil ? 12 : 14, animated: false)
        return m
    }
    func updateUIView(_ m: MLNMapView, context: Context) {
        let c = context.coordinator
        if c.style != style { if c.style != nil { c.ready = false; m.styleURL = style }; c.style = style }
        if c.follow != follow, let me { m.setCenter(CLLocationCoordinate2D(latitude: me.lat, longitude: me.lng), zoomLevel: max(16, m.zoomLevel), animated: true) }
        c.follow = follow
        // Corners tapped quickly must not count as a double tap, or as a tap and drag that zooms.
        for g in m.gestureRecognizers ?? [] where (g as? UITapGestureRecognizer)?.numberOfTapsRequired == 2 || (g as? UILongPressGestureRecognizer)?.numberOfTapsRequired == 1 { g.isEnabled = onTap == nil }
        if m.contentInset != covered { m.setContentInset(covered, animated: false, completionHandler: nil) }
        m.attributionButtonPosition = covered.left > 0 ? .bottomRight : .topLeft
        if let focus, focus != c.focus {
            let edges = UIEdgeInsets(top: 70, left: 50, bottom: 50, right: 50)
            if focus.at.count > 1 { var p = focus.at; m.setVisibleCoordinates(&p, count: UInt(p.count), edgePadding: edges, animated: true) }
            else if let p = focus.at.first { m.setCenter(p, zoomLevel: max(16, m.zoomLevel), animated: true) }
        }
        c.focus = focus
        c.view = self
        c.draw(m)
    }

    @MainActor final class Coordinator: NSObject, @preconcurrency MLNMapViewDelegate {
        var view: MapView?, style: URL?, ready = false, follow = 0, focus: Focus?
        private var drawnCells: [Int] = [], drawnPhoto: UIImage?

        @objc func tapped(_ g: UITapGestureRecognizer) {
            guard let m = g.view as? MLNMapView, let v = view else { return }
            let p = g.location(in: m)
            if let onTap = v.onTap { onTap(m.convert(p, toCoordinateFrom: m)); return }
            let hit = m.visibleFeatures(in: CGRect(x: p.x - 16, y: p.y - 16, width: 32, height: 32), styleLayerIdentifiers: ["pins"])
            if let id = hit.compactMap({ $0.attribute(forKey: "id") as? String }).first { v.onPin?(id) }
        }
        func mapView(_ m: MLNMapView, didFinishLoading s: MLNStyle) {
            ready = true; drawnCells = []; drawnPhoto = nil
            let anchor = s.layer(withIdentifier: "overlay-anchor")
            func source(_ id: String) -> MLNShapeSource { let x = MLNShapeSource(identifier: id, shape: nil); s.addSource(x); return x }
            func below(_ l: MLNStyleLayer) { if let anchor { s.insertLayer(l, below: anchor) } else { s.addLayer(l) } }

            let grounds = source("grounds"), areas = source("areas"), people = source("people"), pins = source("pins"), seen = source("seen"), me = source("me"), offers = source("offers"), draft = source("draft"), corners = source("corners"), rings = source("rings")
            // Searched without the app: the same colour, but flat and dashed, because it is somebody's word.
            let ground = MLNFillStyleLayer(identifier: "ground-fill", source: grounds)
            ground.fillColor = NSExpression(forConstantValue: UIColor(resource: .ground))
            ground.fillOpacity = NSExpression(forConstantValue: 0.32)
            below(ground)
            let edge = MLNLineStyleLayer(identifier: "ground-line", source: grounds)
            edge.lineColor = NSExpression(forConstantValue: UIColor(resource: .ground))
            edge.lineWidth = NSExpression(forConstantValue: 2)
            edge.lineDashPattern = NSExpression(forConstantValue: [2, 2])
            below(edge)
            let area = MLNLineStyleLayer(identifier: "area-line", source: areas)
            area.lineColor = NSExpression(format: "TERNARY(status == 'done', %@, TERNARY(status == 'taken', %@, %@))", UIColor(resource: .live), UIColor(resource: .go), UIColor(resource: .ink))
            area.lineWidth = NSExpression(forConstantValue: 2.5)
            below(area)

            let ring = MLNLineStyleLayer(identifier: "ring", source: rings)
            ring.lineColor = NSExpression(forConstantValue: UIColor(resource: .ink))
            ring.lineOpacity = NSExpression(forConstantValue: 0.5)
            ring.lineWidth = NSExpression(forConstantValue: 1.5)
            below(ring)
            let far = MLNSymbolStyleLayer(identifier: "ring-label", source: rings)
            far.text = NSExpression(forKeyPath: "label")
            far.textFontNames = NSExpression(forConstantValue: ["Noto Sans Bold"])
            far.textFontSize = NSExpression(forConstantValue: 13)
            far.textColor = NSExpression(forConstantValue: UIColor(resource: .ink))
            far.textHaloColor = NSExpression(forConstantValue: UIColor(resource: .solid))
            far.textHaloWidth = NSExpression(forConstantValue: 2)
            far.predicate = NSPredicate(format: "label != nil")
            s.addLayer(far)

            func dot(_ id: String, _ src: MLNSource, _ color: NSExpression, _ radius: Double) {
                let l = MLNCircleStyleLayer(identifier: id, source: src)
                l.circleColor = color
                l.circleRadius = NSExpression(forConstantValue: radius)
                l.circleStrokeColor = NSExpression(forConstantValue: UIColor.white)
                l.circleStrokeWidth = NSExpression(forConstantValue: 2.5)
                s.addLayer(l)
            }
            dot("people", people, NSExpression(format: "TERNARY(live == YES, %@, %@)", UIColor(resource: .live), UIColor(resource: .gone)), 7)
            let name = MLNSymbolStyleLayer(identifier: "area-name", source: areas)
            name.text = NSExpression(forKeyPath: "name")
            name.textFontNames = NSExpression(forConstantValue: ["Noto Sans Bold"])
            name.textFontSize = NSExpression(forConstantValue: 14)
            name.textColor = NSExpression(forConstantValue: UIColor(resource: .ink))
            name.textHaloColor = NSExpression(forConstantValue: UIColor(resource: .solid))
            name.textHaloWidth = NSExpression(forConstantValue: 2)
            s.addLayer(name)
            let shape = MLNFillStyleLayer(identifier: "draft", source: draft)
            shape.fillColor = NSExpression(forConstantValue: UIColor(resource: .go))
            shape.fillOpacity = NSExpression(forConstantValue: 0.2)
            s.addLayer(shape)
            dot("corners", corners, NSExpression(forConstantValue: UIColor(resource: .go)), 7)
            dot("offers", offers, NSExpression(forConstantValue: UIColor(resource: .teal)), 7)
            dot("pins", pins, NSExpression(format: "TERNARY(urgent == YES, %@, %@)", UIColor(resource: .red), UIColor(resource: .violet)), 8)
            let face = MLNSymbolStyleLayer(identifier: "seen", source: seen)
            face.iconImageName = NSExpression(forConstantValue: "face")
            face.iconAllowsOverlap = NSExpression(forConstantValue: true)
            face.text = NSExpression(forKeyPath: "label")
            face.textFontNames = NSExpression(forConstantValue: ["Noto Sans Bold"])
            face.textFontSize = NSExpression(forConstantValue: 14)
            face.textAnchor = NSExpression(forConstantValue: "top")
            face.textOffset = NSExpression(forConstantValue: NSValue(cgVector: CGVector(dx: 0, dy: 2)))
            face.textColor = NSExpression(forConstantValue: UIColor(resource: .ink))
            face.textHaloColor = NSExpression(forConstantValue: UIColor(resource: .solid))
            face.textHaloWidth = NSExpression(forConstantValue: 2)
            face.textAllowsOverlap = NSExpression(forConstantValue: true)
            s.addLayer(face)
            dot("me", me, NSExpression(forConstantValue: UIColor(resource: .go)), 9)
            draw(m)
        }
        func mapViewRegionIsChanging(_ m: MLNMapView) { view?.center?.wrappedValue = m.centerCoordinate }

        func draw(_ m: MLNMapView) {
            guard ready, let v = view, let s = m.style, let l = v.live else { return }
            let on = v.layers, since = on.recent ? nowMs() - 86_400_000 : 0
            func set(_ id: String, _ shapes: [MLNShape & MLNFeature]) { (s.source(withIdentifier: id) as? MLNShapeSource)?.shape = MLNShapeCollectionFeature(shapes: shapes) }
            func point(_ lat: Double, _ lng: Double, _ a: [String: any Sendable] = [:]) -> MLNPointFeature {
                let f = MLNPointFeature(); f.coordinate = CLLocationCoordinate2D(latitude: lat, longitude: lng); f.attributes = a; return f
            }
            func polygon(_ p: [[Double]]) -> MLNPolygonFeature {
                var c = (p + p.prefix(1)).filter { $0.count == 2 }.map { CLLocationCoordinate2D(latitude: $0[0], longitude: $0[1]) }
                return MLNPolygonFeature(coordinates: &c, count: UInt(c.count))
            }
            set("grounds", l.grounds.filter { $0.status == "verified" && ($0.t ?? since) >= since }.map { polygon($0.polygon) })
            set("areas", v.showJobs && on.jobs ? l.areas.compactMap { a in a.polygon.map { let f = polygon($0); f.attributes = ["name": a.name ?? "", "status": a.status]; return f } } : [])
            set("offers", v.showJobs && on.offers && l.staff ? l.offers.map { point($0.lat, $0.lng) } : [])
            set("draft", v.draft.count > 2 ? [polygon(v.draft.map { [$0.latitude, $0.longitude] })] : [])
            set("corners", v.draft.map { point($0.latitude, $0.longitude) })
            set("people", l.searchers.filter { on.people && !(v.me != nil && l.mine.contains($0.id)) }.map { point($0.lat, $0.lng, ["live": $0.live]) })
            set("pins", l.pins.compactMap { p in
                guard on.pins, let lat = p.lat, let lng = p.lng, p.hidden != true, p.status != "rejected" else { return nil }
                return point(lat, lng, ["id": p.id, "urgent": p.type == "sos" && p.status == "open"])
            })
            set("seen", v.center != nil ? [] : [point(l.info.seen_lat, l.info.seen_lng, ["label": l.info.vague == true ? t("Somewhere around here") : t("Last seen here")])])
            set("me", v.me.map { [point($0.lat, $0.lng)] } ?? [])
            if drawnPhoto == nil || drawnPhoto !== v.photo { s.setImage(round(v.photo), forName: "face"); drawnPhoto = v.photo }
            let rings = on.rings && l.info.vague != true && v.center == nil ? [1.0, 3, 5] : []
            set("rings", rings.map { km in
                let k = km * 1000 / 111_195, c = cos(l.info.seen_lat * .pi / 180)
                return polygon((0..<72).map { i in let a = Double(i) * .pi / 36; return [l.info.seen_lat + k * sin(a), l.info.seen_lng + k * cos(a) / c] })
            } + rings.map { point(l.info.seen_lat + $0 * 1000 / 111_195, l.info.seen_lng, ["label": "\(Int($0)) km"]) })
            let picture = [l.cellsVersion, on.heat ? 1 : 0, on.recent ? 1 : 0]
            if drawnCells != picture { drawnCells = picture; heat(s, !on.heat ? [:] : on.recent ? l.cells.filter { l.walked[$0.key] ?? 0 >= since } : l.cells) }
        }

        private func round(_ photo: UIImage?) -> UIImage {
            UIGraphicsImageRenderer(size: CGSize(width: 52, height: 52)).image { c in
                let r = CGRect(x: 0, y: 0, width: 52, height: 52), inner = r.insetBy(dx: 3, dy: 3)
                UIColor.white.setFill(); UIBezierPath(ovalIn: r).fill()
                UIBezierPath(ovalIn: inner).addClip()
                UIColor.systemRed.setFill(); c.fill(inner)
                guard let photo, photo.size.width > 0 else { return }
                let k = max(inner.width / photo.size.width, inner.height / photo.size.height), w = photo.size.width * k, h = photo.size.height * k
                photo.draw(in: CGRect(x: inner.midX - w / 2, y: inner.midY - h / 2, width: w, height: h))
            }
        }

        /// One pixel per grid square, smoothed and laid on the map as an image, as on the web.
        private func heat(_ s: MLNStyle, _ cells: [Cell: Int]) {
            if let l = s.layer(withIdentifier: "heat") { s.removeLayer(l) }
            if let x = s.source(withIdentifier: "heat") { s.removeSource(x) }
            guard let first = cells.keys.first else { return }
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
                  let small = CGImage(width: w, height: h, bitsPerComponent: 8, bitsPerPixel: 32, bytesPerRow: w * 4, space: CGColorSpaceCreateDeviceRGB(),
                                      bitmapInfo: CGBitmapInfo(rawValue: CGImageAlphaInfo.premultipliedLast.rawValue), provider: provider, decode: nil, shouldInterpolate: true, intent: .defaultIntent) else { return }
            let up = max(1, min(6, 3000 / max(w, h))), f = UIGraphicsImageRendererFormat()
            f.scale = 1
            let big = UIGraphicsImageRenderer(size: CGSize(width: w * up, height: h * up), format: f).image { c in
                c.cgContext.interpolationQuality = .high
                UIImage(cgImage: small).draw(in: CGRect(x: 0, y: 0, width: w * up, height: h * up))
            }
            let n = Double(1 << k)
            func corner(_ x: Int, _ y: Int) -> CLLocationCoordinate2D { let c = Geo.center(Double(x) * n - 0.5, Double(y) * n - 0.5); return CLLocationCoordinate2D(latitude: c.lat, longitude: c.lng) }
            let source = MLNImageSource(identifier: "heat", coordinateQuad: MLNCoordinateQuad(topLeft: corner(gx, gy), bottomLeft: corner(gx, gy + h), bottomRight: corner(gx + w, gy + h), topRight: corner(gx + w, gy)), image: big)
            s.addSource(source)
            let layer = MLNRasterStyleLayer(identifier: "heat", source: source)
            layer.rasterFadeDuration = NSExpression(forConstantValue: 0)
            if let line = s.layer(withIdentifier: "ground-line") { s.insertLayer(layer, below: line) } else { s.addLayer(layer) }
        }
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
