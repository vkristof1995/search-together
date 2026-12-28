import Foundation

/// An area while it is being marked: a rectangle that can be turned, a circle, or corners set one by one.
/// The server only knows outlines, so in the end each of them is one.
public struct Outline: Equatable, Sendable {
    public enum Kind: String, CaseIterable, Sendable { case box, circle, free }
    /// Something to pull. `middle` moves everything, `turn` turns a rectangle, `edge` is the radius, a number is a corner.
    public struct Handle: Equatable, Sendable { public let id: String; public let lat, lng: Double }
    public static let largest = 10.0, widest = 100.0 // km², as on the server: ground to search, and anything else

    public private(set) var kind: Kind
    private var lat, lng: Double
    /// In meters. A circle is as wide as it is high.
    public private(set) var width, height: Double
    /// Clockwise from north, in degrees.
    public private(set) var angle = 0.0
    private var corners: [[Double]] = []

    /// `size`: how large it should be at first, in meters.
    public init(_ kind: Kind, lat: Double, lng: Double, size: Double) {
        (self.kind, self.lat, self.lng) = (kind, lat, lng)
        width = min(2500, max(40, size)).rounded(); height = kind == .box ? (width * 0.7).rounded() : width
    }
    /// A rectangle and a circle become each other where they are. Corners always start from nothing.
    public func becoming(_ to: Kind) -> Outline? { kind == .free || to == .free ? nil : Outline(to, lat: lat, lng: lng, size: width) }
    public var radius: Double { width / 2 }
    public var km2: Double {
        switch kind {
        case .box: return width * height / 1e6
        case .circle: return .pi * radius * radius / 1e6
        case .free:
            let p = corners.map(plane)
            return abs(p.indices.reduce(0) { let a = p[$1], b = p[($1 + 1) % p.count]; return $0 + a.x * b.y - b.x * a.y }) / 2e6
        }
    }
    public var tooLarge: Bool { km2 > Self.largest }
    public var ready: Bool { fits(Self.largest) }
    public func fits(_ most: Double) -> Bool { polygon.count > 2 && km2 <= most }
    /// A circle around a place that somebody reported.
    public static func around(_ lat: Double, _ lng: Double, radius: Double) -> [[Double]] { Outline(.circle, lat: lat, lng: lng, size: radius * 2).polygon }

    public var polygon: [[Double]] {
        switch kind {
        case .box: [(-1, 1), (1, 1), (1, -1), (-1, -1)].map { place(turned($0.0 * width / 2, $0.1 * height / 2)) }
        case .circle: (0..<48).map { let a = Double($0) * .pi / 24; return place((radius * sin(a), radius * cos(a))) }
        case .free: corners
        }
    }
    public var handles: [Handle] {
        let some = kind == .circle ? [] : polygon.enumerated().map { Handle(id: "\($0)", lat: $1[0], lng: $1[1]) }
        func at(_ id: String, _ p: (x: Double, y: Double)) -> Handle { let q = place(p); return Handle(id: id, lat: q[0], lng: q[1]) }
        switch kind {
        case .box: return some + [at("turn", turned(0, height / 2 + max(width, height) * 0.25)), at("middle", (0, 0))]
        case .circle: return [at("edge", (radius, 0)), at("middle", (0, 0))]
        case .free: return some
        }
    }
    public mutating func move(_ id: String, lat: Double, lng: Double) {
        let p = plane([lat, lng])
        switch id {
        case "middle": (self.lat, self.lng) = (lat, lng)
        case "edge": width = max(20, 2 * hypot(p.x, p.y)); height = width
        case "turn":
            let a = atan2(p.x, p.y) * 180 / .pi, straight = (a / 90).rounded() * 90
            angle = abs(a - straight) < 3 ? straight : a // straight is easy to hit
        default:
            guard let i = Int(id) else { return }
            if kind == .free { if corners.indices.contains(i) { corners[i] = [lat, lng] }; return }
            // The opposite corner stays where it is.
            let (sx, sy) = [(-1.0, 1.0), (1, 1), (1, -1), (-1, -1)][i], still = turned(-sx * width / 2, -sy * height / 2)
            let d = back(p.x - still.x, p.y - still.y)
            width = max(20, d.x * sx); height = max(20, d.y * sy)
            let half = turned(sx * width / 2, sy * height / 2), q = place((still.x + half.x, still.y + half.y))
            (self.lat, self.lng) = (q[0], q[1])
        }
    }
    public mutating func add(lat: Double, lng: Double) { if kind == .free, corners.count < 100 { corners.append([lat, lng]) } }
    public mutating func undo() { _ = corners.popLast() }
    public var count: Int { corners.count }

    // A plane around the middle, in meters, x to the east and y to the north.
    private static let degree = Geo.earth * Geo.rad
    private func plane(_ p: [Double]) -> (x: Double, y: Double) { ((p[1] - lng) * Self.degree * cos(lat * Geo.rad), (p[0] - lat) * Self.degree) }
    private func place(_ p: (x: Double, y: Double)) -> [Double] { [lat + p.y / Self.degree, lng + p.x / (Self.degree * cos(lat * Geo.rad))] }
    private func turned(_ x: Double, _ y: Double) -> (x: Double, y: Double) { let a = angle * Geo.rad; return (x * cos(a) + y * sin(a), y * cos(a) - x * sin(a)) }
    private func back(_ x: Double, _ y: Double) -> (x: Double, y: Double) { let a = angle * Geo.rad; return (x * cos(a) - y * sin(a), y * cos(a) + x * sin(a)) }
}
