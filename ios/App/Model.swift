import CoreLocation
import SearchCore
import SwiftUI

@MainActor @Observable final class Model {
    let server: HTTPServer
    private let walks: WalkStore, outbox: Outbox
    private let gps = GPS()

    var me: Me?
    var terms = ""
    var list: [Summary] = []
    var loaded = false
    var found: Int? // people found so far, on the whole site
    /// Whether the server can reach iPhones, and whether this one is signed up.
    private(set) var canPush = false
    private(set) var pushOn = UserDefaults.standard.bool(forKey: "push") { didSet { UserDefaults.standard.set(pushOn, forKey: "push") } }
    private var pushedFor: String?
    private var visible = false
    var live: Live?
    var caseId: String?
    var online = true
    /// Why the server can’t be reached, in the words of the phone.
    private(set) var trouble: String?
    var toast: String?
    var asking: Ask?
    var panel = false // a search shows its panel as a sheet, so everything else has to open from that
    /// An invitation that waits until the person has a name or an account.
    private var invitation: String?

    // recording
    private(set) var walk: Walk?
    private(set) var meters = 0.0
    private(set) var position: Fix?
    private(set) var gap = 0
    private(set) var waiting = 0
    private(set) var unsent = 0
    var gpsProblem: String?
    private var recorder: Recorder?
    /// Searches whose team may send this person somewhere, and so sees roughly where they are. Remembered, because it goes on until it is turned off.
    private(set) var ready = Set(UserDefaults.standard.stringArray(forKey: "duty") ?? []) { didSet { UserDefaults.standard.set(Array(ready), forKey: "duty") } }
    /// Where they said yes and are on the way: the request of each search. That team sees exactly where they are until they are done.
    private(set) var way = UserDefaults.standard.dictionary(forKey: "way") as? [String: String] ?? [:] { didSet { UserDefaults.standard.set(way, forKey: "way") } }
    var duty: Set<String> { ready.union(way.keys) }
    private struct Told { let fix: Fix, exact: Bool, at: Double; var pace: Double }
    private var told: [String: Told] = [:]
    private var measuring = false
    private var telling = false
    private var lastUpload = 0.0
    private var stream: Task<Void, Never>?

    enum Ask: Identifiable { case join, terms, register, reset(String); var id: String { "\(self)" } }
    var layers = UserDefaults.standard.data(forKey: "layers").flatMap { try? JSONDecoder().decode(Layers.self, from: $0) } ?? Layers() {
        didSet { UserDefaults.standard.set(try? JSONEncoder().encode(layers), forKey: "layers") }
    }
    var mail = false
    /// The notification centre. `unread` is also the number on the bell.
    private(set) var notices: [Notice] = []
    private(set) var talks: [Talk] = []
    private(set) var unread = Notices.Unread()
    /// What to open once the search is there: a conversation or a report, from a notification or from the centre.
    enum Wish: Equatable { case talk(String), pin(String) }
    var wish: Wish?
    /// The conversation on the screen. What arrives in it needs no banner.
    var talking: String?
    /// Alarms this person has put away.
    var muted: Set<String> = []
    var joined: Bool { me?.id != nil }

    init() {
        let text = Bundle.main.object(forInfoDictionaryKey: "ServerURL") as? String ?? ""
        server = HTTPServer(base: URL(string: text) ?? URL(string: "http://localhost:8480")!, userAgent: "SearchTogether (\(UIDevice.current.model))")
        let dir = URL.applicationSupportDirectory
        do {
            walks = try WalkStore(dir: dir.appending(path: "walks"))
            outbox = try Outbox(dir: dir.appending(path: "outbox"))
        } catch { fatalError("No writable storage: \(error)") }
        gps.problem = { [weak self] text, blocked in if let self, walk != nil || (blocked && !duty.isEmpty) { gpsProblem = text } }
        Push.answer = { [weak self] in await self?.answer(case: $0, order: $1, $2) }
        Push.reply = { [weak self] in await self?.write($2, to: $1, in: $0) }
        Push.quiet = { [weak self] with in self?.visible == true && self?.talking == with }
        Task { // one consumer, so the points stay in order
            for await p in gps.fixes { await self.take(p) }
        }
        Task {
            await resumeWalk()
            while true { await sync(); await tellTeam(); if !online, caseId == nil, visible { await refresh() }; try? await Task.sleep(for: .seconds(8)) }
        }
    }

