import CoreImage
import MapKit
import SearchCore
import SwiftUI

/// The area being marked. It changes with every move of the finger, so only what shows it is told; the rest only learns that there is one.
@MainActor @Observable final class Sketch {
    var outline: Outline? { didSet { if kind != outline?.kind { kind = outline?.kind }; paint?() } }
    private(set) var kind: Outline.Kind?
    var on: Bool { kind != nil }
    @ObservationIgnored var paint: (() -> Void)?
}
/// Draws its content on its own, so that what it reads does not redraw the whole page.
struct Own<Content: View>: View {
    @ViewBuilder let content: () -> Content
    var body: some View { content() }
}

/// Apple's map with everything about a search on it.
struct MapView: UIViewRepresentable {
    let live: Live?
    var me: Fix?
    var path: [[Fix]] = [] // where I went on this walk
    var photo: UIImage?
    var satellite = false
    /// Many close together become one with their number. Otherwise they are tiny dots from far away.
    var grouped = false
    var follow = 0 // changes when the map should jump to my position
    var tracks = false // during a walk the map goes along, except for a while after somebody has looked elsewhere
    var showJobs = false
    var layers = Layers()
    var covered = UIEdgeInsets.zero // by the panel; the center of the map is the middle of the rest
    var focus: Focus? // a place or an outline to show, whenever it changes
    var sketch: Sketch? // the area being marked
    var onGrab: ((String, CLLocationCoordinate2D) -> Void)? // one of its handles was pulled there
    var sight: Aim?
    var onTap: ((CLLocationCoordinate2D) -> Void)?
    var onPin: ((String) -> Void)?
    var center: Binding<CLLocationCoordinate2D>?
    var aim: Aim? // a crosshair in the middle, to choose a place on the big map
    var onHelp: ((String) -> Void)?
    var onNeed: ((String) -> Void)? // for the team: something needed, or somebody on the way there without an offer
    var onArea: ((String) -> Void)?, onZone: ((String) -> Void)?
    var onHold: ((CLLocationCoordinate2D) -> Void)? // a long press, or a click with the other button of a mouse
    var held: CLLocationCoordinate2D? // where that was, while the menu for it is open
    var onDrop: ((String, CLLocationCoordinate2D) -> Void)? // somebody available was dragged there
    @Environment(\.colorScheme) private var scheme
    @Environment(Model.self) private var model: Model?

