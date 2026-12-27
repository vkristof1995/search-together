import Foundation

/// One GPS point. `t` is in milliseconds since 1970, `acc` in meters.
public struct Fix: Codable, Equatable, Sendable {
    public var lat, lng, acc, t: Double
    public init(lat: Double, lng: Double, acc: Double, t: Double) { self.lat = lat; self.lng = lng; self.acc = acc; self.t = t }
}

public struct Cell: Hashable, Sendable {
    public let x, y: Int
    public init(_ x: Int, _ y: Int) { self.x = x; self.y = y }
}

public enum Mode: String, Codable, CaseIterable, Sendable {
    case foot, dog, bike, car
    /// How far a searcher sees to each side, in meters.
    var radius: Double { switch self { case .foot: 15; case .dog: 20; case .bike, .car: 10 } }
    /// Faster than this is travelling, not searching (m/s).
    var maxSpeed: Double { switch self { case .foot: 4; case .dog: 5; case .bike: 9; case .car: 14 } }
}

/// The same rules as `public/geo.js`; `test/vectors/geo.json` checks that they agree.
public enum Geo {
    public static let grid = 2_097_152.0
    static let maxAcc = 40.0, maxGapS = 120.0, maxGapM = 250.0
    static let earth = 6_371_008.8, rad = Double.pi / 180

    public static func cell(_ lat: Double, _ lng: Double) -> Cell {
        let s = sin(lat * rad)
        return Cell(Int(((lng / 360 + 0.5) * grid).rounded(.down)), Int(((0.5 - log((1 + s) / (1 - s)) / (4 * .pi)) * grid).rounded(.down)))
    }

    /// Fractional cells are allowed: (x - 0.5, y - 0.5) is the top left corner of a square.
    public static func center(_ x: Double, _ y: Double) -> (lat: Double, lng: Double) {
        (atan(sinh(.pi * (1 - 2 * (y + 0.5) / grid))) / rad, ((x + 0.5) / grid - 0.5) * 360)
    }

    public static func distance(_ aLat: Double, _ aLng: Double, _ bLat: Double, _ bLng: Double) -> Double {
        let h = pow(sin((bLat - aLat) * rad / 2), 2) + cos(aLat * rad) * cos(bLat * rad) * pow(sin((bLng - aLng) * rad / 2), 2)
        return 2 * earth * asin(min(1, h.squareRoot()))
    }
    public static func distance(_ a: Fix, _ b: Fix) -> Double { distance(a.lat, a.lng, b.lat, b.lng) }

    static func cellsAlong(_ a: Fix, _ b: Fix, radius: Double) -> [Cell] {
        let meters = 2 * .pi * earth * cos((a.lat + b.lat) / 2 * rad) / grid
        let p = cell(a.lat, a.lng), q = cell(b.lat, b.lng), r = radius / meters, pad = Int(r.rounded(.up))
        let dx = Double(q.x - p.x), dy = Double(q.y - p.y), len2 = dx * dx + dy * dy
        var out: [Cell] = []
        for y in (min(p.y, q.y) - pad)...(max(p.y, q.y) + pad) {
            for x in (min(p.x, q.x) - pad)...(max(p.x, q.x) + pad) {
                let ox = Double(x - p.x), oy = Double(y - p.y)
                let t = len2 > 0 ? max(0, min(1, (ox * dx + oy * dy) / len2)) : 0
                if hypot(ox - t * dx, oy - t * dy) <= max(r, 0.71) { out.append(Cell(x, y)) }
            }
        }
        return out
    }

    public static func inside(_ lat: Double, _ lng: Double, _ poly: [[Double]]) -> Bool {
        var inside = false, j = poly.count - 1
        for i in poly.indices {
            let (yi, xi, yj, xj) = (poly[i][0], poly[i][1], poly[j][0], poly[j][1])
            if (yi > lat) != (yj > lat), lng < (xj - xi) * (lat - yi) / (yj - yi) + xi { inside.toggle() }
            j = i
        }
        return inside
    }
    /// Share of the polygon that has been covered, 0 to 1.
    public static func coverage(_ poly: [[Double]], _ covered: (Cell) -> Bool) -> Double {
        guard poly.count > 2, poly.allSatisfy({ $0.count == 2 }) else { return 0 }
        let lats = poly.map { $0[0] }, lngs = poly.map { $0[1] }
        let a = cell(lats.max()!, lngs.min()!), b = cell(lats.min()!, lngs.max()!)
        var all = 0, done = 0
        for y in a.y...b.y {
            for x in a.x...b.x {
                let c = center(Double(x), Double(y))
                guard inside(c.lat, c.lng, poly) else { continue }
                all += 1
                if covered(Cell(x, y)) { done += 1 }
            }
        }
        return all == 0 ? 0 : Double(done) / Double(all)
    }

    /// Which squares count as searched, given two consecutive GPS points.
    public static func searchedCells(_ prev: Fix?, _ next: Fix, _ mode: Mode) -> [Cell] {
        guard let prev, prev.acc <= maxAcc, next.acc <= maxAcc else { return [] }
        let dt = (next.t - prev.t) / 1000, d = distance(prev, next)
        guard dt > 0, dt <= maxGapS, d <= maxGapM, d / dt <= mode.maxSpeed else { return [] }
        return cellsAlong(prev, next, radius: mode.radius)
    }
}