    // MARK: server

    func say(_ e: any Error) {
        guard let e = e as? APIError else { toast = t("Server error"); return }
        if e.code == 428 { asking = .terms; return }
        if e.code == 401 { asking = .join; return }
        toast = t(e.message, e.params.mapValues { t($0) })
    }
    /// Runs something the user asked for and shows what went wrong. Returns whether it worked.
    @discardableResult func attempt(_ work: () async throws -> Void) async -> Bool {
        do { try await work(); return true } catch { say(error); return false }
    }

    func refresh() async {
        do {
            let c: Config = try await server.get("/api/config")
            (terms, mail, found) = (c.terms, c.mail == true, c.found)
            me = try await server.get("/api/me")
            list = try await server.get("/api/overview")
            (online, trouble) = (true, nil)
            if joined, me?.terms == false, asking == nil, walk == nil { asking = .terms } // nothing would be accepted from them until then
            canPush = c.push?.ios == true
            await readNotices()
            Task { await askPush(); await renewPush() }
        } catch { (online, trouble) = (false, (error as? APIError).map { $0.params["why"] ?? t($0.message, $0.params) }) }
        loaded = true
    }
    func readNotices() async {
        guard joined else { (notices, talks, unread) = ([], [], .init()); return }
        guard let n: Notices = try? await server.get("/api/me/notices?lang=\(Texts.hungarian ? "hu" : "en")") else { return } // an older server has none
        (notices, talks, unread) = (n.notices, n.talks ?? [], n.unread)
    }
    /// They stay marked as new on the screen until the list is opened again.
    func sawNotices() async {
        guard unread.notices > 0, let t = notices.map(\.t).max() else { return }
        unread.notices = 0
        _ = try? await server.post("/api/me/notices/read", ["until": t])
    }
    /// `with`: a private conversation, or `chat` or `staff`.
    func saw(_ with: String, until t: Double) async {
        guard let id = caseId, joined, t > live?.read[with] ?? 0 else { return }
        live?.seen(with, t)
        _ = try? await server.post("/api/cases/\(id)/read", ["with": with, "t": t])
        await readNotices()
    }
    /// A private message. It is on disk when this returns, with or without signal. A helper always writes to the team.
    func write(_ text: String, to with: String?, in id: String? = nil) async {
        await send("direct", with.map { ["text": text, "with": $0] } ?? ["text": text], in: id)
    }
    /// An answer to a request in the centre.
    func reply(_ n: Notice, _ status: String) async {
        guard let id = n.case, let order = n.order else { return }
        if let news = await answer(case: id, order: order, status == "accepted" && n.others ?? 0 > 0 ? "also" : status) { toast = news.text }
        await readNotices()
    }
    /// Asked once, right after the first start. Who says yes is signed up as soon as there is a profile.
    private func askPush() async {
        guard canPush, !UserDefaults.standard.bool(forKey: "pushAsked") else { return }
        UserDefaults.standard.set(true, forKey: "pushAsked")
        if await Push.allow() { pushOn = true }
    }
    /// Apple may change the address of the phone, so it is sent again after every start. And every new sign-in, registering too, ends the subscription of the old one.
    private func renewPush() async {
        guard pushOn, canPush, let id = me?.id else { return }
        struct Mine: Decodable { let on: Bool }
        if pushedFor == id, (try? await server.get("/api/me/push", as: Mine.self))?.on != false { return }
        _ = await turnPush(true, quietly: true)
    }
    func turnPush(_ on: Bool, quietly: Bool = false) async -> Bool {
        if !on {
            guard await attempt({ try await server.post("/api/me/push", method: "DELETE") }) else { return false }
            UIApplication.shared.unregisterForRemoteNotifications()
            pushOn = false
            return true
        }
        guard let token = await Push.register() else {
            if !quietly { toast = await Push.blocked() ? t("Notifications are blocked. Allow them in the settings of your phone or browser.") : t("Can’t reach the server") }
            return false
        }
        #if DEBUG
        let sandbox = true
        #else
        let sandbox = false
        #endif
        do { try await server.post("/api/me/push", ["kind": "ios", "address": token, "sandbox": sandbox, "lang": Texts.hungarian ? "hu" : "en"]) } catch { if !quietly { say(error) }; return false }
        (pushOn, pushedFor) = (true, me?.id)
        return true
    }
    func join(name: String, anonymous: Bool, phone: String) async -> Bool {
        let ok = await attempt { me = try server.decode(await server.post("/api/me", ["name": anonymous ? "" : name, "anon": anonymous, "phone": phone, "terms": terms])) }
        if ok { continueInvitation(); Task { await renewPush() } }
        return ok
    }
    func acceptTerms() async -> Bool {
        let ok = await attempt {
            let c: Config = try await server.get("/api/config") // they may have changed while the app was open
            terms = c.terms
            me = try server.decode(await server.post("/api/me/terms", ["terms": terms]))
        }
        if ok { told = [:]; Task { await sync(); await tellTeam() } } // what has been waiting for this
        return ok
    }
    func account(_ path: String, _ body: [String: any Sendable]) async -> Bool {
        let ok = await attempt { me = try server.decode(await server.post(path, body.merging(["terms": terms]) { a, _ in a })) }
        if ok { await refresh(); continueInvitation() }
        if ok, let caseId { open(caseId) }
        return ok
    }
    func signOut() async {
        for id in duty { await stopTelling(id) } // nobody could turn it off afterwards
        await attempt { try await server.post("/api/logout") }
        leave()
    }
    func upload(_ photo: Data) async throws -> String {
        struct Made: Decodable { let photo: String }
        return (try server.decode(await server.send("POST", "/api/photos", photo)) as Made).photo
    }
    func deleteProfile(password: String) async -> Bool {
        let ok = await attempt { try await server.post("/api/me", ["password": password], method: "DELETE") }
        if ok { (ready, way) = ([], [:]); runGPS(); await refresh() }
        return ok
    }

