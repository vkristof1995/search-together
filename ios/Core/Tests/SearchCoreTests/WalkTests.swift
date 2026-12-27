import Foundation
import Testing
@testable import SearchCore

private final class Fake: Server, @unchecked Sendable {
    var online = true, reject: Int?, loseAnswer = false
    var calls: [String] = [], times: [Double] = []
    func send(_ method: String, _ path: String, _ body: Data?) async throws -> Data {
        guard online else { throw APIError.offline }
        if let reject { throw APIError(code: reject, message: "no") }
        calls.append(path)
        let o = try JSONSerialization.jsonObject(with: body ?? Data("{}".utf8)) as! [String: Any]
        for p in o["points"] as? [[String: Any]] ?? [] { times.append(p["t"] as! Double) }
        if loseAnswer { loseAnswer = false; throw APIError.offline }
        return Data(#"{"id":"s1","every":2000}"#.utf8)
    }
}
private func folder() -> URL { FileManager.default.temporaryDirectory.appending(path: UUID().uuidString) }
private func fix(_ i: Int) -> Fix { Fix(lat: 47.5 + Double(i) * 1e-4, lng: 19, acc: 5, t: Double(i) * 6000) }

@Test func aWalkWithoutSignalSurvivesARestart() async throws {
    let dir = folder(), server = Fake()
    server.online = false
    let a = try WalkStore(dir: dir)
    _ = try await a.start(caseId: "c", mode: .foot, people: 1)
    for i in 0..<900 { try await a.add(fix(i)) }
    #expect(await a.upload(to: server, battery: 50) == .later)

    let b = try WalkStore(dir: dir) // the app was killed
    #expect(await b.current != nil)
    #expect(await b.waiting() == 900)
    try await b.add(fix(900))
    try await b.finish()
    server.online = true
    #expect(await b.upload(to: server, battery: nil) == .idle)
    #expect(server.times == (0...900).map { Double($0) * 6000 })
    #expect(server.calls == ["/api/cases/c/sessions"] + Array(repeating: "/api/sessions/s1/points", count: 3) + ["/api/sessions/s1/stop"])
    #expect(try FileManager.default.contentsOfDirectory(atPath: dir.path).isEmpty)
}

@Test func aHalfWrittenLineLosesOnlyItself() async throws {
    let dir = folder(), a = try WalkStore(dir: dir), w = try await a.start(caseId: "c", mode: .foot, people: 1)
    try await a.add(fix(0))
    let h = try FileHandle(forWritingTo: dir.appending(path: "\(w.once).points"))
    try h.seekToEnd()
    try h.write(contentsOf: Data(#"{"lat":47."#.utf8))
    let b = try WalkStore(dir: dir)
    try await b.add(fix(1))
    #expect(await b.points(of: w) == [fix(0), fix(1)])
}

@Test func aLostAnswerIsSentAgainAndARejectionIsFinal() async throws {
    let server = Fake(), store = try WalkStore(dir: folder())
    _ = try await store.start(caseId: "c", mode: .foot, people: 1)
    _ = await store.upload(to: server, battery: nil)
    try await store.add(fix(0))
    server.loseAnswer = true
    #expect(await store.upload(to: server, battery: nil) == .later)
    #expect(await store.waiting() == 1)
    server.reject = 503
    #expect(await store.upload(to: server, battery: nil) == .later)
    server.reject = 410
    #expect(await store.upload(to: server, battery: nil) == .rejected("no"))
    #expect(await store.current == nil)
}

@Test func thinsPoints() {
    var r = Recorder(mode: .foot)
    #expect(r.take(Fix(lat: 47.5, lng: 19, acc: 5, t: 0)) == [])
    #expect(r.take(Fix(lat: 47.5, lng: 19, acc: 5, t: 2000)) == nil)
    #expect(r.take(Fix(lat: 47.5001, lng: 19, acc: 5, t: 6000))?.isEmpty == false)
    #expect(r.meters > 10)
}
