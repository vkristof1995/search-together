import Foundation
import Testing
@testable import SearchCore

private func field(_ n: UInt8, _ b: [UInt8]) -> [UInt8] { [n << 3 | 2, UInt8(b.count)] + b }

@Test func aPieceOfTheMapIsReadAndABrokenOneDoesNotCrash() {
    // A path from 0,0 to 2048,4096, called "Út".
    let line: [UInt8] = field(2, [0, 0, 1, 1]) + [3 << 3, 2] + field(4, [9, 0, 0, 10, 0x80, 0x20, 0x80, 0x40])
    let layer = field(1, Array("transportation".utf8)) + field(2, line) + field(3, Array("class".utf8)) + field(3, Array("name".utf8)) + field(4, field(1, Array("path".utf8))) + field(4, field(1, Array("Út".utf8))) + [5 << 3, 0x80, 0x20]
    let data = Data(field(3, field(1, Array("poi".utf8))) + field(3, layer)), t = MapTile(data)
    #expect(t.features.count == 1 && t.features[0].tags["class"] == "path" && t.features[0].name == "Út" && t.features[0].kind == 2)
    #expect(t.features[0].parts == [[SIMD2(0, 0), SIMD2(0.5, 1)]])
    for n in 0..<data.count { _ = MapTile(data.prefix(n)) }
    for i in 0..<data.count { for b in [0, 127, 255] as [UInt8] { var d = data; d[i] = b; _ = MapTile(d) } }
}

@Test func theSamePiecesAreSavedAsOnAndroid() {
    let all = Geo.pieces(47.7, 18.9)
    #expect(all.count > 20 && all.count < 120 && all.allSatisfy { $0.x >= 0 && $0.x < 1 << $0.z })
    #expect(all.contains { $0 == (14, 9052, 5676) } || all.contains { $0.z == 14 && $0.x == Int((18.9 + 180) / 360 * 16384) })
    #expect(Geo.pieces(90, 0).isEmpty)
}