    // MARK: one search

    func open(_ id: String) {
        stream?.cancel()
        if caseId != id { live = nil }
        caseId = id
        stream = Task { await follow(id) }
    }
    func leave() { stream?.cancel(); live = nil; caseId = nil; wish = nil; Task { await refresh() } }
    func active(_ on: Bool) {
        visible = on
        if !on { stream?.cancel(); return }
        Task { await refresh() }
        if let caseId { open(caseId) }
        runGPS(again: true) // what was accepted in a notification could not start it: the system allows that only while the app is open
    }
    func opened(_ url: URL) {
        let p = url.pathComponents.filter { $0 != "/" }, parts = url.scheme == "searchtogether" ? [url.host() ?? ""] + p : p
        guard parts.count == 2 else { return }
        if parts[0] == "s" {
            wish = URLComponents(url: url, resolvingAgainstBaseURL: false)?.queryItems?.first { $0.name == "with" }?.value.map { .talk($0) }
            open(parts[1])
        }
        if parts[0] == "join" { Task { await useLink(parts[1]) } }
    }
    /// A link that needs a yes, because it changes who this person is or what they may do.
    struct Offer { let code, title, text, button: String; var account = false }
    var offer: Offer?
    private func useLink(_ code: String) async {
        struct Link: Decodable { let kind: String, role, case_name: String? }
        invitation = nil
        await attempt {
            let link: Link = try await server.get("/api/links/\(code)")
            switch link.kind {
            case "reset": asking = .reset(code)
            case "device": if walk == nil { offer = Offer(code: code, title: t("Sign in on this device"), text: t("You’ll use the same profile that created the link."), button: t("Join")) }
            case "operator": offer = Offer(code: code, title: t("Invitation"), text: t("You will be an operator of this site, with access to every search."), button: t("Accept"), account: true)
            case "invite":
                let role = link.role == "trusted" ? "approved volunteer" : link.role == "family" ? "close relative" : link.role == "moderator" ? "moderator" : "admin"
                offer = Offer(code: code, title: t("Invitation"), text: t("You will be {role} in the search for {name}.", ["role": t(role), "name": link.case_name ?? ""]), button: t("Accept"), account: link.role != "trusted" && link.role != "family")
            default: await accept(code)
            }
        }
    }
    func accept(_ offer: Offer) {
        if offer.account, me?.email == nil, me?.admin != true { invitation = offer.code; asking = .register } else { Task { await accept(offer.code) } }
    }
    private func accept(_ code: String) async {
        struct Used: Decodable { let case_id: String? }
        invitation = nil
        do {
            let u: Used = try server.decode(await server.post("/api/links/\(code)"))
            await refresh()
            toast = t("You’re in")
            if let id = u.case_id { open(id) }
        } catch let e as APIError where e.code == 401 || (e.code == 403 && e.message == "Create an account first") {
            invitation = code
            asking = e.code == 401 ? .join : .register
        } catch { say(error) }
    }
    private func continueInvitation() { if let code = invitation { Task { await accept(code) } } }
    /// Accepts the address of a search or an invitation, as it was copied from a message.
    func use(_ text: String) -> Bool {
        guard let r = text.firstMatch(of: /\/(s|join)\/([\w-]+)/) else { return false }
        if r.1 == "s" { open(String(r.2)) } else { let code = String(r.2); Task { await useLink(code) } }
        return true
    }

