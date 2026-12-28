import Foundation
import Testing
@testable import SearchCore

private struct Vectors: Decodable {
    struct P: Decodable { let lat, lng, t, acc: Double; var fix: Fix { Fix(lat: lat, lng: lng, acc: acc, t: t) } }
    struct ToCell: Decodable { let lat, lng: Double; let cell: [Int]; let center: [Double] }
    struct Distance: Decodable { let from, to: [Double]; let meters: Double }
    struct Searched: Decodable { let name: String; let prev: P?; let next: P; let mode: Mode; let cells: [[Int]] }
    struct Walked: Decodable { let name: String; let mode: Mode; let points: [P]; let meters: Double }
    let toCell: [ToCell], distance: [Distance], searchedCells: [Searched], walked: [Walked]
}

@Test func agreesWithTheServer() throws {
    let file = URL(filePath: #filePath).appending(path: "../../../../../test/vectors/geo.json").standardized
    let v = try JSONDecoder().decode(Vectors.self, from: Data(contentsOf: file))
    #expect(v.searchedCells.count >= 14)
    for c in v.toCell {
        #expect(Geo.cell(c.lat, c.lng) == Cell(c.cell[0], c.cell[1]))
        let m = Geo.center(Double(c.cell[0]), Double(c.cell[1]))
        #expect(abs(m.lat - c.center[0]) < 1e-9 && abs(m.lng - c.center[1]) < 1e-9)
    }
    for d in v.distance { #expect(abs(Geo.distance(d.from[0], d.from[1], d.to[0], d.to[1]) - d.meters) < 1e-3) }
    for s in v.searchedCells { #expect(Geo.searchedCells(s.prev?.fix, s.next.fix, s.mode) == s.cells.map { Cell($0[0], $0[1]) }, "\(s.name)") }
    #expect(v.walked.count >= 7)
    for w in v.walked {
        var anchor: Fix?, last: Fix?, meters = 0.0
        for p in w.points.map(\.fix) {
            let step = Geo.walked(anchor, p, counted: !Geo.searchedCells(last, p, w.mode).isEmpty)
            (anchor, last, meters) = (step.anchor, p, meters + step.meters)
        }
        #expect(abs(meters - w.meters) < 1e-3, "\(w.name)")
    }
}
