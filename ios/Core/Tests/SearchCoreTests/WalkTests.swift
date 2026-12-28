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

@Test func savingBatteryKeepsTheStripWhole() {
    for mode in Mode.allCases where mode != .car {
        var r = Recorder(mode: mode)
        let step = mode.maxSpeed * 0.95 * mode.pause / 111_195 // degrees north
        for i in 0..<20 { #expect(r.take(Fix(lat: 47.5 + Double(i) * step, lng: 19, acc: 10, t: Double(i) * mode.pause * 1000))?.isEmpty == (i == 0)) }
        #expect(r.path.count == 1)
    }
}

@Test func thinsPoints() {
    var r = Recorder(mode: .foot)
    #expect(r.take(Fix(lat: 47.5, lng: 19, acc: 5, t: 0)) == [])
    #expect(r.take(Fix(lat: 47.5, lng: 19, acc: 5, t: 2000)) == nil)
    #expect(r.take(Fix(lat: 47.5001, lng: 19, acc: 5, t: 6000))?.isEmpty == false)
    #expect(r.meters > 10)
}

@Test func aFastStretchIsOnTheRouteButNotSearched() {
    var r = Recorder(mode: .bike)
    for i in 0..<5 { #expect(r.take(Fix(lat: 47.5 + Double(i) * 0.0002, lng: 19, acc: 5, t: Double(i) * 1000))?.isEmpty == true) } // 80 km/h
    #expect(r.fast && r.meters == 0 && r.mode.limit < 40 && r.speed == 81 && r.path.map(\.count) == [5])
    _ = r.take(Fix(lat: 47.5009, lng: 19, acc: 5, t: 6000))
    #expect(!r.fast && r.meters > 0)
    _ = r.take(Fix(lat: 47.6, lng: 19, acc: 5, t: 600_000)) // nobody knows the way over a gap
    #expect(r.path.map(\.count) == [6, 1])
}

@Test func peopleAreFoundWithoutAccents() {
    #expect(says("", "Kovács Éva") && says("eva kov", "Kovács Éva", "Drón") && says("DRON", "Kovács Éva", "Drón") && !says("dron kutya", "Kovács Éva", "Drón"))
}

@Test func aDriveIsOnlyOnTheRoute() {
    var r = Recorder(mode: .car)
    for i in 0..<5 { #expect(r.take(Fix(lat: 47.5 + Double(i) * 0.0003, lng: 19, acc: 5, t: Double(i) * 5000))?.isEmpty == true) }
    #expect(r.meters == 0 && r.path.map(\.count) == [5])
}

@Test func aCallForHelpIsNeverForgotten() async throws {
    let dir = folder(), server = Fake(), box = try Outbox(dir: dir, calls: true)
    server.online = false
    try await box.add("/sos", ["type": "sos"], user: "anna")
    #expect(await box.flush(to: server, user: "anna") == [])
    #expect(await box.count("anna") == 1)
    server.online = true; server.reject = 409
    #expect(await box.flush(to: server, user: "anna") == ["no"])
    #expect(await box.flush(to: server, user: "anna") == [])
    let (count, all) = (await box.count("anna"), await box.all())
    #expect(count == 0 && all == 1) // so that the warning stays
    await box.dismiss("anna")
    #expect(await box.all() == 0)
}

private final class SlowPictures: Server, @unchecked Sendable {
    let begin = Date.now, lock = NSLock()
    var seen: [String: Double] = [:]
    private func note(_ path: String) { lock.withLock { seen[path] = Date.now.timeIntervalSince(begin) } }
    func send(_ method: String, _ path: String, _ body: Data?) async throws -> Data {
        if path == "/api/photos" { try await Task.sleep(for: .seconds(30)) }
        note(path)
        return Data(#"{"photo":"x.jpg"}"#.utf8)
    }
}
@Test func aSlowPictureHoldsUpNobody() async throws {
    let server = SlowPictures(), box = try Outbox(dir: folder(), calls: true, patience: 1.5)
    try await box.add("/found", ["type": "found"], photo: Data([1]))
    async let first = box.flush(to: server)
    try await Task.sleep(for: .seconds(0.3))
    try await box.add("/sos", ["type": "sos"])
    _ = await box.flush(to: server)
    #expect(server.seen["/sos"]! < 1.3)
    _ = await first
    #expect((1.4...5).contains(server.seen["/found"]!))
    #expect(await box.all() == 0)
}

@Test func nothingIsSentInTheNameOfTheNextPerson() async throws {
    let server = Fake(), box = try Outbox(dir: folder())
    try await box.add("/anna", ["text": "a"], user: "anna")
    try await box.add("/bob", ["text": "b"], user: "bob")
    _ = await box.flush(to: server, user: "bob")
    #expect(server.calls == ["/bob"])
    server.reject = 401 // signed out from another device: kept until they are back
    _ = await box.flush(to: server, user: "anna")
    let (out, nobody, anna) = (await box.signedOut, await box.asleep(nil), await box.asleep("anna"))
    #expect(out && nobody && !anna)
    server.reject = nil
    _ = await box.flush(to: server, user: "anna")
    #expect(server.calls == ["/bob", "/anna"])

    let walks = try WalkStore(dir: folder())
    _ = try await walks.start(caseId: "c", mode: .foot, people: 1, user: "anna")
    try await walks.add(fix(1)); try await walks.finish()
    #expect(await walks.upload(to: server, battery: nil, user: "bob") == .idle)
    let (a, b) = (await walks.waiting("anna"), await walks.waiting("bob"))
    #expect(a == 1 && b == 0)
    server.reject = 401
    #expect(await walks.upload(to: server, battery: nil, user: "anna") == .signedOut)
    server.reject = nil
    _ = await walks.upload(to: server, battery: nil, user: "anna")
    #expect(await walks.waiting("anna") == 0)
}

@Test func aBusyServerIsLeftInPeace() async throws {
    let busy = APIError(code: 503, message: "no")
    #expect((1...8).map { WalkStore.pause(after: busy, times: $0, luck: 1) } == [5000, 10_000, 20_000, 40_000, 80_000, 120_000, 120_000, 120_000])
    #expect(WalkStore.pause(after: APIError(code: 503, message: "no", wait: 30_000), times: 1, luck: 1) == 30_000)
    #expect(WalkStore.pause(after: APIError(code: 503, message: "no", wait: 9e9), times: 1, luck: 1) == 120_000)
    #expect(WalkStore.pause(after: .offline, times: 9, luck: 1) == 20_000) // the signal may be back at once
    #expect(WalkStore.pause(after: APIError(code: 401, message: "no"), times: 3) == 0)

    let server = Fake(), store = try WalkStore(dir: folder())
    _ = try await store.start(caseId: "c", mode: .foot, people: 1)
    for i in 0..<50 { try await store.add(fix(i)) }
    server.reject = 503
    #expect(await store.upload(to: server, battery: nil) == .later)
    #expect(await store.pause > 4000)
    server.reject = nil
    #expect(await store.upload(to: server, battery: nil) == .idle)
    #expect(await store.pause == 0)
    #expect(server.times.count == 50 && server.calls.count == 2) // all of them together
}
