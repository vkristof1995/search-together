import Foundation
import Testing
@testable import SearchCore

private func live(grid: Double? = Geo.grid) throws -> Live {
    let whole = #"{"case":{"id":"c","name":"A","age":null,"photo":null,"description":"","clothing":"","health":"","seen_place":"","police_ref":"","seen_at":1,"seen_lat":47,"seen_lng":19,"status":"active","demo":true},"can":{"review":true,"details":true,"place":true,"health":false,"people":true,"ground":true,"reports":true,"chat":true},"role":null,"mine":[],"pins":[{"id":"p","type":"found","status":"open","t":1,"hidden":true}],"resources":[],"areas":[],"tasks":[],"grounds":[],"messages":[],"stats":{"live":0,"helpers":1,"meters":3493,"cells":7},"settings":null}"#
    let people = #"[{"n":1,"id":"a","mode":"foot","people":1,"started":1,"meters":5,"t":1,"lat":47,"lng":19,"acc":5,"live":true,"name":null},{"n":2,"id":"b","meters":5,"t":1,"lat":47,"lng":19,"live":true,"name":"B"}]"#
    return try Live(whole: Data(whole.utf8), cells: Data("[[10,20,2,123]]".utf8), searchers: Data(people.utf8), grid: grid)
}

@Test func groundOfAnotherGridIsLeftOut() throws {
    var l = try live(grid: 3_000_000)
    try l.apply("cells", Data(#"{"c":[1,2,1]}"#.utf8))
    #expect(l.cells.isEmpty)
    l.cover([Cell(5, 6)]) // what this phone walked is right
    #expect(l.cells.count == 1)
}

@Test func groundOfAServerWithTheOldGridIsStillDrawn() throws {
    var l = try live(grid: nil)
    try l.apply("cells", Data(#"{"c":[1,2,1]}"#.utf8))
    #expect(l.cells == [Cell(20, 40): 2, Cell(20, 41): 2, Cell(21, 40): 2, Cell(21, 41): 2, Cell(2, 4): 1, Cell(2, 5): 1, Cell(3, 4): 1, Cell(3, 5): 1])
    #expect(l.walked[Cell(21, 41)] == 123)
}

@Test func readsTheTeamAndHowMuchOfAnAreaIsCovered() throws {
    var l = try live()
    #expect(!l.staff && l.team.isEmpty)
    try l.apply("team", Data(#"[{"user_id":"u","role":"moderator","name":"B","avatar":null,"phone":null,"account":1}]"#.utf8))
    try l.apply("offers", Data(#"[{"id":"o","text":"dog","phone":"1","status":"open","name":"C","avatar":null,"lat":47,"lng":19,"t":1,"mine":false}]"#.utf8))
    #expect(l.team[0].role == "moderator" && l.offers[0].text == "dog" && l.offers[0].job == nil && l.duty == nil)
    try l.apply("offers", Data(#"[{"id":"o","text":"dog","phone":"1","status":"open","name":"C","lat":47,"lng":19,"t":1,"mine":true,"ready":true,"at_t":null,"order":{"id":"x","text":"mill","lat":47.1,"lng":19.1,"area_id":null,"status":"sent","t":2,"changed_t":2}}]"#.utf8))
    try l.apply("offer-at", Data(#"{"id":"o","lat":47.2,"lng":19.2,"t":7}"#.utf8))
    try l.apply("offer-at", Data(#"{"id":"gone","lat":1,"lng":1,"t":7}"#.utf8))
    #expect(l.offers[0].job == .asked && l.offers[0].lat == 47.2 && l.offers[0].at_t == 7 && l.duty?.order?.text == "mill")
    let square = [[47.501, 19.0], [47.501, 19.002], [47.5, 19.002], [47.5, 19.0]], middle = Geo.cell(47.5005, 19.001)
    #expect(Geo.coverage(square) { _ in true } == 1 && Geo.coverage(square) { _ in false } == 0)
    #expect(abs(Geo.coverage(square) { $0.x < middle.x } - 0.5) < 0.1)
}

@Test func knowsWhatTheTeamNeedsAndWhoIsAsked() throws {
    var l = try live()
    #expect(l.needs.isEmpty && l.job == nil)
    let mine = { (id: String, status: String, others: Int) in #"{"id":"\#(id)","kind":"Dog","text":"mill","count":2,"lat":47.1,"lng":19.1,"area_id":null,"status":"\#(others > 0 ? "taken" : "open")","t":1,"changed_t":1,"mine":{"id":"x\#(id)","status":"\#(status)","t":1,"until":null,"checking":false,"others":\#(others)}}"# }
    try l.apply("needs", Data("[\(mine("b", "sent", 2)),\(mine("a", "sent", 0))]".utf8))
    #expect(l.job?.id == "b" && l.job?.full == true && l.duty == nil)
    try l.apply("needs", Data("[\(mine("b", "sent", 0)),\(mine("a", "accepted", 0))]".utf8))
    #expect(l.job?.id == "a" && l.job?.full == false)
    try l.apply("offers", Data(#"[{"id":"o","text":"dog","phone":"1","status":"open","name":"C","lat":47.5,"lng":19.5,"base_lat":47,"base_lng":19,"km":25,"t":1,"mine":false,"ready":true,"at_t":null,"order":null}]"#.utf8))
    try l.apply("needs", Data(#"[{"id":"n","kind":"","text":"mill","count":1,"lat":47.1,"lng":19.1,"area_id":null,"status":"taken","t":1,"changed_t":1,"mine":null,"people":[{"id":"p","status":"accepted","t":1,"changed_t":2,"until":9,"checking":false,"name":"D","avatar":null,"phone":null,"offer":null,"lat":null,"lng":null,"at_t":null},{"id":"q","status":"sent","t":1,"changed_t":2,"until":9,"checking":false,"name":"C","avatar":null,"phone":"1","offer":"o","lat":null,"lng":null,"at_t":null}]}]"#.utf8))
    #expect(l.job == nil && l.place(l.needs[0].people![0]) == nil && l.place(l.needs[0].people![1])?.lat == 47.5 && l.offers[0].km == 25)
    try l.apply("order-at", Data(#"{"id":"p","lat":47.3,"lng":19.3,"t":7}"#.utf8))
    #expect(l.place(l.needs[0].people("accepted")[0])?.lat == 47.3)
    #expect(roughly(47.49812) == 47.5 && roughly(-19.0449) == -19.04)
}

@Test func countsWhatIsUnreadInEveryConversation() throws {
    var l = try live()
    #expect(l.talks.isEmpty && l.can.direct == nil && !l.news(staff: false))
    try l.apply("message", Data(#"{"id":"m","text":"hi","t":4,"author":"B","photo":null,"role":null,"mine":false,"staff":false,"lat":null,"lng":null}"#.utf8))
    #expect(l.news(staff: false) && !l.news(staff: true))
    for m in [#"{"id":"a","with":"w","name":"C","avatar":null,"mine":false,"team":true,"author":"X","text":"a","t":5}"#, #"{"id":"b","with":"w","name":"C","avatar":null,"mine":true,"team":false,"author":"X","text":"b","t":6}"#, #"{"id":"c","with":"w","name":"C","avatar":null,"mine":false,"team":true,"author":"X","text":"c","t":7}"#] { try l.apply("direct", Data(m.utf8)) }
    // A helper counts what the team wrote, and never what they wrote themselves.
    #expect(l.talks.count == 1 && l.talks[0].text == "c" && l.talks[0].unread == 2)
    try l.apply("read", Data(#"{"with":"w","t":7}"#.utf8))
    try l.apply("read", Data(#"{"with":"w","t":5}"#.utf8))
    #expect(l.talks[0].unread == 0)
    try l.apply("undirect", Data(#"{"id":"c"}"#.utf8))
    #expect(l.talks[0].t == 6)
    let n = try JSONDecoder().decode(Notices.self, from: Data(#"{"notices":[{"id":"n","case":"c","case_name":"A","topic":"mine","title":"A","text":"mill","t":3,"read":false,"urgent":true,"order":"o","status":"sent"}],"unread":{"notices":1,"messages":2}}"#.utf8))
    #expect(n.unread.all == 3 && n.notices[0].status == "sent" && n.notices[0].pin == nil && n.talks == nil)
}

@Test func readsRecordedTracksAndBackups() {
    let gpx = #"<gpx xmlns="http://www.topografix.com/GPX/1/1"><trk><trkseg><trkpt lat="47.5" lon="19.1"><time>2026-12-01T10:00:00Z</time></trkpt><trkpt lat="47.6" lon="19.2"><time>2026-12-01T10:00:01Z</time></trkpt><trkpt lat="47.7" lon="19.3"><time>2026-12-01T10:00:05.500Z</time></trkpt><trkpt lat="1" lon="1"/></trkseg></trk></gpx>"#
    let p = Gpx.points(Data(gpx.utf8))
    #expect(p.map(\.lat) == [47.5, 47.7] && p[1].t - p[0].t == 5500)
    #expect(receipt(of: Data("PK...search-together:aB_9-x".utf8)) == "aB_9-x" && receipt(of: Data("PK".utf8)) == nil)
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
        if path == "/api/photos" || path == "/api/videos" { return Data(#"{"photo":"x.jpg"}"#.utf8) }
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
    #expect(await box.count() == 1)
    server.code = nil
    let again = try Outbox(dir: dir)
    #expect(await again.flush(to: server) == [])
    #expect(server.bodies.first?["photo"] as? String == "x.jpg" && (server.bodies.first?["once"] as? String)?.count == 32)
    try await box.add("/x", ["text": "b"])
    server.code = 403
    #expect(await box.flush(to: server) == ["no"])
    #expect(await box.count() == 0)
}

@Test func aVideoWaitsBesideItsItemAndKeepsItsOrder() async throws {
    let dir = FileManager.default.temporaryDirectory.appending(path: UUID().uuidString), box = try Outbox(dir: dir), server = Refusing()
    let film = Data([0, 0, 0, 24] + Array("ftypisom".utf8) + [0, 0, 0, 0])
    #expect(isVideo(film) && !isVideo(Data([0xff, 0xd8, 0xff])))
    var keys: [String] = []
    for i in 0..<5 { keys.append(try await box.add("/x", ["n": i], photo: film)) }
    #expect(await box.count() == 5)
    #expect(await box.flush(to: server) == [])
    #expect(server.bodies.compactMap { $0["once"] as? String } == keys)
    #expect(try FileManager.default.contentsOfDirectory(atPath: dir.path).isEmpty)
}

@Test func aServerMayLiveUnderAPath() {
    for (base, whole) in [("https://example.org", "https://example.org/api/me"), ("https://example.org:10/st/", "https://example.org:10/st/api/me")] {
        #expect(HTTPServer(base: URL(string: base)!, userAgent: "t").url("/api/me").absoluteString == whole)
    }
}

@Test func aboutNotices() throws {
    func target(_ more: String, _ topic: String = "team") throws -> About { try JSONDecoder().decode(Notice.self, from: Data(#"{"id":"n","topic":"\#(topic)","title":"","text":"","t":1\#(more)}"#.utf8)).target }
    #expect(try target(#","about":{"kind":"need","id":"a"},"pin":"p""#) == About(kind: "need", id: "a"))
    #expect(try target(#","pin":"p""#) == About(kind: "pin", id: "p"))
    #expect(try target(#","order":"o""#) == About(kind: "order", id: "o"))
    #expect(try target("") == About(kind: "join", id: nil))
    #expect(try target("", "new one") == About(kind: "notice", id: nil))
    #expect(About("need.a.b") == About(kind: "need", id: "a.b"))
    #expect(About("notice") == About(kind: "notice", id: nil))
    #expect(About("") == nil)
}

@Test func zonesWarnWhoeverWalksIn() throws {
    var l = try live()
    #expect(l.zones.isEmpty && l.info.layers == nil) // an older server sends neither
    let ring = "[[47.501,19.0],[47.501,19.002],[47.5,19.002],[47.5,19.0]]"
    try l.apply("zones", Data(#"[{"id":"a","kind":"danger","name":"Quarry","note":"","polygon":\#(ring),"t":1},{"id":"b","kind":"base","name":"Car park","note":null,"polygon":\#(ring),"t":1},{"id":"c","kind":"new","name":"?","polygon":[],"t":1}]"#.utf8))
    #expect(l.zones.map(\.warns) == [true, false, false])
    #expect(l.zones[0].has(47.5005, 19.001) && !l.zones[0].has(47.502, 19.001) && !l.zones[2].has(47.5005, 19.001))
}

@Test func anOutlineHasItsOwnLimitForEveryUse() {
    let o = Outline(.circle, lat: 47.5, lng: 19, size: 2000)
    var far = o
    far.move("edge", lat: 47.53, lng: 19)
    #expect(o.fits(Outline.largest) && !far.fits(Outline.largest) && far.fits(Outline.widest))
    let c = Outline.around(47.5, 19, radius: 100)
    #expect(c.allSatisfy { abs(Geo.distance(47.5, 19, $0[0], $0[1]) - 100) < 1 })
}

@Test func whoIsNearestIsOfferedFirst() throws {
    let one = { (id: String, lat: Double, ready: Bool) in #"{"id":"\#(id)","text":"Drón","phone":"1","status":"open","name":"Éva \#(id)","lat":\#(lat),"lng":19,"t":1,"mine":false,"ready":\#(ready),"order":null}"# }
    var l = try live()
    try l.apply("offers", Data("[\(one("far", 47.9, true)),\(one("shy", 47.0, false)),\(one("near", 47.1, true))]".utf8))
    #expect(l.free(near: 47, 19).map(\.id) == ["near", "far"] && l.free(near: 47, 19, "dron far").map(\.id) == ["far"])
    #expect(l.helpers.last?.id == "shy")
}

@Test func everythingCanBeFoundAndFiltered() throws {
    var l = try live()
    let one = { (id: String, type: String, status: String, text: String) in #"{"id":"\#(id)","type":"\#(type)","status":"\#(status)","t":1,"lat":47,"lng":19,"text":"\#(text)"}"# }
    try l.apply("pins", Data("[\(one("a", "sighting", "open", "Kék dzseki")),\(one("b", "camera", "verified", "")),\(one("s", "sos", "open", ""))]".utf8))
    try l.apply("needs", Data(#"[{"id":"n","kind":"Drone","text":"","status":"open","count":1,"lat":47,"lng":19,"changed_t":1,"mine":null}]"#.utf8))
    let say = { (x: String) in ["Drone": "Drón", "Camera": "Kamera"][x] ?? x }
    #expect(l.find("dzseki", say: say).map(\.key) == ["pins a"] && l.find("dron", say: say).map(\.key) == ["needs n"] && l.find("kamera", say: say).map(\.title) == ["Kamera"])
    #expect(l.find("", sort: "pins", tag: "pins:open", say: say).map(\.id) == ["a", "s"] && l.find("", sort: "needs", say: say).count == 1)
    let left = { (q: Quick, now: Double, lat: Double) in Set(l.quick(q, me: (lat, 19.001), now: now).map(\.id)) }
    #expect(left(.waiting, 1e10, 47) == ["a", "s", "n"] && left(.fresh, 1000, 47) == ["a", "b", "s", "n"] && left(.fresh, 1e10, 47).isEmpty)
    #expect(left(.near, 1, 47) == ["a", "b", "s", "n"] && left(.near, 1, 48).isEmpty && l.quick(.near, me: nil, now: 1).isEmpty && left(.danger, 1, 47).isEmpty)
    let a = l.pins[0].found, b = l.pins[1].found, sos = l.pins[2].found
    #expect(Layers().shows(a) && !Layers().less)
    let less = Layers(own: ["pins.sighting": false])
    #expect(!less.shows(a) && less.shows(b) && less.less)
    #expect(!Layers(own: ["pins:verified": false]).shows(b) && !Layers(team: ["pins": "off"]).shows(b) && Layers(team: ["pins": "off"], own: ["pins": true]).shows(b))
    #expect(Layers(team: ["pins": "must"], own: ["pins": false, "pins.camera": false]).shows(b))
    #expect(Layers(own: ["pins": false], only: ["pins a"]).shows(a) && !Layers(only: ["pins a"]).shows(b))
    #expect(Layers(own: ["pins": false], only: []).shows(sos)) // nothing hides a call for help
}

@Test func similarReportsAreOneAndWhoeverIsMutedKnows() throws {
    var l = try live()
    #expect(l.rules == nil && l.mutes.isEmpty) // an older server sends neither
    try l.apply("pins", Data(#"[{"id":"a","type":"clue","status":"open","t":1,"same":1,"user_id":"u"},{"id":"b","type":"clue","status":"open","t":2,"same":0,"same_as":"a"}]"#.utf8))
    #expect(l.pins.map(\.id) == ["a"] && l.merged["a"]?.map(\.id) == ["b"] && l.report("b")?.id == "a" && l.report("x") == nil)
    try l.apply("mutes", Data(#"[{"user_id":"u","name":"A","chat":1000,"pins":0}]"#.utf8))
    #expect(l.muted("u", \.chat, at: 999) == 1000 && l.muted("u", \.chat, at: 1000) == nil && l.muted("u", \.pins, at: 1) == nil && l.muted("v", \.chat, at: 1) == nil)
    try l.apply("rules", Data(#"{"team":true,"slow":30,"reports":3,"pinned":{"id":"m","author":"A","text":"Hi","photo":null,"lat":null,"lng":null,"t":1}}"#.utf8))
    #expect(l.rules?.team == true && l.rules?.pinned?.text == "Hi")
}

@Test func aSignOfTheLegendSwitchesJustWhatItShows() {
    func after(_ own: [String: Bool], _ key: String) -> Layers { Layers(own: own.merging(Layers(own: own).tapped(key)) { $1 }) }
    #expect(!after([:], "zones").lit("zones") && after(["zones": false], "zones").lit("zones"))
    let less = after([:], "pins.clue")
    #expect(!less.lit("pins.clue") && less.lit("pins.camera") && less.lit("pins"))
    let one = after(["pins": false], "pins.clue") // the layer was off: only this kind comes back
    #expect(one.lit("pins.clue") && !one.lit("pins.camera") && one["pins:open"])
}

@Test func anAreaNarrowsTheMapAndTheLists() throws {
    var l = try live()
    try l.apply("pins", Data(#"[{"id":"in","type":"clue","status":"open","t":1,"lat":47.5,"lng":19.05},{"id":"out","type":"clue","status":"open","t":2,"lat":47.6,"lng":19.05},{"id":"nowhere","type":"clue","status":"open","t":3},{"id":"sos","type":"sos","status":"open","t":4,"lat":47.6,"lng":19.05}]"#.utf8))
    try l.apply("zones", Data(#"[{"id":"round","kind":"danger","name":"Z","polygon":[[47,19],[47,20],[48,20],[48,19]]},{"id":"far","kind":"danger","name":"F","polygon":[[46,19],[46,20],[46.5,20]]}]"#.utf8))
    let area = [[47.49, 19.04], [47.49, 19.06], [47.51, 19.06], [47.51, 19.04]], on = Layers(area: area)
    #expect(on.less && l.seen(on).pins.map(\.id) == ["in", "sos"]) // nothing hides a call for help
    #expect(Layers(own: ["pins": false], area: area, opened: "pins out").shows(l.pins[1].found) && !Layers(own: ["pins": false], opened: "pins out").shows(l.pins[0].found)) // what was opened is there
    #expect(l.seen(on).zones.map(\.id) == ["round"]) // it lies around the whole area
    #expect(l.seen(Layers(own: ["pins": false])).pins.map(\.id) == ["sos"] && l.seen(Layers()).pins.count == 4)
    #expect(l.seen(Layers(only: ["pins in"])).pins.count == 4 && l.seen(Layers(only: ["pins in", "pins out"])).pins.count == 3)
}
