import Foundation
import Testing
@testable import SearchCore

private let whole = #"{"case":{"id":"c","name":"A","age":null,"photo":null,"description":"","clothing":"","health":"","seen_place":"","police_ref":"","seen_at":1,"seen_lat":47,"seen_lng":19,"status":"active"},"can":{"details":true,"place":true,"health":true,"people":true,"ground":true,"reports":true,"chat":true},"role":null,"mine":[],"pins":[],"resources":[],"areas":[],"tasks":[],"grounds":[],"messages":[],"stats":{"live":0,"helpers":0,"cells":0,"meters":0}}"#
private func folder() -> URL { FileManager.default.temporaryDirectory.appending(path: UUID().uuidString) }

@Test func aSearchOpensWithoutSignalAsItWasLast() throws {
    let dir = folder(), a = try Shelf(dir: dir), before = nowMs()
    #expect(a.search("c") == nil)
    a.keep("c", whole: Data(whole.utf8), cells: Data("[[10,20,2,123]]".utf8), searchers: Data("[]".utf8), grid: Geo.grid)
    #expect(a.note("c", "message", Data(#"{"id":"m","text":"at the mill","t":5,"mine":false,"staff":false}"#.utf8)))
    #expect(a.note("c", "cells", Data(#"{"c":[5,6,1]}"#.utf8)))
    #expect(a.note("c", "moved", Data("rubbish".utf8))) // not kept
    let news = dir.appending(path: "c%20news")
    try (Data(contentsOf: news) + Data(#"99 message {"id":"#.utf8)).write(to: news) // the app ended in the middle of a line
    let (l, at) = try #require(try Shelf(dir: dir).search("c")) // the app was started again
    #expect(l.messages.map(\.text) == ["at the mill"])
    #expect(l.cells == [Cell(10, 20): 2, Cell(5, 6): 1])
    #expect(at >= before - 1000 && at <= nowMs())
    #expect(l.walked[Cell(5, 6)]! <= at + 1)

    a.keep("c", whole: Data(whole.utf8), cells: Data("[[10,20,2,123]]".utf8), searchers: Data("[]".utf8), grid: 3_000_000)
    let other = try #require(a.search("c")).live
    #expect(other.messages.isEmpty && other.cells.isEmpty) // old news are gone, and ground of another grid is not drawn
    a.put("photos/x.jpg", Data([1])); a.forget("c")
    #expect(a.search("c") == nil && a.get("photos/x.jpg") == Data([1]))
    a.prune(bytes: 0)
    #expect(a.get("photos/x.jpg") == nil)
}