    private func load(_ id: String) async throws -> Live {
        async let whole = server.send("GET", "/api/cases/\(id)", nil)
        async let cells = server.send("GET", "/api/cases/\(id)/cells", nil)
        async let people = server.send("GET", "/api/cases/\(id)/searchers", nil)
        return try await Live(whole: whole, cells: cells, searchers: people)
    }

    /// Connects first and loads after the first ping. Events wait in the stream meanwhile, so nothing is missed.
    private func follow(_ id: String) async {
        while !Task.isCancelled {
            var ready = false
            do {
                for try await (name, data) in server.events(id) {
                    if Task.isCancelled { return }
                    if !ready {
                        var l = try await load(id)
                        if Task.isCancelled { return }
                        await recolor(&l)
                        live = l; online = true; ready = true
                        await followDuty()
                    }
                    if name == "reload" { break }
                    if name == "alert" { UINotificationFeedbackGenerator().notificationOccurred(.warning) }
                    try live?.apply(name, data)
                    if ["offers", "needs", "case"].contains(name) { await followDuty() }
                    if ["direct", "read"].contains(name) { Task { await readNotices() } }
                    if name == "notice" { Task { try? await Task.sleep(for: .seconds(.random(in: 0...3))); await readNotices() } } // everybody gets it in the same moment
                }
            } catch let e as APIError where e.code == 404 {
                if walk?.caseId == id { try? await walks.finish(); stopped() } // no search, nothing to record for
                say(e); leave(); return
            } catch { online = false }
            if Task.isCancelled { return }
            if live == nil, let l = try? await load(id) { live = l } // the stream may be blocked where the rest works
            try? await Task.sleep(for: .seconds(Double.random(in: 2...6)))
        }
    }
    /// The strip of the current walk may not have reached the server yet.
    private func recolor(_ l: inout Live) async {
        guard let walk, walk.caseId == l.info.id else { return }
        l.cover(replay(walk.mode, await walks.points(of: walk)).cells)
    }
    private func replay(_ mode: Mode, _ points: [Fix]) -> (recorder: Recorder, cells: [Cell]) {
        var r = Recorder(mode: mode), cells: [Cell] = []
        for p in points { cells += r.take(p) ?? [] }
        return (r, cells)
    }

