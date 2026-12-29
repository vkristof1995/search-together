import MapKit
import SearchCore

/// The open map around the searches, kept on the phone. Apple's map can't be saved by an app, so this one stands in for it where there is no signal.
/// The web and Android use the same map all the time: public/js/style.js has the colours.
enum SavedMap {
    static let folder = URL.applicationSupportDirectory.appending(path: "map")
    static func file(_ z: Int, _ x: Int, _ y: Int) -> URL { folder.appending(path: "\(z)-\(x)-\(y).pbf") }
    private static let list = URL(string: "https://tiles.openfreemap.org/planet")!
    private struct Source: Decodable { let tiles: [String] }
    @MainActor private static var job: Task<Void, Never>?
    private static let day = 86_400.0

    /// The map 5 km around, about 60 pieces, and only what is not here yet. Not where somebody saves data.
    @MainActor static func save(_ lat: Double, _ lng: Double) {
        job?.cancel()
        job = Task.detached(priority: .utility) {
            let files = FileManager.default
            func age(_ f: URL) -> Double { (try? f.resourceValues(forKeys: [.contentModificationDateKey]).contentModificationDate).map { -$0.timeIntervalSinceNow } ?? .infinity }
            let wanted = Geo.pieces(lat, lng).filter { age(file($0.z, $0.x, $0.y)) > 60 * day }
            guard !wanted.isEmpty, let d = await get(list), let url = try? JSONDecoder().decode(Source.self, from: d).tiles.first else { return }
            var dir = folder, out = URLResourceValues()
            out.isExcludedFromBackup = true
            try? files.createDirectory(at: dir, withIntermediateDirectories: true); try? dir.setResourceValues(out)
            for old in (try? files.contentsOfDirectory(at: folder, includingPropertiesForKeys: [.contentModificationDateKey])) ?? [] where age(old) > 120 * day { try? files.removeItem(at: old) }
            for p in wanted {
                if Task.isCancelled { return }
                guard let u = URL(string: url.replacing("{z}", with: "\(p.z)").replacing("{x}", with: "\(p.x)").replacing("{y}", with: "\(p.y)")), let d = await get(u) else { continue }
                try? d.write(to: file(p.z, p.x, p.y), options: .atomic)
            }
        }
    }
    /// Whether maps can be loaded at all. The server of the search may be down while the network is fine.
    static func reachable() async -> Bool { await get(list, 6) != nil }
    private static func get(_ url: URL, _ seconds: Double = 30) async -> Data? {
        var r = URLRequest(url: url, cachePolicy: .reloadIgnoringLocalCacheData, timeoutInterval: seconds)
        r.allowsConstrainedNetworkAccess = false
        guard let (d, a) = try? await URLSession.shared.data(for: r), (a as? HTTPURLResponse)?.statusCode == 200 else { return nil }
        return d
    }
}

/// Draws the saved pieces. Where nothing is saved, whatever Apple's map still has stays visible.
final class SavedTiles: MKTileOverlay, @unchecked Sendable {
    let dark: Bool
    private let read = NSCache<NSString, Box>()
    private final class Box { let tile: MapTile; init(_ t: MapTile) { tile = t } }
    init(dark: Bool) {
        self.dark = dark
        super.init(urlTemplate: nil)
        (minimumZ, maximumZ, canReplaceMapContent) = (9, 20, false)
        read.countLimit = 24
    }
    override func loadTile(at p: MKTileOverlayPath, result: @escaping (Data?, (any Error)?) -> Void) {
        // The finest saved level is 14; closer than that, a part of it is enlarged.
        let up = max(0, p.z - 14), (z, x, y) = (p.z - up, p.x >> up, p.y >> up), key = "\(z)-\(x)-\(y)" as NSString
        guard let tile = read.object(forKey: key)?.tile ?? (try? Data(contentsOf: SavedMap.file(z, x, y))).map(MapTile.init) else { result(nil, URLError(.fileDoesNotExist)); return }
        read.setObject(Box(tile), forKey: key)
        let n = Double(1 << up)
        result(Self.draw(tile, size: 256, scale: p.contentScaleFactor, zoom: Double(p.z), n: n, dx: Double(p.x) - Double(x) * n, dy: Double(p.y) - Double(y) * n, dark: dark), nil)
    }

