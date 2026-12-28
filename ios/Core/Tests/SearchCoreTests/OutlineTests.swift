import Foundation
import Testing
@testable import SearchCore

private func near(_ a: Double, _ b: Double, _ by: Double = 0.5) -> Bool { abs(a - b) < by }

@Test func aRectangleIsPulledAndTurned() {
    var o = Outline(.box, lat: 47.5, lng: 19, size: 400)
    #expect(o.width == 400 && o.height == 280 && o.ready)
    let p = o.polygon
    #expect(near(Geo.distance(p[0][0], p[0][1], p[1][0], p[1][1]), 400) && near(Geo.distance(p[1][0], p[1][1], p[2][0], p[2][1]), 280))
    // Every corner stays under the finger, and the opposite one where it was, turned or not.
    for angle in [0.0, 30, -100] {
        let a = angle * Geo.rad
        o.move("turn", lat: 47.5 + cos(a) * 0.003, lng: 19 + sin(a) * 0.003 / cos(47.5 * Geo.rad))
        #expect(near(o.angle, angle))
        for i in 0..<4 {
            var q = o
            let c = o.polygon[i], m = [47.5, 19.0], to = [c[0] + (c[0] - m[0]) * 0.5, c[1] + (c[1] - m[1]) * 0.5]
            q.move("\(i)", lat: to[0], lng: to[1])
            #expect(near(Geo.distance(q.polygon[i][0], q.polygon[i][1], to[0], to[1]), 0))
            #expect(near(Geo.distance(q.polygon[(i + 2) % 4][0], q.polygon[(i + 2) % 4][1], o.polygon[(i + 2) % 4][0], o.polygon[(i + 2) % 4][1]), 0))
            #expect(near(q.width, 500, 1) && near(q.height, 350, 1))
        }
    }
    o.move("turn", lat: 47.503, lng: 19.0001)
    #expect(o.angle == 0) // nearly straight is straight
    o.move("0", lat: 47.4, lng: 19.1) // pulled over the other side
    #expect(o.width == 20 && o.height == 20)
}
@Test func aCircleHasARadius() {
    var o = Outline(.circle, lat: 47.5, lng: 19, size: 600)
    #expect(o.radius == 300 && o.polygon.count == 48)
    #expect(o.polygon.allSatisfy { near(Geo.distance(47.5, 19, $0[0], $0[1]), 300) })
    o.move("middle", lat: 47.6, lng: 19.1)
    let e = Geo.distance(47.6, 19.1, 47.61, 19.1)
    o.move("edge", lat: 47.61, lng: 19.1)
    #expect(near(o.radius, e))
    o.move("edge", lat: 47.62, lng: 19.1)
    #expect(o.tooLarge && !o.ready)
    #expect(Outline(.box, lat: 47.5, lng: 19, size: 600).becoming(.circle)?.radius == 300 && o.becoming(.free) == nil)
}
@Test func cornersAreSetOneByOne() {
    var o = Outline(.free, lat: 47.5, lng: 19, size: 400)
    #expect(!o.ready && o.handles.isEmpty)
    for (a, b) in [(47.5, 19.0), (47.51, 19.0), (47.51, 19.01)] { o.add(lat: a, lng: b) }
    #expect(o.ready && near(o.km2, 0.417, 0.01))
    o.move("2", lat: 47.51, lng: 19.02)
    #expect(near(o.km2, 0.835, 0.01))
    o.undo()
    #expect(o.count == 2 && !o.ready)
}