    /// Something an organiser does to the open search. The change comes back through the event stream.
    @discardableResult func act(_ method: String, _ path: String, _ body: [String: any Sendable] = [:]) async -> Bool {
        guard let caseId else { return false }
        Telemetry.used("team_" + (path.split(separator: "/").first ?? "details"))
        return await attempt { try await server.post("/api/cases/\(caseId)/\(path)", body, method: method) }
    }
    func change(_ kind: String, _ id: String, _ status: String) async {
        guard let caseId else { return }
        await attempt { try await server.post("/api/cases/\(caseId)/\(kind)/\(id)", ["status": status], method: "PATCH") }
    }
    /// Reports, messages and offers. They are on disk when this returns, with or without signal.
    func send(_ kind: String, _ body: [String: any Sendable], photo: Data? = nil, in other: String? = nil) async {
        guard let id = other ?? caseId else { return }
        Telemetry.used("send_" + kind)
        do { try await outbox.add("/api/cases/\(id)/\(kind)", body, photo: photo) } catch { say(error); return }
        await sync()
        guard unsent > 0 else { return }
        if let now: Me = try? await server.get("/api/me"), now.id != nil, now.terms == false { me = now; asking = .terms }
        else { toast = t("Saved. It will be sent when there is signal.") }
    }

    // MARK: recording

    func start(_ mode: Mode, people: Int) async {
        guard let caseId else { return }
        if let p = await gps.authorize() { gpsProblem = p; return }
        await attempt { walk = try await walks.start(caseId: caseId, mode: mode, people: people) }
        guard walk != nil else { return }
        (recorder, meters, gap, gpsProblem) = (Recorder(mode: mode), 0, 0, nil)
        runGPS()
        await sync()
    }
    func finish() async {
        Telemetry.used("walk")
        try? await walks.finish()
        stopped()
        await sync()
        toast = waiting > 0 ? t("Thank you! Your track is on your phone and uploads once there is signal.") : t("Thank you to everyone who helped.")
    }
    private func stopped() { (walk, recorder, gpsProblem) = (nil, nil, nil); runGPS() }
    /// The app was closed or the phone restarted during a walk: go on, and be honest about the gap.
    private func resumeWalk() async {
        defer { runGPS() }
        guard let w = await walks.current else { return }
        let points = await walks.points(of: w), last = points.last?.t ?? w.started
        gap = Int((nowMs() - last) / 60_000)
        if gap > 12 * 60 { try? await walks.finish(); return } // nobody walks on the next day without noticing
        let r = replay(w.mode, points).recorder
        (walk, recorder, meters) = (w, r, r.meters)
        if caseId == nil { open(w.caseId) }
    }
    private func take(_ p: Fix) async {
        guard walk != nil || !duty.isEmpty else { return }
        position = p
        gpsProblem = nil
        Task { await tellTeam() }
        guard walk != nil, var r = recorder else { return }
        guard let cells = r.take(p) else { return }
        do { try await walks.add(p) } catch { gpsProblem = t("Server error"); return } // not on disk, so it does not count
        recorder = r
        meters = r.meters
        if walk?.caseId == caseId { live?.cover(cells) }
        if nowMs() - lastUpload > 8000 { await sync() } // timers sleep in the background, new points do not
    }

    // MARK: available for the team

