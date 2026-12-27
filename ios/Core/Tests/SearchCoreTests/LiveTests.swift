import Foundation
import Testing
@testable import SearchCore

private func live() throws -> Live {
    let whole = #"{"case":{"id":"c","name":"A","age":null,"photo":null,"description":"","clothing":"","health":"","seen_place":"","police_ref":"","seen_at":1,"seen_lat":47,"seen_lng":19,"status":"active","demo":true},"can":{"review":true,"details":true,"place":true,"health":false,"people":true,"ground":true,"reports":true,"chat":true},"role":null,"mine":[],"pins":[{"id":"p","type":"found","status":"open","t":1,"hidden":true}],"resources":[],"areas":[],"tasks":[],"grounds":[],"messages":[],"stats":{"live":0,"helpers":1,"meters":3493,"cells":7},"settings":null}"#
    let people = #"[{"n":1,"id":"a","mode":"foot","people":1,"started":1,"meters":5,"t":1,"lat":47,"lng":19,"acc":5,"live":true,"name":null},{"n":2,"id":"b","meters":5,"t":1,"lat":47,"lng":19,"live":true,"name":"B"}]"#
    return try Live(whole: Data(whole.utf8), cells: Data("[[10,20,2,123]]".utf8), searchers: Data(people.utf8))
}

@Test func readsTheTeamAndHowMuchOfAnAreaIsCovered() throws {
    var l = try live()
    #expect(!l.staff && l.team.isEmpty)
    try l.apply("team", Data(#"[{"user_id":"u","role":"moderator","name":"B","avatar":null,"phone":null,"account":1}]"#.utf8))
    try l.apply("offers", Data(#"[{"id":"o","text":"dog","phone":"1","status":"open","name":"C","avatar":null,"lat":47,"lng":19,"t":1,"mine":false}]"#.utf8))
    #expect(l.team[0].role == "moderator" && l.offers[0].text == "dog")
    let square = [[47.501, 19.0], [47.501, 19.002], [47.5, 19.002], [47.5, 19.0]], middle = Geo.cell(47.5005, 19.001)
    #expect(Geo.coverage(square) { _ in true } == 1 && Geo.coverage(square) { _ in false } == 0)
    #expect(abs(Geo.coverage(square) { $0.x < middle.x } - 0.5) < 0.1)
}

@Test func appliesMovementAndSquares() throws {
    var l = try live()
    try l.apply("moved", Data(#"{"t":9,"set":[],"gone":[2],"origin":[4750000,1905000],"at":[1,10,-20,42]}"#.utf8))
    #expect(l.searchers.count == 1)
    #expect(abs(l.searchers[0].lat - 47.5001) < 1e-9 && abs(l.searchers[0].lng - 19.0498) < 1e-9 && l.searchers[0].meters == 42)
    try l.apply("moved", Data(#"{"t":9,"set":[],"gone":[],"origin":null,"at":[]}"#.utf8))
    try l.apply("cells", Data(#"{"t":9,"c":[100,200,1,1,-1,3]}"#.utf8))
    #expect(l.cells == [Cell(10, 20): 2, Cell(100, 200): 1, Cell(101, 199): 3])
    l.cover([Cell(100, 200), Cell(5, 5)])
    #expect(l.cells[Cell(100, 200)] == 1 && l.cells[Cell(5, 5)] == 1)
    try l.apply("something-new", Data("{}".utf8))
}

private final class Refusing: Server, @unchecked Sendable {
    var code: Int? = nil, bodies: [[String: Any]] = []
    func send(_ method: String, _ path: String, _ body: Data?) async throws -> Data {
        if let code { throw APIError(code: code, message: "no") }
        if path == "/api/photos" { return Data(#"{"photo":"x.jpg"}"#.utf8) }
        bodies.append(try JSONSerialization.jsonObject(with: body!) as! [String: Any])
        return Data("{}".utf8)
    }
}

@Test func outboxKeepsWhatCouldNotBeSent() async throws {
    let dir = FileManager.default.temporaryDirectory.appending(path: UUID().uuidString), server = Refusing()
    let box = try Outbox(dir: dir)
    try await box.add("/x", ["text": "a"], photo: Data([1]))
    server.code = 503
    #expect(await box.flush(to: server) == [])
    #expect(await box.count == 1)
    server.code = nil
    let again = try Outbox(dir: dir)
    #expect(await again.flush(to: server) == [])
    #expect(server.bodies.first?["photo"] as? String == "x.jpg" && (server.bodies.first?["once"] as? String)?.count == 32)
    try await box.add("/x", ["text": "b"])
    server.code = 403
    #expect(await box.flush(to: server) == ["no"])
    #expect(await box.count == 0)
}
