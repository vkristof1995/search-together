import Foundation

/// One piece of the open map (Mapbox vector tile, OpenMapTiles schema), as it comes from the server. Only what is drawn is kept.
/// Broken data gives an empty or a shorter piece, never a crash.
public struct MapTile: Sendable {
    public struct Feature: Sendable {
        public let layer: String, tags: [String: String]
        /// 1: points, 2: lines, 3: areas. From 0 to 1 inside the piece, a little more at its edges.
        public let kind: Int, parts: [[SIMD2<Double>]]
        public var name: String? { tags["name"] ?? tags["name:latin"] }
    }
    public let features: [Feature]
    private static let layers: Set = ["landuse", "park", "landcover", "water", "waterway", "building", "transportation", "transportation_name", "mountain_peak", "water_name", "place"]
    private static let keys: Set = ["class", "name", "name:latin", "ele"]

    public init(_ data: Data) {
        var all: [Feature] = [], r = Reader([UInt8](data))
        while let (field, type) = r.key() {
            if field == 3, type == 2, let l = r.bytes() { Self.layer(l, &all) } else if !r.skip(type) { break }
        }
        features = all
    }
    private static func layer(_ data: ArraySlice<UInt8>, _ all: inout [Feature]) {
        var r = Reader(data), name = "", extent = 4096.0, keys: [String] = [], values: [String] = [], raw: [ArraySlice<UInt8>] = []
        while let (field, type) = r.key() {
            switch (field, type) {
            case (1, 2): name = r.text() ?? ""; if !layers.contains(name) { return }
            case (2, 2): if let b = r.bytes() { raw.append(b) }
            case (3, 2): keys.append(r.text() ?? "")
            case (4, 2): values.append(r.bytes().map(value) ?? "")
            case (5, 0): extent = max(1, Double(r.number() ?? 4096))
            default: if !r.skip(type) { return }
            }
        }
        guard layers.contains(name) else { return }
        for f in raw {
            var r = Reader(f), kind = 0, tags: [String: String] = [:], parts: [[SIMD2<Double>]] = []
            while let (field, type) = r.key() {
                switch (field, type) {
                case (2, 2):
                    var t = Reader(r.bytes() ?? [])
                    while let k = t.number(), let v = t.number() { if k < keys.count, v < values.count, Self.keys.contains(keys[Int(k)]) { tags[keys[Int(k)]] = values[Int(v)] } }
                case (3, 0): kind = Int(truncatingIfNeeded: r.number() ?? 0)
                case (4, 2): parts = shape(r.bytes() ?? [], extent)
                default: if !r.skip(type) { return }
                }
            }
            if !parts.isEmpty { all.append(Feature(layer: name, tags: tags, kind: kind, parts: parts)) }
        }
    }
    private static func value(_ data: ArraySlice<UInt8>) -> String {
        var r = Reader(data)
        guard let (field, type) = r.key() else { return "" }
        switch (field, type) {
        case (1, 2): return r.text() ?? ""
        case (4, 0), (5, 0), (7, 0): return "\(r.number() ?? 0)"
        case (6, 0): return "\(r.signed() ?? 0)"
        default: return ""
        }
    }
    private static func shape(_ data: ArraySlice<UInt8>, _ extent: Double) -> [[SIMD2<Double>]] {
        var r = Reader(data), x: Int64 = 0, y: Int64 = 0, all: [[SIMD2<Double>]] = [], part: [SIMD2<Double>] = []
        read: while let c = r.number() {
            if c & 7 == 7 { if let f = part.first { part.append(f) }; continue }
            guard c & 7 == 1 || c & 7 == 2 else { break }
            for _ in 0..<(c >> 3) {
                guard let dx = r.signed(), let dy = r.signed() else { break read }
                x &+= dx; y &+= dy
                if c & 7 == 1, !part.isEmpty { all.append(part); part = [] }
                part.append(SIMD2(Double(x) / extent, Double(y) / extent))
            }
        }
        if !part.isEmpty { all.append(part) }
        return all
    }

    private struct Reader {
        private let data: ArraySlice<UInt8>
        private var at: Int
        init(_ d: ArraySlice<UInt8>) { (data, at) = (d, d.startIndex) }
        init(_ d: [UInt8]) { self.init(d[...]) }
        mutating func number() -> UInt64? {
            var n: UInt64 = 0, shift: UInt64 = 0
            while at < data.endIndex, shift < 64 {
                let b = data[at]; at += 1
                n |= UInt64(b & 127) << shift
                if b < 128 { return n }
                shift += 7
            }
            return nil
        }
        mutating func signed() -> Int64? { number().map { Int64(bitPattern: $0 >> 1) ^ -Int64(bitPattern: $0 & 1) } }
        mutating func key() -> (Int, Int)? { number().map { (Int(truncatingIfNeeded: $0 >> 3), Int($0 & 7)) } }
        mutating func bytes() -> ArraySlice<UInt8>? {
            guard let n = number(), n <= UInt64(data.endIndex - at) else { at = data.endIndex; return nil }
            defer { at += Int(n) }
            return data[at..<at + Int(n)]
        }
        mutating func text() -> String? { bytes().map { String(decoding: $0, as: UTF8.self) } }
        mutating func skip(_ type: Int) -> Bool {
            switch type {
            case 0: return number() != nil
            case 2: return bytes() != nil
            case 1, 5: let n = type == 1 ? 8 : 4; guard data.endIndex - at >= n else { return false }; at += n; return true
            default: return false
            }
        }
    }
}
extension Geo {
    /// The pieces of the open map `km` around a place, on every level from the whole district to single paths.
    public static func pieces(_ lat: Double, _ lng: Double, km: Double = 5, zooms: ClosedRange<Int> = 9...14) -> [(z: Int, x: Int, y: Int)] {
        let x = (lng + 180) / 360, r = lat * .pi / 180, y = (1 - log(tan(r) + 1 / cos(r)) / .pi) / 2, span = km * 1000 / (40_075_016 * cos(r))
        guard x.isFinite, y.isFinite, span.isFinite, span < 0.1 else { return [] }
        return zooms.flatMap { z in
            let n = Double(1 << z), last = (1 << z) - 1
            func of(_ v: Double) -> ClosedRange<Int> { let a = min(max(Int((v - span) * n), 0), last); return a...max(a, min(Int((v + span) * n), last)) }
            return of(x).flatMap { x in of(y).map { (z, x, $0) } }
        }
    }
}