    /// The open search decides. The question for permission comes here, right after the person has turned it on or said yes.
    private func followDuty() async {
        guard let l = live else { return }
        let id = l.info.id, order = l.job.flatMap { $0.mine?.status == "accepted" ? $0.mine?.id : nil }, new = (l.duty != nil && !ready.contains(id)) || (order != nil && way[id] == nil)
        if l.duty == nil { if ready.contains(id) { ready.remove(id) } } else if !ready.contains(id) { ready.insert(id) }
        if way[id] != order { way[id] = order }
        if new || (gps.undecided && duty.contains(id)), let p = await gps.authorize(), gps.blocked { gpsProblem = p }
        runGPS()
    }
    /// Turned on or off by the person. Turning it off also takes back what they had accepted.
    @discardableResult func available(_ on: Bool, in id: String) async -> Bool {
        do { try await server.post("/api/cases/\(id)/available", ["on": on]) }
        catch let e as APIError where !on && e.code != nil && !e.temporary {} // the search or the offer is gone, so nobody sees it
        catch { say(error); return false }
        if !on { ready.remove(id); way[id] = nil; runGPS() }
        return true
    }
    private func stopTelling(_ id: String) async {
        if let order = way[id] { _ = try? await server.post("/api/cases/\(id)/orders/\(order)", ["status": "declined"], method: "PATCH") }
        if ready.contains(id) { await available(false, in: id) }
    }
    /// The answer given in a notification, without opening the app. Returns what the person has to know, if anything.
    private func answer(case id: String, order: String, _ status: String) async -> (title: String, text: String)? {
        do {
            try await server.post("/api/cases/\(id)/orders/\(order)", ["status": status], method: "PATCH")
            if status == "accepted" || status == "also" { way[id] = order } else if way[id] == order { way[id] = nil }
            let runs = gps.care != nil
            runGPS()
            return way[id] == order && !runs && !visible ? (t("On your way"), t("Open the app, so that the team sees where you are on the way.")) : nil
        } catch let e as APIError where e.code == 409 { return nil // somebody was faster, and the next notification asks about that
        } catch {
            guard let e = error as? APIError else { return (t("Server error"), "") }
            return (t("Your answer was not sent"), t(e.message, e.params.mapValues { t($0) }))
        }
    }
    /// Exact while walking, good while on the way, and rough and easy on the battery while waiting.
    private func runGPS(again: Bool = false) {
        let need: GPS.Care? = walk != nil ? .walk : !way.isEmpty || (measuring && !ready.isEmpty) ? .way : ready.isEmpty ? nil : .wait
        guard again || need != gps.care else { return }
        gps.run(need)
        if need == nil { (position, gpsProblem, told) = (nil, nil, [:]) }
    }
    /// Close enough to stand in a report or a message. Whoever only waits is known just roughly.
    var place: Fix? { position.flatMap { $0.acc <= 200 && nowMs() - $0.t < 120_000 ? $0 : nil } }
    /// Asks the phone for the exact place once, for a report. nil: it is not known, so the person has to show it on the map.
    func measure() async -> Fix? {
        if let place { return place }
        guard !duty.isEmpty else { return nil }
        measuring = true
        runGPS()
        defer { measuring = false; runGPS() }
        for _ in 0..<60 where !Task.isCancelled { try? await Task.sleep(for: .seconds(0.25)); if let place { return place } }
        return nil
    }
    /// Only the newest place, and nothing is kept for later: an old one would be of no use to the team. Who only waits tells it seldom, and rounded.
    private func tellTeam() async {
        guard let p = position, !telling else { return }
        telling = true
        defer { telling = false }
        struct Answer: Decodable { let every: Double? }
        for id in duty where id != walk?.caseId { // the points of a walk tell the same
            let exact = way[id] != nil, last = told[id].flatMap { $0.exact == exact ? $0 : nil }
            if exact, p.acc >= 1000, !gps.rough { continue } // a better one is coming
            if let last, nowMs() - last.at < last.pace || (exact && nowMs() - last.at < 60_000 && Geo.distance(last.fix, p) < 30) { continue } // who stands still says so once a minute
            told[id] = Told(fix: p, exact: exact, at: nowMs(), pace: exact ? 15_000 : 60_000)
            do {
                let a: Answer = try server.decode(await server.post("/api/cases/\(id)/here", exact ? ["lat": p.lat, "lng": p.lng] : ["lat": roughly(p.lat), "lng": roughly(p.lng)]))
                guard let every = a.every, exact == (way[id] != nil) else { continue }
                told[id]?.pace = every
                if exact != (every < 60_000) { await askWay(id) } // they answered on another device
            } catch let e as APIError where !e.temporary { ready.remove(id); way[id] = nil; runGPS(); toast = t(e.message, e.params) } catch {}
        }
    }
    private func askWay(_ id: String) async {
        struct Whole: Decodable { let needs: [Need]? }
        guard let w: Whole = try? await server.get("/api/cases/\(id)") else { return }
        way[id] = w.needs?.first { $0.mine?.status == "accepted" }?.mine?.id
        runGPS()
    }
    private func sync() async {
        if await nowMs() - lastUpload >= walks.every - 2000 {
            lastUpload = nowMs()
            UIDevice.current.isBatteryMonitoringEnabled = true
            let level = UIDevice.current.batteryLevel
            if case .rejected(let why) = await walks.upload(to: server, battery: level < 0 ? nil : Int(level * 100)) {
                if await walks.current == nil, walk != nil { stopped() }
                toast = t("Tracking stopped: {error}", ["error": t(why)])
            }
        }
        for e in await outbox.flush(to: server) { toast = t("A saved report could not be sent: {error}", ["error": t(e)]) }
        waiting = await walks.waiting()
        unsent = await outbox.count
    }
}