    private static func draw(_ tile: MapTile, size: Double, scale: CGFloat, zoom: Double, n: Double, dx: Double, dy: Double, dark: Bool) -> Data {
        func c(_ light: Int, _ night: Int) -> UIColor { let v = dark ? night : light; return UIColor(red: Double(v >> 16) / 255, green: Double(v >> 8 & 255) / 255, blue: Double(v & 255) / 255, alpha: 1) }
        let f = UIGraphicsImageRendererFormat(); f.scale = scale; f.opaque = true
        return UIGraphicsImageRenderer(size: CGSize(width: size, height: size), format: f).pngData { ctx in
            let g = ctx.cgContext
            func at(_ p: SIMD2<Double>) -> CGPoint { CGPoint(x: (p.x * n - dx) * size, y: (p.y * n - dy) * size) }
            func path(_ x: MapTile.Feature) -> CGPath { let p = CGMutablePath(); for part in x.parts where part.count > 1 { p.addLines(between: part.map(at)); if x.kind == 3 { p.closeSubpath() } }; return p }
            func fill(_ layer: String, _ kinds: Set<String>?, _ color: UIColor) {
                g.setFillColor(color.cgColor)
                for x in tile.features where x.layer == layer && x.kind == 3 && kinds?.contains(x.tags["class"] ?? "") != false { g.addPath(path(x)); g.fillPath(using: .evenOdd) }
            }
            func line(_ layer: String, _ kinds: Set<String>?, _ color: UIColor, _ width: Double, dash: [CGFloat] = []) {
                g.setStrokeColor(color.cgColor); g.setLineWidth(width); g.setLineJoin(.round); g.setLineCap(dash.isEmpty ? .round : .butt); g.setLineDash(phase: 0, lengths: dash)
                for x in tile.features where x.layer == layer && x.kind == 2 && kinds?.contains(x.tags["class"] ?? "") != false { g.addPath(path(x)); g.strokePath() }
            }
            /// How wide something is on this level, if it is `w` wide on level 15.
            func wide(_ w: Double) -> Double { max(0.5, w * pow(1.45, zoom - 15)) }
            c(0xf7f5f0, 0x1c1e22).setFill(); g.fill(CGRect(x: 0, y: 0, width: size, height: size))
            fill("landuse", ["residential", "suburb", "neighbourhood", "commercial", "industrial", "retail"], c(0xefece6, 0x24262b))
            fill("landcover", ["grass", "farmland", "wetland"], c(0xe7f1da, 0x22302a))
            fill("landcover", ["wood"], c(0xcfe6c3, 0x1f3127))
            fill("landcover", ["sand", "rock"], c(0xf3ead2, 0x33302a))
            fill("landuse", ["cemetery", "pitch", "playground", "track", "stadium"], c(0xd3ebc6, 0x203329))
            let water = c(0x9fd3f2, 0x15303f)
            fill("water", nil, water); line("waterway", nil, water, wide(2.5))
            if zoom >= 15 { fill("building", nil, c(0xe4dfd7, 0x2c2f35)) }
            let paths: Set = ["path", "track"], minor: Set = ["minor", "service", "raceway", "busway"], mid: Set = ["secondary", "tertiary"], main: Set = ["primary", "trunk", "motorway"]
            if zoom >= 13 { line("transportation", paths, c(0xa98d68, 0x8d7a5f), max(1, wide(1.3)), dash: [4, 3]) }
            if zoom >= 13 { line("transportation", minor, c(0xdcd7cd, 0x17191c), wide(4.5)); line("transportation", minor, c(0xffffff, 0x3a3e45), wide(3.2)) }
            line("transportation", mid, c(0xdcd7cd, 0x17191c), wide(6.5)); line("transportation", mid, c(0xffffff, 0x3a3e45), wide(5))
            line("transportation", main, c(0xecc667, 0x17191c), wide(8)); line("transportation", main, c(0xffe9a8, 0x5c5336), wide(6))
            line("transportation", ["rail", "transit"], c(0xc5c1ba, 0x43474e), wide(1.5))
            // Names, the important ones first, and none over another. They are pushed inside, so that no piece cuts one in half.
            var taken: [CGRect] = []
            func name(_ text: String, _ p: CGPoint, _ pt: Double, _ color: UIColor, bold: Bool = false) {
                guard p.x >= 0, p.y >= 0, p.x < size, p.y < size else { return }
                let how = NSMutableParagraphStyle(); how.alignment = .center
                let s = NSAttributedString(string: text, attributes: [.font: UIFont.systemFont(ofSize: pt, weight: bold ? .semibold : .regular), .foregroundColor: color, .paragraphStyle: how])
                let b = s.boundingRect(with: CGSize(width: 130, height: 200), options: .usesLineFragmentOrigin, context: nil).integral
                let r = CGRect(x: min(max(p.x - b.width / 2, 3), size - b.width - 3), y: min(max(p.y - b.height / 2, 3), size - b.height - 3), width: b.width, height: b.height)
                guard !taken.contains(where: { $0.insetBy(dx: -6, dy: -4).intersects(r) }) else { return }
                taken.append(r)
                g.setShadow(offset: .zero, blur: 3, color: c(0xffffff, 0x141619).cgColor)
                for _ in 0..<3 { s.draw(with: r, options: .usesLineFragmentOrigin, context: nil) }
                g.setShadow(offset: .zero, blur: 0, color: nil)
            }
            let ink = c(0x4a4d52, 0xd6d8dc), soft = c(0x6b6f76, 0x979ba3)
            for (kinds, least, pt) in [(["city", "town"] as Set, 0.0, 17.0), (["village"], 10, 15), (["hamlet", "suburb", "neighbourhood", "quarter", "isolated_dwelling", "locality"], 13, 12)] where zoom >= least {
                for x in tile.features where x.layer == "place" && kinds.contains(x.tags["class"] ?? "") { if let t = x.name, let p = x.parts.first?.first { name(t, at(p), pt, pt > 12 ? ink : soft, bold: pt > 12) } }
            }
            if zoom >= 13 { for x in tile.features where x.layer == "mountain_peak" { if let p = x.parts.first?.first { name("▲" + (x.name.map { "\n" + $0 } ?? "") + (x.tags["ele"].map { "\n\($0) m" } ?? ""), at(p), 12, c(0x4c7d45, 0x86b77c)) } } }
            if zoom >= 14 { for x in tile.features where x.layer == "water_name" || x.layer == "waterway" { if let t = x.name, let l = x.parts.first { name(t, at(l[l.count / 2]), 12, c(0x3f86ad, 0x6fb0d2)) } } }
            if zoom >= 15 { for x in tile.features where x.layer == "transportation_name" { if let t = x.name, let l = x.parts.first { name(t, at(l[l.count / 2]), 11, soft) } } }
        }
    }
}