    /// Tells where the crosshair is when somebody asks.
    @MainActor final class Aim {
        var at: () -> CLLocationCoordinate2D? = { nil }
        /// The shorter side of what can be seen, in meters.
        var across: () -> Double? = { nil }
    }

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
        let grab = UILongPressGestureRecognizer(target: context.coordinator, action: #selector(Coordinator.grabbed))
        grab.minimumPressDuration = 0; grab.delegate = context.coordinator
        m.addGestureRecognizer(grab)
        context.coordinator.grab = grab
        tap.delegate = context.coordinator
        // A tap on an area opens it. It waits for a second tap, which zooms.
        let press = UITapGestureRecognizer(target: context.coordinator, action: #selector(Coordinator.pressed)), twice = UITapGestureRecognizer()
        twice.numberOfTapsRequired = 2; twice.cancelsTouchesInView = false; press.cancelsTouchesInView = false
        (press.delegate, twice.delegate) = (context.coordinator, context.coordinator)
        press.require(toFail: twice)
        m.addGestureRecognizer(twice); m.addGestureRecognizer(press)
        let hold = UILongPressGestureRecognizer(target: context.coordinator, action: #selector(Coordinator.heldDown)), other = UITapGestureRecognizer(target: context.coordinator, action: #selector(Coordinator.heldDown))
        other.buttonMaskRequired = .secondary; other.allowedTouchTypes = [UITouch.TouchType.indirectPointer.rawValue as NSNumber]
        (hold.delegate, other.delegate) = (context.coordinator, context.coordinator)
        press.require(toFail: hold) // held inside a zone it is still a hold
        m.addGestureRecognizer(hold); m.addGestureRecognizer(other)
        let cross = context.coordinator.cross
        cross.image = UIImage(systemName: "scope", withConfiguration: UIImage.SymbolConfiguration(pointSize: 44, weight: .semibold))
        cross.tintColor = UIColor(resource: .go)
        cross.layer.shadowColor = UIColor.white.cgColor; cross.layer.shadowOpacity = 1; cross.layer.shadowRadius = 2; cross.layer.shadowOffset = .zero
        cross.sizeToFit()
        cross.isHidden = true
        m.addSubview(cross)
        let at = live.map { CLLocationCoordinate2D(latitude: $0.info.seen_lat, longitude: $0.info.seen_lng) } ?? me.map { CLLocationCoordinate2D(latitude: $0.lat, longitude: $0.lng) } ?? center?.wrappedValue ?? CLLocationCoordinate2D()
        let metres = live?.info.vague == true ? 12_000.0 : live == nil ? 5000 : center != nil ? 700 : 1500
        m.setRegion(MKCoordinateRegion(center: at, latitudinalMeters: metres, longitudinalMeters: metres), animated: false)
        return m
    }
    func updateUIView(_ m: MKMapView, context: Context) {
        let c = context.coordinator
        c.view = self
        if c.satellite != satellite {
            c.satellite = satellite
            m.overrideUserInterfaceStyle = satellite ? .dark : .unspecified // a photo from above is dark by day too
            if satellite { m.preferredConfiguration = MKHybridMapConfiguration(elevationStyle: .flat) }
            else { let plain = MKStandardMapConfiguration(elevationStyle: .flat, emphasisStyle: .muted); plain.showsTraffic = false; m.preferredConfiguration = plain }
        }
        if m.layoutMargins != covered { m.layoutMargins = covered }
        c.drawing(sketch?.on == true, m)
        sketch?.paint = { [weak c, weak m] in if let c, let m { c.sketch(m) } }
        c.cross.isHidden = aim == nil
        let middle = { [weak m, covered] in m.map { CGPoint(x: (covered.left + $0.bounds.width - covered.right) / 2, y: (covered.top + $0.bounds.height - covered.bottom) / 2) } ?? .zero }
        c.cross.center = middle()
        aim?.at = { [weak m] in m.map { $0.convert(middle(), toCoordinateFrom: $0) } }
        // What stays free once the panel is small, below the buttons and an alarm.
        let free = { [weak m, covered] in m.map { CGRect(x: covered.left, y: 0, width: $0.bounds.width - covered.left - covered.right, height: $0.bounds.height).inset(by: UIEdgeInsets(top: 170, left: 0, bottom: min(covered.bottom, 230), right: 0)) } ?? .zero }
        sight?.at = { [weak m] in m.map { let f = free(); return $0.convert(CGPoint(x: f.midX, y: f.midY), toCoordinateFrom: $0) } }
        sight?.across = { [weak m] in m.map { let f = free(); return $0.visibleMapRect.width / MKMapPointsPerMeterAtLatitude($0.region.center.latitude) * min(f.width, f.height) / max(1, $0.bounds.width) } }
        if c.follow != follow, let me { go(m, CLLocationCoordinate2D(latitude: me.lat, longitude: me.lng)); c.look(for: 2, m) }
        c.follow = follow
        if let focus, focus != c.focus {
            if focus.at.count > 1 {
                let all = focus.at.map(MKMapPoint.init).reduce(MKMapRect.null) { $0.union(MKMapRect(origin: $1, size: MKMapSize())) }
                m.setVisibleMapRect(all, edgePadding: UIEdgeInsets(top: 70, left: 50, bottom: 50, right: 50), animated: true)
            } else if let p = focus.at.first { go(m, p) }
            c.look(for: Self.pause, m)
        }
        c.focus = focus
        c.base(m, model?.blind == true, dark: satellite || scheme == .dark)
        c.draw(m, dark: satellite || scheme == .dark)
        c.sketch(m)
        c.track(m)
    }
    /// Seconds to look around before the map returns to where you are.
    static let pause = 15.0
    /// Moves there, and closer if the map shows more than the surroundings.
    private func go(_ m: MKMapView, _ to: CLLocationCoordinate2D) {
        let now = m.region.span.latitudeDelta * 111_195, metres = min(now, 600)
        m.setRegion(MKCoordinateRegion(center: to, latitudinalMeters: metres, longitudinalMeters: 1), animated: true)
    }

    /// Something at one point. The kinds are listed from the bottom to the top.
    enum Kind: Int { case ring, area, goal, person, offer, pin, seen, corner, me }
    struct Look: Equatable { var color: UIColor?, label: String?, name: String?, movable = false, need: String?, icon: String?, crowd: String? }
    final class Spot: NSObject, MKAnnotation {
        @objc dynamic var coordinate: CLLocationCoordinate2D
        let id: String, kind: Kind
        var look: Look
        var opens: Bool { kind == .pin || kind == .offer || look.need != nil }
        init(_ id: String, _ kind: Kind, _ at: CLLocationCoordinate2D, _ look: Look) { (self.id, self.kind, coordinate, self.look) = (id, kind, at, look) }
    }
    /// An outline on the ground. They are drawn in the order of `rank`.
    final class Shape: MKPolygon {
        var id = "", rank = 1, fill: UIColor?, line: UIColor?, width = 0.0, dashed = false
    }

    /// From somebody on their way to where they are needed; dashed until they have accepted.
    final class Way: MKPolyline { var id = "", dashed = false, own = false }

    @MainActor final class Coordinator: NSObject, MKMapViewDelegate, UIGestureRecognizerDelegate {
        var view: MapView?, satellite: Bool?, follow = 0, focus: Focus?, tap: UITapGestureRecognizer?, grab: UILongPressGestureRecognizer?
        private var pulled: (id: String, off: CGPoint)?
        let cross = UIImageView()
        private var spots: [String: Spot] = [:], shapes: [String: Shape] = [:], ways: [String: Way] = [:]
        private var held: String? // the one being dragged stays in the hand during live updates
        private var heat: Heat?, drawnCells: [Int] = [], drawnPhoto: UIImage?, drawnGrouped = false, dark: Bool?, isDrawing: Bool?

        /// While an area is being drawn, corners tapped quickly must not count as a double tap that zooms, nor open a pin.
        func drawing(_ on: Bool, _ m: MKMapView) {
            guard isDrawing != on else { return }
            isDrawing = on
            tap?.isEnabled = on
            func all(_ v: UIView, _ depth: Int) -> [UIGestureRecognizer] { (v.gestureRecognizers ?? []) + (depth == 0 ? [] : v.subviews.flatMap { all($0, depth - 1) }) }
            for g in all(m, 2) where g !== tap && g !== grab && ((g as? UITapGestureRecognizer)?.numberOfTapsRequired == 2 || (g as? UILongPressGestureRecognizer)?.numberOfTapsRequired == 1) { g.isEnabled = !on }
            for s in spots.values { m.view(for: s)?.isEnabled = !on && s.kind == .pin }
        }
        func gestureRecognizer(_ g: UIGestureRecognizer, shouldRecognizeSimultaneouslyWith other: UIGestureRecognizer) -> Bool { true }
        /// What stands on the map comes before the area under it.
        func gestureRecognizer(_ g: UIGestureRecognizer, shouldReceive touch: UITouch) -> Bool {
            if g === grab || g === tap {
                guard let m = g.view as? MKMapView, let near = handle(touch.location(in: m), m) else { return g === tap }
                if g === grab { pulled = near }
                return g === grab
            }
            var v = touch.view
            while let x = v { if let a = x as? MKAnnotationView { return (a.annotation as? Spot)?.kind == .area }; v = x.superview }
            return true
        }
        @objc func pressed(_ g: UITapGestureRecognizer) {
            guard isDrawing != true, let m = g.view as? MKMapView, let v = view else { return }
            let p = m.convert(g.location(in: m), toCoordinateFrom: m)
            var hit = false
            defer { if !hit, ProcessInfo.processInfo.isiOSAppOnMac { v.onHold?(p) } }
            defer { if !hit, let z = v.live?.zones.last(where: { v.layers.shows($0.found) && p.latitude.isFinite && $0.has(p.latitude, p.longitude) }), let open = v.onZone { hit = true; look(for: MapView.pause, m); open(z.id) } }
            guard let open = v.onArea, v.showJobs else { return }
            if let a = v.live?.areas.last(where: { a in v.layers.shows(a.found) && a.polygon.map { p.latitude.isFinite && $0.allSatisfy { $0.count == 2 } && Geo.inside(p.latitude, p.longitude, $0) } == true }) { hit = true; look(for: MapView.pause, m); open(a.id) }
        }
        @objc func heldDown(_ g: UIGestureRecognizer) {
            guard isDrawing != true, held == nil, let m = g.view as? MKMapView, let open = view?.onHold, g.state == (g is UILongPressGestureRecognizer ? .began : .ended) else { return }
            UIImpactFeedbackGenerator(style: .medium).impactOccurred()
            look(for: MapView.pause, m)
            open(m.convert(g.location(in: m), toCoordinateFrom: m))
        }
        /// The handle under the finger, and how far beside its middle the finger is, so that nothing jumps.
        private func handle(_ p: CGPoint, _ m: MKMapView) -> (id: String, off: CGPoint)? {
            let all = (view?.sketch?.outline?.handles ?? []).map { h in let q = m.convert(CLLocationCoordinate2D(latitude: h.lat, longitude: h.lng), toPointTo: m); return (id: h.id, off: CGPoint(x: q.x - p.x, y: q.y - p.y)) }
            return all.min { hypot($0.off.x, $0.off.y) < hypot($1.off.x, $1.off.y) }.flatMap { hypot($0.off.x, $0.off.y) < 30 ? $0 : nil }
        }
        @objc func grabbed(_ g: UILongPressGestureRecognizer) {
            guard let m = g.view as? MKMapView, let (id, off) = pulled else { return }
            if g.state == .began { m.isScrollEnabled = false; m.isZoomEnabled = false; UISelectionFeedbackGenerator().selectionChanged() }
            if g.state == .changed { let p = g.location(in: m); view?.onGrab?(id, m.convert(CGPoint(x: p.x + off.x, y: p.y + off.y), toCoordinateFrom: m)) }
            if [.ended, .cancelled, .failed].contains(g.state) { m.isScrollEnabled = true; m.isZoomEnabled = true; pulled = nil }
        }
        @objc func tapped(_ g: UITapGestureRecognizer) {
            guard let m = g.view as? MKMapView else { return }
            view?.onTap?(m.convert(g.location(in: m), toCoordinateFrom: m))
        }
        func mapView(_ m: MKMapView, didSelect a: any MKAnnotation) {
            m.deselectAnnotation(a, animated: false)
            if let c = a as? MKClusterAnnotation { if isDrawing != true { m.showAnnotations(c.memberAnnotations, animated: true) }; return }
            look(for: MapView.pause, m)
            if let s = a as? Spot, s.kind == .pin { view?.onPin?(s.id) }
        }
        /// Somebody available is held for a moment, then carried a little above the finger, where it can be seen.
        private func carry(_ g: UILongPressGestureRecognizer, _ v: SpotView, _ m: MKMapView) {
            guard let s = v.annotation as? Spot else { return }
            let p = g.location(in: m), at = m.convert(CGPoint(x: p.x, y: p.y - 34), toCoordinateFrom: m)
            switch g.state {
            case .began, .changed:
                if g.state == .began { held = s.id; v.lifted = true; v.clusteringIdentifier = nil }
                s.coordinate = at
            case .ended, .cancelled:
                (held, v.lifted, v.clusteringIdentifier) = (nil, false, s.look.crowd)
                draw(m, dark: dark == true) // they are still where they were, until they get there themselves
                if g.state == .ended { view?.onDrop?(String(s.id.dropFirst(6)), at) }
            default: break
            }
        }
        private var rest = Date.distantPast, back: Task<Void, Never>?, tracked: CLLocationCoordinate2D?
        /// The map stays where it is for that long.
        func look(for seconds: Double, _ m: MKMapView) {
            rest = Date(timeIntervalSinceNow: seconds); tracked = nil
            back?.cancel()
            back = Task { [weak self, weak m] in
                try? await Task.sleep(for: .seconds(seconds + 0.1))
                if !Task.isCancelled, let self, let m { self.track(m) }
            }
        }
        func track(_ m: MKMapView) {
            guard let v = view, v.tracks else { tracked = nil; return }
            guard held == nil, let me = v.me, rest < .now else { return }
            let to = CLLocationCoordinate2D(latitude: me.lat, longitude: me.lng)
            if let t = tracked, t.latitude == to.latitude, t.longitude == to.longitude { return }
            tracked = to
            m.setCenter(to, animated: true)
        }
        private func touched(_ m: MKMapView) -> Bool { m.subviews.contains { ($0.gestureRecognizers ?? []).contains { [.began, .changed, .ended].contains($0.state) } } }
        /// From far away the names of the areas would cover each other, and big markers too.
        private func far(_ m: MKMapView) -> Bool { m.region.span.latitudeDelta > 0.06 }
        private var wasFar: Bool?
        private func names(_ m: MKMapView) { // called for every frame, so only a change goes through all of them
            let far = far(m), grouped = view?.grouped == true
            guard far != wasFar else { return }
            wasFar = far
            for s in spots.values { (m.view(for: s) as? SpotView)?.stand(far, grouped) }
        }
        func mapView(_ m: MKMapView, regionWillChangeAnimated animated: Bool) { if view?.tracks == true, touched(m) { look(for: MapView.pause, m) } }
        func mapViewDidChangeVisibleRegion(_ m: MKMapView) { names(m); trace(m);
            view?.center?.wrappedValue = m.centerCoordinate
            if view?.tracks == true, touched(m) { look(for: MapView.pause, m) }
        }

        func mapView(_ m: MKMapView, viewFor a: any MKAnnotation) -> MKAnnotationView? {
            if let c = a as? MKClusterAnnotation { let v = m.dequeueReusableAnnotationView(withIdentifier: "crowd") as? CrowdView ?? CrowdView(annotation: a, reuseIdentifier: "crowd"); v.annotation = a; v.show(c); return v }
            guard let s = a as? Spot else { return nil }
            let v = m.dequeueReusableAnnotationView(withIdentifier: "spot") as? SpotView ?? SpotView(annotation: a, reuseIdentifier: "spot")
            v.annotation = a
            v.onHold = { [weak self, weak m] g, v in if let m { self?.carry(g, v, m) } }
            v.onTap = { [weak self, weak m] s in if self?.isDrawing == true { return }; if let m { self?.look(for: MapView.pause, m) }; if let need = s.look.need { self?.view?.onNeed?(need) } else { self?.view?.onHelp?(String(s.id.dropFirst(6))) } }
            v.show(s, view?.photo)
            v.isEnabled = s.kind == .pin && isDrawing != true
            v.stand(far(m), view?.grouped == true)
            return v
        }
        func mapView(_ m: MKMapView, rendererFor o: any MKOverlay) -> MKOverlayRenderer {
            if let h = o as? Heat { return HeatRenderer(h) }
            if let s = o as? SavedTiles { return MKTileOverlayRenderer(tileOverlay: s) }
            if let w = o as? Way {
                let r = MKPolylineRenderer(polyline: w)
                r.strokeColor = UIColor(resource: w.dashed ? .asked : .blue)
                r.lineWidth = w.dashed ? 3 : w.own ? 2 : 4 // thin, so that a strip one square wide shows on both sides
                r.lineJoin = .round; r.lineCap = w.dashed ? .butt : .round
                if w.dashed { r.lineDashPattern = [4, 7] }
                return r
            }
            guard let s = o as? Shape else { return MKOverlayRenderer(overlay: o) }
            let r = MKPolygonRenderer(polygon: s)
            r.fillColor = s.fill
            r.strokeColor = s.line
            r.lineWidth = s.width
            r.lineJoin = .round
            if s.dashed { r.lineDashPattern = [5, 4]; r.lineCap = .butt }
            return r
        }

        func draw(_ m: MKMapView, dark: Bool) {
            guard let v = view, let l = v.live else { return }
            if self.dark != dark { // the colours of what is drawn do not change by themselves
                self.dark = dark
                m.removeOverlays(Array(shapes.values)); shapes = [:]; m.removeOverlays(Array(ways.values)); ways = [:]; drawnCells = []
            }
            let on = v.layers
            var points: [Spot] = [], outlines: [Shape] = [], routes: [Way] = []
            func at(_ lat: Double, _ lng: Double) -> CLLocationCoordinate2D { CLLocationCoordinate2D(latitude: lat, longitude: lng) }
            func spot(_ id: String, _ kind: Kind, _ p: CLLocationCoordinate2D, _ color: UIColor? = nil, label: String? = nil, name: String? = nil, movable: Bool = false, need: String? = nil, icon: String? = nil) { points.append(Spot(id, kind, p, Look(color: color, label: label, name: name, movable: movable, need: need, icon: icon))) }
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
            for (i, g) in l.grounds.enumerated() where on["heat"] && on["heat.told"] { // nobody can confirm what they can’t see; until then it has no colour inside
                outline("ground \(i) \(g.status)", corners(g.polygon), rank: 1, fill: g.status == "verified" ? UIColor(resource: .ground).withAlphaComponent(0.32) : nil, line: UIColor(resource: .ground), width: 2, dashed: true)
            }
            if let a = on.area { outline("filter", corners(a), rank: 3, line: .label, width: 2.5, dashed: true) }
            for z in l.zones where z.polygon.count > 2 && on.shows(z.found) {
                let look = ZoneLook.of(z.kind), p = corners(z.polygon)
                outline("zone \(z.id) \(z.kind)", p, rank: 2, fill: look.color.withAlphaComponent(z.warns ? 0.18 : 0.1), line: look.color, width: 2, dashed: true)
                let kind = t(look.label)
                // On the lower edge, so that it doesn't hide a report in the middle.
                if v.center == nil { spot("zone \(z.id)", .area, at(p.map(\.latitude).min() ?? 0, p.map(\.longitude).reduce(0, +) / Double(p.count)), label: z.name == kind ? kind : "\(kind)\n\(z.name)") }
            }
            if v.showJobs || on.opened != nil {
                for (i, a) in l.areas.enumerated() {
                    guard on.shows(a.found), v.showJobs || on.opened == a.found.key, let p = a.polygon.map(corners), p.count > 2 else { continue }
                    let color = a.status == "done" ? UIColor(resource: .live) : a.status == "taken" ? UIColor(resource: .go) : UIColor(resource: .ink)
                    outline("area \(i) \(a.status) \(a.mine)", p, rank: 2, fill: color.withAlphaComponent(a.mine ? 0.16 : 0.07), line: color.withAlphaComponent(a.mine ? 1 : 0.6), width: a.mine ? 3 : 1.5)
                    let state = a.status == "done" ? t("Done") : a.mine ? t("You took it") : a.status == "taken" ? t("Taken") : t("Free to take")
                    if a.status != "done" || l.areas.count <= 15 { let name = [a.name ?? "", state].filter { !$0.isEmpty }.joined(separator: "\n"); spot("area \(i)", .area, at(p.map(\.latitude).reduce(0, +) / Double(p.count), p.map(\.longitude).reduce(0, +) / Double(p.count)), label: name) }
                }
            }
            // In short pieces, so that only the last one is drawn again when it grows.
            for line in v.path {
                for i in stride(from: 0, to: line.count - 1, by: 100) {
                    let part = line[i...min(i + 100, line.count - 1)].map { at($0.lat, $0.lng) }
                    let w = Way(coordinates: part, count: part.count)
                    (w.own, w.id) = (true, "path \(line[i].t) \(part.count)")
                    routes.append(w)
                }
            }
            let helpers = v.showJobs && l.staff
            // With many people the lines to everybody who was only asked would cover the whole map.
            let asked = l.needs.reduce(0) { $0 + ($1.status == "done" ? 0 : ($1.people ?? []).count { $0.status == "sent" }) } <= 12
            if v.center == nil {
                // Whoever only waits is known to about a kilometre, so several may seem to stand in one spot. They are laid out beside each other.
                var taken: [String: Int] = [:], places: [String: CLLocationCoordinate2D] = [:]
                func apart(_ lat: Double, _ lng: Double) -> CLLocationCoordinate2D {
                    let n = taken["\(lat) \(lng)", default: 0]
                    taken["\(lat) \(lng)"] = n + 1
                    return at(lat - 0.0015 * Double(n / 5), lng + 0.002 * Double(n % 5))
                }
                for o in l.offers where helpers || on.opened == o.found.key {
                    let p = apart(o.lat, o.lng)
                    places[o.id] = p
                    guard on.shows(o.found) else { continue }
                    spot("offer \(o.id)", .offer, p, o.job.map { UIColor($0.color) } ?? UIColor(resource: .teal), name: who(o.name), movable: o.job != nil && l.info.status == "active", icon: o.icon)
                }
                for n in l.needs where on.opened == n.found.key || v.showJobs && (n.status != "done" || on.only != nil) && (on.shows(n.found) || !l.staff && n.mine?.status == "accepted") { // every searcher may take one on
                    if let p = n.polygon { let c = UIColor(resource: n.status == "open" ? .asked : .go); outline("need \(n.id) \(n.status)", corners(p), rank: 3, fill: c.withAlphaComponent(0.12), line: c, width: 2) }
                    spot("goal \(n.id)", .goal, at(n.lat, n.lng), UIColor(resource: n.status == "open" ? .asked : .go), name: n.text, need: v.onNeed == nil ? nil : n.id, icon: SearchTogether.Kind.icon(n.kind))
                    guard l.staff, on["needs:ways"] else { continue }
                    for p in n.people ?? [] where p.status == "sent" || p.status == "accepted" {
                        let going = p.status == "accepted"
                        guard going || asked else { continue }
                        var from = p.offer.flatMap { places[$0] }
                        if from == nil, going, let q = l.place(p) { from = apart(q.lat, q.lng); spot("guest \(p.id)", .offer, from!, UIColor(resource: .blue), name: who(p.name), need: n.id, icon: "figure.run") }
                        guard let from else { continue }
                        let w = Way(coordinates: [from, at(n.lat, n.lng)], count: 2)
                        w.dashed = !going
                        w.id = "\(p.id) \(going) \(from.latitude) \(from.longitude) \(n.lat) \(n.lng)"
                        routes.append(w)
                    }
                }
            }
            if let h = v.held { points.append(Spot("held", .corner, h, Look(color: .systemRed, name: t("On map"), icon: "mappin"))) }
            for s in l.searchers where on.shows(s.found) && !(v.me != nil && l.mine.contains(s.id)) { spot("person \(s.id)", .person, at(s.lat, s.lng), s.live ? UIColor(resource: .live) : UIColor(resource: .gone), name: t("Searchers"), icon: s.live ? "figure.walk" : "wifi.slash") }
            for p in l.pins where on.shows(p.found) && (on.only != nil || on.opened == p.found.key || p.hidden != true && p.status != "rejected") { // what was looked for is all there, also what is settled
                if let lat = p.lat, let lng = p.lng { spot(p.id, .pin, at(lat, lng), p.type == "sos" && ["open", "verified"].contains(p.status) ? UIColor(resource: .red) : UIColor(resource: .violet), name: t(PinLook.names[p.type] ?? "Other"), icon: PinLook.icons[p.type] ?? "info") }
            }
            if v.center == nil { spot("seen", .seen, at(l.info.seen_lat, l.info.seen_lng), label: l.info.vague == true ? t("Somewhere around here") : t("Last seen here")) }
            if let me = v.me { spot("me", .me, at(me.lat, me.lng), UIColor(resource: .go), name: t("My position")) }
            // Many of a kind are drawn as one with their number until the map is close enough. A call for help never disappears in a crowd.
            for (kind, all) in Dictionary(grouping: points.filter { [.offer, .person, .pin, .goal].contains($0.kind) && $0.look.color != UIColor(resource: .red) }, by: \.kind) where v.grouped && all.count > 12 { for s in all { s.look.crowd = "\(kind)" } }
            place(points, m)

            // What has not changed stays, so that nothing flickers.
            let wanted = Dictionary(outlines.map { ($0.id, $0) }, uniquingKeysWith: { a, _ in a })
            m.removeOverlays(shapes.filter { wanted[$0.key] == nil }.map(\.value))
            shapes = shapes.filter { wanted[$0.key] != nil }
            for (id, s) in wanted where shapes[id] == nil { shapes[id] = s; add(s, s.rank, m) }

            let new = Dictionary(routes.map { ($0.id, $0) }, uniquingKeysWith: { a, _ in a })
            m.removeOverlays(ways.filter { new[$0.key] == nil }.map(\.value))
            ways = ways.filter { new[$0.key] != nil }
            for (id, w) in new where ways[id] == nil { ways[id] = w; m.addOverlay(w, level: .aboveRoads) }

            let picture = [l.cellsVersion, on.heat ? 1 : 0]
            if drawnCells != picture {
                drawnCells = picture
                if let heat { m.removeOverlay(heat) }
                heat = Heat(on.heat ? l.cells : [:])
                if let heat { add(heat, 0, m) }
            }
        }
        private var saved: SavedTiles?
        private let source = UILabel()
        /// Under everything else: the saved map, while no other can be loaded.
        func base(_ m: MKMapView, _ on: Bool, dark: Bool) {
            if on, saved?.dark == dark { source.frame.origin = CGPoint(x: m.layoutMargins.left + 10, y: m.bounds.height - m.layoutMargins.bottom - 40); return }
            if let saved { m.removeOverlay(saved); self.saved = nil; source.removeFromSuperview() }
            guard on else { return }
            let s = SavedTiles(dark: dark)
            saved = s; m.insertOverlay(s, at: 0, level: .aboveRoads)
            (source.text, source.font, source.textColor) = ("© OpenStreetMap", .systemFont(ofSize: 10), .secondaryLabel)
            source.sizeToFit(); m.addSubview(source)
        }
        private let ink = CAShapeLayer()
        private var grips: [String: Spot] = [:]
        /// The area being marked follows the finger, so it is drawn alone: nothing else on the map is touched.
        func sketch(_ m: MKMapView) {
            let all = view?.sketch?.outline?.handles ?? []
            let gone = grips.filter { g in !all.contains { $0.id == g.key } }
            if !gone.isEmpty { m.removeAnnotations(Array(gone.values)); for id in gone.keys { grips[id] = nil } }
            for h in all {
                let at = CLLocationCoordinate2D(latitude: h.lat, longitude: h.lng)
                if let old = grips[h.id] { if old.coordinate.latitude != h.lat || old.coordinate.longitude != h.lng { old.coordinate = at }; continue }
                let s = Spot("corner \(h.id)", .corner, at, Look(color: UIColor(resource: .go), name: h.id == "middle" ? t("Move") : h.id == "turn" ? t("Turn") : t("Size"),
                                                                 icon: h.id == "middle" ? "arrow.up.and.down.and.arrow.left.and.right" : h.id == "turn" ? "arrow.clockwise" : nil))
                grips[h.id] = s; m.addAnnotation(s)
            }
            trace(m)
        }
        private func trace(_ m: MKMapView) {
            let p = view?.sketch?.outline?.polygon ?? []
            guard p.count > 2 else { if ink.path != nil { ink.path = nil }; return }
            if ink.superlayer == nil { ink.lineWidth = 2; ink.lineJoin = .round; m.layer.addSublayer(ink) }
            let go = UIColor(resource: .go).resolvedColor(with: m.traitCollection), path = CGMutablePath()
            path.addLines(between: p.map { m.convert(CLLocationCoordinate2D(latitude: $0[0], longitude: $0[1]), toPointTo: m) }); path.closeSubpath()
            CATransaction.begin(); CATransaction.setDisableActions(true)
            (ink.path, ink.strokeColor, ink.fillColor) = (path, go.cgColor, go.withAlphaComponent(0.2).cgColor)
            CATransaction.commit()
        }
        private func add(_ o: any MKOverlay, _ rank: Int, _ m: MKMapView) {
            let there = m.overlays(in: .aboveRoads)
            m.insertOverlay(o, at: there.firstIndex { ($0 as? Shape)?.rank ?? 0 > rank } ?? there.count, level: .aboveRoads)
        }
        private func place(_ points: [Spot], _ m: MKMapView) {
            let wanted = Dictionary(points.map { ($0.id, $0) }, uniquingKeysWith: { a, _ in a }), newPhoto = drawnPhoto !== view?.photo
            drawnPhoto = view?.photo
            if drawnGrouped != (view?.grouped == true) { drawnGrouped.toggle(); m.removeAnnotations(Array(spots.values)); spots = [:] } // everybody comes out of their group
            m.removeAnnotations(spots.filter { wanted[$0.key] == nil }.map(\.value))
            spots = spots.filter { wanted[$0.key] != nil }
            var fresh: [Spot] = []
            for (id, s) in wanted {
                guard let old = spots[id] else { spots[id] = s; fresh.append(s); continue }
                if id == held { continue }
                if old.coordinate.latitude != s.coordinate.latitude || old.coordinate.longitude != s.coordinate.longitude { UIView.animate(withDuration: s.kind == .corner ? 0 : 0.3) { old.coordinate = s.coordinate } }
                if old.look != s.look || (newPhoto && s.kind == .seen) { old.look = s.look; (m.view(for: old) as? SpotView)?.show(old, view?.photo) }
            }
            m.addAnnotations(fresh)
        }
    }
}

/// A dot, a photo or a short text on the map.
private final class CrowdView: MKAnnotationView {
    private let count = UILabel(), sign = UIImageView()
    override init(annotation: (any MKAnnotation)?, reuseIdentifier: String?) {
        super.init(annotation: annotation, reuseIdentifier: reuseIdentifier)
        addSubview(count); addSubview(sign)
        sign.tintColor = .white; sign.contentMode = .center
        count.textAlignment = .center; count.textColor = .white; count.font = .systemFont(ofSize: 13, weight: .bold); count.adjustsFontSizeToFitWidth = true
        count.layer.borderColor = UIColor.white.cgColor; count.layer.borderWidth = 2.5; count.clipsToBounds = true
        displayPriority = .required; collisionMode = .circle
    }
    required init?(coder: NSCoder) { fatalError("not used") }
    func show(_ c: MKClusterAnnotation) {
        let n = c.memberAnnotations.count, size: CGFloat = n < 100 ? 40 : 48, one = c.memberAnnotations.first as? MapView.Spot
        bounds = CGRect(x: 0, y: 0, width: max(size, 44), height: max(size, 44))
        count.frame = CGRect(x: (bounds.width - size) / 2, y: (bounds.height - size) / 2, width: size, height: size)
        count.layer.cornerRadius = size / 2
        count.backgroundColor = switch one?.kind { case .offer: UIColor(resource: .green); case .goal: UIColor(resource: .asked); case .pin: UIColor(resource: .violet); default: UIColor(resource: .live) } // whoever is in it
        count.text = "\n\(n)" // the number stands under the sign
        count.numberOfLines = 2
        let icon = switch one?.kind { case .offer: "person.fill"; case .goal: "mappin.and.ellipse"; case .pin: "flag.fill"; default: "figure.walk" }
        sign.image = UIImage(systemName: icon, withConfiguration: UIImage.SymbolConfiguration(pointSize: 11, weight: .bold))
        sign.frame = CGRect(x: count.frame.minX, y: count.frame.minY + 3, width: size, height: size / 2 - 3)
        accessibilityLabel = [one?.kind == .offer ? t("Who offered help") : one?.kind == .goal ? t("What is needed") : one?.kind == .pin ? t("Reports") : one?.look.name, "\(n)"].compactMap { $0 }.joined(separator: ", ")
    }
}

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
        clusteringIdentifier = s.look.crowd; collisionMode = s.look.crowd == nil ? .none : .circle
        let size: CGFloat = switch s.kind { case .me: 22; case .pin: 26; case .goal: 30; case .offer: s.look.movable ? 28 : 24; case .person: 24; case .corner: s.look.icon == nil ? 22 : 32; case .seen: 52; case .ring, .area: 0 }
        bounds = CGRect(x: 0, y: 0, width: max(size, 44), height: max(size, 44)) // big enough for a finger
        dot.transform = .identity; face.transform = .identity // a frame means nothing on a scaled view
        let middle = CGRect(x: (bounds.width - size) / 2, y: (bounds.height - size) / 2, width: size, height: size)
        dot.isHidden = s.kind == .seen || size == 0
        dot.frame = middle
        dot.layer.cornerRadius = size / 2
        dot.backgroundColor = s.kind == .goal ? .white : s.look.color
        dot.layer.borderColor = s.kind == .goal ? s.look.color?.cgColor : UIColor.white.cgColor
        dot.layer.borderWidth = s.kind == .goal ? 3 : 2
        hold.isEnabled = s.look.movable
        tap.isEnabled = s.kind == .offer || s.look.need != nil
        dot.layer.shadowOpacity = 0.25; dot.layer.shadowRadius = 2; dot.layer.shadowOffset = CGSize(width: 0, height: 1)
        face.isHidden = s.kind != .seen && s.look.icon == nil
        face.frame = middle
        face.layer.cornerRadius = size / 2
        face.image = s.look.icon.map { UIImage(systemName: $0, withConfiguration: UIImage.SymbolConfiguration(pointSize: s.kind == .corner ? 15 : s.kind == .goal ? 13 : 11.5, weight: .bold)) } ?? photo
        face.contentMode = s.look.icon == nil ? .scaleAspectFill : .center
        face.backgroundColor = s.look.icon == nil ? .systemRed : .clear
        face.tintColor = s.kind == .goal ? s.look.color : s.kind == .corner ? UIColor(resource: .solid) : .white
        face.layer.borderWidth = s.look.icon == nil ? 3 : 0
        shape()
        label.isHidden = s.look.label == nil
        label.text = s.look.label
        label.bounds.size = label.sizeThatFits(CGSize(width: 400, height: 200)) // a used label would keep its old width
        label.center = CGPoint(x: bounds.midX, y: size == 0 ? bounds.midY : middle.maxY + 4 + label.bounds.height / 2)
        zPriority = MKAnnotationViewZPriority(Float(100 + s.kind.rawValue * 100))
        isAccessibilityElement = true
        accessibilityLabel = s.look.label ?? s.look.name
        accessibilityTraits = s.opens ? .button : .staticText
    }
    var onHold: ((UILongPressGestureRecognizer, SpotView) -> Void)?
    private lazy var hold = { let g = UILongPressGestureRecognizer(target: self, action: #selector(held)); g.minimumPressDuration = 0.3; addGestureRecognizer(g); return g }()
    /// The map selects as soon as it is touched, before it is known whether somebody is to be opened or carried.
    var onTap: ((MapView.Spot) -> Void)?
    private lazy var tap = { let g = UITapGestureRecognizer(target: self, action: #selector(tapped)); addGestureRecognizer(g); return g }()
    @objc private func tapped() { if let s = annotation as? MapView.Spot { onTap?(s) } }
    override func accessibilityActivate() -> Bool { guard tap.isEnabled else { return super.accessibilityActivate() }; tapped(); return true }
    @objc private func held(_ g: UILongPressGestureRecognizer) { onHold?(g, self) }
    /// Tiny from far away; a call for help and what there is only one of stay as they are.
    private var tiny = false
    func stand(_ far: Bool, _ grouped: Bool) {
        guard let s = annotation as? MapView.Spot else { return }
        isHidden = s.kind == .area && far
        let small = far && !grouped && [.offer, .person, .pin, .goal].contains(s.kind) && s.look.color != UIColor(resource: .red)
        if small != tiny { tiny = small; UIView.animate(withDuration: 0.2) { self.shape() } }
    }
    private func shape() {
        let k: CGFloat = lifted ? 1.5 : tiny ? 0.28 : 1
        for v in [dot, face] { v.transform = k == 1 ? .identity : CGAffineTransform(scaleX: k, y: k) }
        face.alpha = tiny && !lifted ? 0 : 1
    }
    var lifted = false { didSet {
        if lifted { UIImpactFeedbackGenerator(style: .medium).impactOccurred() }
        UIView.animate(withDuration: 0.15) { self.shape() }
    } }
}
private final class Tag: UILabel {
    override init(frame: CGRect) {
        super.init(frame: frame)
        font = .systemFont(ofSize: 13, weight: .semibold)
        textColor = UIColor(resource: .ink)
        textAlignment = .center; numberOfLines = 2
        backgroundColor = UIColor(resource: .solid).withAlphaComponent(0.88)
        layer.cornerRadius = 9
        clipsToBounds = true
    }
    required init?(coder: NSCoder) { fatalError("not used") }
    override func sizeThatFits(_ size: CGSize) -> CGSize { let s = super.sizeThatFits(size); return CGSize(width: s.width + 14, height: s.height + 4) }
}

/// Where people have walked, drawn piece by piece as the map asks for it. Zoomed out, squares are merged, only as far as a strip stays visible.
private final class Heat: NSObject, MKOverlay {
    let boundingMapRect: MKMapRect
    /// How large a square is on the map, which is 2^28 wide.
    static let side = MKMapSize.world.width / Geo.grid
    let colors: [[UInt8]]
    private var levels: [[Cell: Int]]
    private let lock = NSLock()
    var coordinate: CLLocationCoordinate2D { MKMapPoint(x: boundingMapRect.midX, y: boundingMapRect.midY).coordinate }

    init?(_ cells: [Cell: Int]) {
        guard let first = cells.keys.first else { return nil }
        var x0 = first.x, x1 = first.x, y0 = first.y, y1 = first.y
        for c in cells.keys { x0 = min(x0, c.x); x1 = max(x1, c.x); y0 = min(y0, c.y); y1 = max(y1, c.y) }
        let edge = 256.0 // room for merged squares
        boundingMapRect = MKMapRect(x: (Double(x0) - edge) * Self.side, y: (Double(y0) - edge) * Self.side, width: (Double(x1 - x0) + 2 * edge) * Self.side, height: (Double(y1 - y0) + 2 * edge) * Self.side)
        levels = [cells]
        colors = [UIColor(resource: .heat1), UIColor(resource: .heat2), UIColor(resource: .heat3), UIColor(resource: .heat4)].map { color in
            var (r, g, b, a) = (CGFloat(), CGFloat(), CGFloat(), CGFloat())
            color.getRed(&r, green: &g, blue: &b, alpha: &a)
            return [r * a, g * a, b * a, a].map { UInt8(($0 * 255).rounded()) }
        }
    }
    /// The squares with 2^k of them merged in each direction.
    func level(_ k: Int) -> [Cell: Int] {
        lock.withLock {
            while levels.count <= k {
                var next: [Cell: Int] = [:]
                for (c, n) in levels[levels.count - 1] { next[Cell(c.x >> 1, c.y >> 1), default: 0] = max(next[Cell(c.x >> 1, c.y >> 1)] ?? 0, n) }
                levels.append(next)
            }
            return levels[k]
        }
    }
}
private final class HeatRenderer: MKOverlayRenderer {
    private let heat: Heat
    private static let soft = CIContext()
    init(_ h: Heat) { heat = h; super.init(overlay: h) }
    override func draw(_ part: MKMapRect, zoomScale: MKZoomScale, in c: CGContext) {
        var k = 0
        while Heat.side * Double(1 << k) * zoomScale < 1.5, k < 8 { k += 1 }
        let side = Heat.side * Double(1 << k), cells = heat.level(k)
        // two squares more on every side, so that neighbouring pieces fit together
        let gx = Int((part.minX / side).rounded(.down)) - 2, gy = Int((part.minY / side).rounded(.down)) - 2
        let w = Int((part.maxX / side).rounded(.down)) - gx + 3, h = Int((part.maxY / side).rounded(.down)) - gy + 3
        var px = [UInt8](repeating: 0, count: w * h * 4), empty = true
        for y in 0..<h { for x in 0..<w { if let n = cells[Cell(gx + x, gy + y)] {
            empty = false
            let color = heat.colors[min(max(n, 1), 4) - 1], i = (y * w + x) * 4
            for j in 0..<4 { px[i + j] = color[j] }
        } } }
        let rgb = CGColorSpaceCreateDeviceRGB(), kind = CGImageAlphaInfo.premultipliedLast.rawValue
        guard !empty, let data = CGDataProvider(data: Data(px) as CFData),
              let small = CGImage(width: w, height: h, bitsPerComponent: 8, bitsPerPixel: 32, bytesPerRow: w * 4, space: rgb, bitmapInfo: .init(rawValue: kind), provider: data, decode: nil, shouldInterpolate: true, intent: .defaultIntent) else { return }
        // enlarged here and smoothly; the map would do it roughly
        let up = max(1, min(16, Int((side * zoomScale * contentScaleFactor).rounded(.up)), 2048 / max(w, h))), all = CGRect(x: 0, y: 0, width: w * up, height: h * up)
        guard let big = CGContext(data: nil, width: w * up, height: h * up, bitsPerComponent: 8, bytesPerRow: 0, space: rgb, bitmapInfo: kind) else { return }
        big.interpolationQuality = .high
        big.draw(small, in: all)
        guard let steps = big.makeImage() else { return }
        let picture = up < 3 ? steps : Self.soft.createCGImage(CIImage(cgImage: steps).applyingGaussianBlur(sigma: Double(up) * 0.3), from: all) ?? steps
        let r = rect(for: MKMapRect(x: Double(gx) * side, y: Double(gy) * side, width: Double(w) * side, height: Double(h) * side))
        c.clip(to: rect(for: part))
        c.interpolationQuality = .high
        c.translateBy(x: 0, y: r.minY + r.maxY) // pictures are drawn from the bottom up
        c.scaleBy(x: 1, y: -1)
        c.draw(picture, in: r)
    }
}