/// Location runs only during a walk, and while the person lets the team send them. "While using" is enough: started in the foreground, it goes on when the
/// screen is locked, and the system shows the blue indicator.
@MainActor final class GPS: NSObject, @preconcurrency CLLocationManagerDelegate {
    private let manager = CLLocationManager()
    private let out: AsyncStream<Fix>.Continuation
    let fixes: AsyncStream<Fix>
    var problem: (_ text: String, _ blocked: Bool) -> Void = { _, _ in }
    enum Care { case walk, way, wait }
    private(set) var care: Care?
    private var decided: CheckedContinuation<Void, Never>?

    override init() {
        (fixes, out) = AsyncStream.makeStream()
        super.init()
        manager.delegate = self
        manager.activityType = .fitness
        manager.pausesLocationUpdatesAutomatically = false
    }
    var undecided: Bool { manager.authorizationStatus == .notDetermined }
    var blocked: Bool { [.denied, .restricted].contains(manager.authorizationStatus) }
    /// The person lets this app know only roughly where they are. That is enough for waiting, but not for recording a walk.
    var rough: Bool { manager.accuracyAuthorization == .reducedAccuracy }
    /// nil when everything is fine, otherwise what is wrong.
    func authorize() async -> String? {
        if manager.authorizationStatus == .notDetermined {
            await withCheckedContinuation { decided = $0; manager.requestWhenInUseAuthorization() }
        }
        guard [.authorizedWhenInUse, .authorizedAlways].contains(manager.authorizationStatus) else { return t("Location access is blocked. Allow it in Settings.") }
        return !rough ? nil : t("Precise location is off, so covered ground can’t be recorded. Turn it on in Settings.")
    }
    func run(_ care: Care?) {
        self.care = care
        guard let care else { manager.stopUpdatingLocation(); manager.allowsBackgroundLocationUpdates = false; return }
        manager.desiredAccuracy = switch care { case .walk: kCLLocationAccuracyBest; case .way: kCLLocationAccuracyNearestTenMeters; case .wait: kCLLocationAccuracyKilometer }
        manager.allowsBackgroundLocationUpdates = true
        manager.showsBackgroundLocationIndicator = true
        manager.startUpdatingLocation()
    }

    func locationManagerDidChangeAuthorization(_ m: CLLocationManager) {
        guard m.authorizationStatus != .notDetermined else { return }
        decided?.resume()
        decided = nil
        if [.denied, .restricted].contains(m.authorizationStatus) { problem(t("Location access is blocked. Allow it in Settings."), true) }
    }
    func locationManager(_ m: CLLocationManager, didUpdateLocations list: [CLLocation]) {
        for l in list where l.horizontalAccuracy >= 0 {
            out.yield(Fix(lat: l.coordinate.latitude, lng: l.coordinate.longitude, acc: l.horizontalAccuracy.rounded(), t: (l.timestamp.timeIntervalSince1970 * 1000).rounded()))
        }
    }
    func locationManager(_ m: CLLocationManager, didFailWithError error: any Error) {
        let blocked = (error as? CLError)?.code == .denied
        problem(blocked ? t("Location access is blocked. Allow it in Settings.") : t("No GPS signal. Move out under the open sky."), blocked)
    }
}
