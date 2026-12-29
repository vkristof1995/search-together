import CoreLocation
import SearchCore
import SwiftUI

@MainActor @Observable final class Model {
    let server: HTTPServer
    private let walks: WalkStore, outbox: Outbox
    /// Pictures and videos of reports that have arrived, or are waiting in one of the others. Nothing waits for them.
    private let films: Outbox
    /// Calls for help and finds. They must not wait behind a long walk or a big photo on a weak signal.
    private let urgent: Outbox
    private let gps = GPS()

    var me: Me? {
        didSet {
            let past = UserDefaults.standard.string(forKey: "who")
            UserDefaults.standard.set(me?.id, forKey: "who")
            if let past, past != me?.id { shelf.clear() } // what one person was allowed to see is not for the next one
        }
    }
    /// What was loaded once, for when there is no signal.
    let shelf: Shelf
    /// When the server last said how things are, if what is on the screen may be older than that.
    private(set) var savedAt: Double?
    @ObservationIgnored private var heard: Double?
    /// The list, the profile and the notices come from this start of the app, not from an earlier one.
    private var fresh = false
    /// The profile this phone used last. Known without signal too.
    private var who: String? { me == nil ? UserDefaults.standard.string(forKey: "who") : me?.id }
    var known: Bool { who != nil }
    var terms = ""
    var list: [Summary] = []
    var loaded = false
    var traits: [Trait] = [] // chips for the missing person
    var sources: [Trait] = []
    var found: Int? // people found so far, on the whole site
    /// Whether the server can reach iPhones, and whether this one is signed up.
    private(set) var canPush = false
    private(set) var pushOn = UserDefaults.standard.bool(forKey: "push") { didSet { UserDefaults.standard.set(pushOn, forKey: "push") } }
    private var pushedFor: String?
    private var visible = false
    var live: Live? { didSet { if let quick { only = Set(found(quick).map(\.key)) } } }
    var caseId: String?
    var online = true { didSet { if online != oldValue { look() } } }
    /// No map can be loaded here either, so the saved one is shown.
    private(set) var blind = false
    private var looker: Task<Void, Never>?
    private func look() {
        looker?.cancel()
        if online { blind = false; return }
        looker = Task { while !Task.isCancelled { let there = await SavedMap.reachable(); if Task.isCancelled { return }; blind = !there; try? await Task.sleep(for: .seconds(20)) } }
    }
    /// Why the server can’t be reached, in the words of the phone.
    private(set) var trouble: String?
    var toast: String?
    var asking: Ask?
    var panel = false // a search shows its panel as a sheet, so everything else has to open from that
    /// Something lies over the search, or is just moving: a question has to wait.
    var covered = false
    /// An invitation that waits until the person has a name or an account.
    private var invitation: String?

    // recording
    private(set) var walk: Walk?
    private(set) var meters = 0.0
    private(set) var position: Fix?
    private(set) var gap = 0
    private(set) var waiting = 0
    private(set) var unsent = 0
    /// A call for help, or a find, that nobody has received yet.
    private(set) var unheard = false
    /// It will not go out by itself any more.
    private(set) var stuck = false
    /// Who has to sign in, or join, so that it goes: `join` when anybody will do.
    private(set) var asleep: Ask?
    /// Something of somebody who is signed out now is still on this phone.
    private(set) var left = false
    /// The request this person has just finished or given back.
    var ended: String?
    var gpsProblem: String?
    private(set) var recorder: Recorder?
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
    /// The battery has to last: during a walk the position is measured, drawn and sent less often.
    private(set) var saving = false
    /// What the person has chosen for this walk. nil: the phone decides, when it runs low or saves power itself.
    private var choice = UserDefaults.standard.object(forKey: "saving") as? Bool { didSet { UserDefaults.standard.set(choice, forKey: "saving") } }
    func save(_ on: Bool) { choice = on; power() }
    private func power() {
        let d = UIDevice.current; d.isBatteryMonitoringEnabled = true
        let low = ProcessInfo.processInfo.isLowPowerModeEnabled || (d.batteryState == .unplugged && d.batteryLevel >= 0 && d.batteryLevel <= 0.2)
        let now = walk != nil && (choice ?? low)
        if now != saving { saving = now; runGPS(again: true) }
    }
    private var stream: Task<Void, Never>?

    enum Ask: Identifiable { case join, terms, register, start, signIn, reset(String); var id: String { "\(self)" } }
    /// Markers close together as one with their number. Everybody as they like it.
    var grouped = UserDefaults.standard.bool(forKey: "together") { didSet { UserDefaults.standard.set(grouped, forKey: "together") } }
    /// What this person chose to see, search by search. The rest is up to the team, then to the app.
    private var chosen = UserDefaults.standard.dictionary(forKey: "chosenLayers") as? [String: [String: Bool]] ?? [:] {
        didSet { UserDefaults.standard.set(chosen, forKey: "chosenLayers") }
    }
    var layers: Layers { Layers(team: live?.info.layers ?? [:], own: chosen[caseId ?? ""] ?? [:], only: only ?? (area == nil ? focus : nil), area: area, opened: opened) }
    /// Somebody at a big screen coordinates, so the team is only spared on a phone.
    var focus: Set<String>? { guard let live, live.taken != whole, !live.staff || panel else { return nil }; return live.focus }
    var briefs: Bool { live?.briefs == true && walk == nil && focus == nil }
    /// The task for which somebody wants to see everything all the same.
    var whole: String?
    /// Only these are on the map, until this person wants the rest back.
    var only: Set<String>? { didSet { if only == nil { quick = nil } } }
    /// The ready-made filter behind `only`: it follows what happens.
    var quick: Quick?
    func found(_ q: Quick) -> [Found] { live?.quick(q, me: (place ?? lastPlace).map { ($0.lat, $0.lng) }, now: nowMs()) ?? [] }
    /// Only what is in this outline is on the map and in the lists.
    var area: [[Double]]?
    /// What was opened last stays on the map, whatever the filter says.
    var opened: String?
    func showAll() { if focus != nil { (whole, only, area) = (live?.taken, nil, nil); return }; (only, area) = (nil, nil); chosen[caseId ?? ""] = Dictionary(Layers.all.map { ($0.0, true) }, uniquingKeysWith: { a, _ in a }) }
    func show(_ layer: String, _ on: Bool) { only = nil; chosen[caseId ?? "", default: [:]][layer] = on }
    /// The zones this phone stands in, so that each warns once when it is entered.
    private var within: Set<String> = []
    private func warn(_ p: Fix) {
        guard let live, p.acc <= 100 else { return }
        let now = live.zones.filter { $0.warns && $0.has(p.lat, p.lng) }
        for z in now where !within.contains(z.id) {
            let title = "\(t(ZoneLook.of(z.kind).label)): \(z.name)", text = [z.note ?? "", z.kind == "danger" ? t("Take care, or go round it.") : t("Please leave this place.")].filter { !$0.isEmpty }.joined(separator: " ")
            UINotificationFeedbackGenerator().notificationOccurred(.warning)
            toast = "\(title). \(text)"
            guard UIApplication.shared.applicationState != .active else { continue }
            let c = UNMutableNotificationContent()
            (c.title, c.body, c.sound) = (title, text, .default)
            c.userInfo = ["url": "/s/\(live.info.id)?about=zone.\(z.id)"]
            UNUserNotificationCenter.current().add(UNNotificationRequest(identifier: "zone \(z.id)", content: c, trigger: nil))
        }
        within = Set(now.map(\.id))
    }
    var mail = false
    /// The notification centre. `unread` is also the number on the bell.
    private(set) var notices: [Notice] = []
    private(set) var talks: [Talk] = []
    private(set) var unread = Notices.Unread()
    /// What to open once the search is there: a conversation or a report, from a notification or from the centre.
    enum Wish: Equatable { case talk(String), about(About) }
    var wish: Wish?
    /// Whoever has just started to search is asked once in each search whether they offer other help too.
    var volunteer = false
    /// The conversation on the screen. What arrives in it needs no banner.
    var talking: String?
    /// The form for a new search is open.
    var starting = false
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
            films = try Outbox(dir: dir.appending(path: "files"))
            urgent = try Outbox(dir: dir.appending(path: "urgent"), calls: true)
            shelf = try Shelf(dir: dir.appending(path: "shelf"))
        } catch { fatalError("No writable storage: \(error)") }
        if let c: Config = kept("config") { (terms, mail, found) = (c.terms, c.mail == true, c.found); (traits, sources) = (c.traits ?? [], c.sources ?? []) }
        if let m: Me = kept("me"), m.id == who {
            me = m
            if let l: [Summary] = kept("overview") { (list, loaded) = (l, true) }
            if let n: Notices = kept("notices") { (notices, talks, unread) = (n.notices, n.talks ?? [], n.unread) }
        }
        Task.detached { [shelf] in shelf.prune() }
        gps.problem = { [weak self] text, blocked in if let self, walk != nil || (blocked && !duty.isEmpty) { gpsProblem = text } }
        Push.answer = { [weak self] in await self?.answer(case: $0, order: $1, $2) }
        Push.reply = { [weak self] in await self?.write($2, to: $1, in: $0) }
        Push.quiet = { [weak self] with in self?.visible == true && self?.talking == with }
        Task { // one consumer, so the points stay in order
            for await p in gps.fixes { await self.take(p) }
        }
        Task { while true { await call(); try? await Task.sleep(for: .seconds(5)) } }
        Task {
            await resumeWalk()
            while true { power(); await sync(); await tellTeam(); if visible, !fresh || (!online && caseId == nil) { await refresh() }; try? await Task.sleep(for: .seconds(8)) }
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
        if await !refreshed(last: false) { try? await Task.sleep(for: .seconds(1.5)); _ = await refreshed(last: true) } // one request that got stuck is no outage
        loaded = true
    }
    private func refreshed(last: Bool) async -> Bool {
        do {
            let c: Config = try await fetch("/api/config", as: "config")
            (terms, mail, found) = (c.terms, c.mail == true, c.found); (traits, sources) = (c.traits ?? [], c.sources ?? [])
            let now = try await server.send("GET", "/api/me", nil)
            me = try server.decode(now); shelf.put("me", now) // in this order: another profile empties the shelf
            list = try await fetch("/api/overview", as: "overview")
            (online, trouble, fresh) = (true, nil, true)
            let closed = list.filter { $0.status != "active" && $0.id != caseId }.map(\.id)
            Task.detached { [shelf] in for id in closed where shelf.search(id)?.live.info.status == "active" { shelf.forget(id) } } // it holds what is deleted when a search closes
            if joined, me?.terms == false, asking == nil, walk == nil { asking = .terms } // nothing would be accepted from them until then
            canPush = c.push?.ios == true
            await readNotices()
            Task { await askPush(); await renewPush(); await checkNear() }
            return true
        } catch { if last { (online, trouble) = (false, (error as? APIError).map { $0.params["why"] ?? t($0.message, $0.params) }) }; return false }
    }
    private func fetch<T: Decodable>(_ path: String, as key: String) async throws -> T {
        let d = try await server.send("GET", path, nil), value: T = try server.decode(d)
        shelf.put(key, d)
        return value
    }
    private func kept<T: Decodable>(_ key: String) -> T? { shelf.get(key).flatMap { try? server.decode($0) } }
    /// The newest there is: from the server, or without signal what it said last, if that is not too old.
    func read<T: Decodable>(_ path: String, hours: Double = 24 * 30) async throws -> T {
        do { return try await fetch(path, as: path) } catch let e as APIError where e.code == nil {
            guard let at = shelf.at(path), nowMs() - at < hours * 3_600_000, let old: T = kept(path) else { throw e }
            return old
        }
    }
    /// A picture never changes under the same name.
    func photo(_ name: String) async -> Data? {
        let key = "photos/\(name)"
        if let d = await Task.detached(operation: { [shelf] in shelf.get(key) }).value { return d }
        guard let d = try? await server.send("GET", "/\(key)", nil) else { return nil }
        shelf.put(key, d)
        return d
    }
    func readNotices() async {
        guard joined else { (notices, talks, unread) = ([], [], .init()); return }
        guard let n: Notices = try? await fetch("/api/me/notices?lang=\(Texts.hungarian ? "hu" : "en")", as: "notices") else { return } // an older server has none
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
        if ok { continueInvitation(); Task { await call(); await renewPush() } }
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
        if path == "/api/login", joined, await busy() { return false }
        let ok = await attempt { me = try server.decode(await server.post(path, body.merging(["terms": terms]) { a, _ in a })) }
        if ok { await refresh(); continueInvitation(); Task { await call(); await sync() } }
        if ok, let caseId { open(caseId) }
        return ok
    }
    /// What waits on this phone belongs to the profile used until now.
    private func busy() async -> Bool {
        if walk == nil { let n = await (walks.waiting(who), outbox.count(who), urgent.count(who), films.count(who)); if n.0 + n.1 + n.2 + n.3 == 0 { return false } }
        toast = t("Finish your search and wait until it is uploaded.")
        return true
    }
    func signOut() async {
        if await busy() { return }
        for id in duty { await stopTelling(id) } // nobody could turn it off afterwards
        if await attempt({ try await server.post("/api/logout") }) { shelf.clear() }
        leave()
    }
    func upload(_ photo: Data) async throws -> String {
        struct Made: Decodable { let photo: String }
        return (try server.decode(await server.send("POST", "/api/photos", photo)) as Made).photo
    }
    func deleteProfile(password: String) async -> Bool {
        if await busy() { return false }
        let ok = await attempt { try await server.post("/api/me", ["password": password], method: "DELETE") }
        if ok { shelf.clear(); (ready, way) = ([], [:]); runGPS(); await refresh() }
        return ok
    }

    // MARK: one search

    func open(_ id: String) {
        stream?.cancel()
        if caseId != id { (only, area, opened) = (nil, nil, nil); (live, savedAt, heard) = (nil, nil, nil) }
        caseId = id
        stream = Task {
            if live == nil, let old = await Task.detached(operation: { [shelf] in shelf.search(id) }).value, !Task.isCancelled {
                var l = old.live
                await recolor(&l)
                (live, savedAt, heard) = (l, old.at, old.at)
            }
            await follow(id)
        }
    }
    func leave() { stream?.cancel(); live = nil; savedAt = nil; heard = nil; caseId = nil; wish = nil; Task { await refresh() } }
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
            let asked = URLComponents(url: url, resolvingAgainstBaseURL: false)?.queryItems
            func of(_ name: String) -> String? { asked?.first { $0.name == name }?.value }
            if visit(parts[1]) { wish = of("with").map { .talk($0) } ?? of("about").flatMap { About($0) }.map { .about($0) } }
        }
        if parts[0] == "join" { Task { await useLink(parts[1]) } }
    }
    /// Whoever is out searching stays in their own search, so that they find the way back and their calls for help reach the right team.
    @discardableResult func visit(_ id: String) -> Bool {
        if walk == nil || walk?.caseId == id { open(id); return true }
        toast = t("You are still searching for {name}.", ["name": live?.info.id == walk?.caseId ? live?.info.name ?? t("somebody") : t("somebody")])
        return false
    }
    /// A link that needs a yes, because it changes who this person is or what they may do.
    struct Offer { let code, title, text, button: String; var account = false }
    var offer: Offer?
    /// Asks once whether to tell when help is needed around here.
    var askingNear = false
    private func useLink(_ code: String) async {
        struct Link: Decodable { let kind: String, role, case_name: String? }
        invitation = nil
        await attempt {
            let link: Link = try await server.get("/api/links/\(code)")
            switch link.kind {
            case "reset": if await !busy() { asking = .reset(code) }
            case "device": if await !busy() { offer = Offer(code: code, title: t("Sign in on this device"), text: t("You’ll use the same profile that created the link."), button: t("Join")) }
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
            if let id = u.case_id { visit(id) }
        } catch let e as APIError where e.code == 401 || (e.code == 403 && e.message == "Create an account first") {
            invitation = code
            asking = e.code == 401 ? .join : .register
        } catch { say(error) }
    }
    private func continueInvitation() { if let code = invitation { Task { await accept(code) } } }
    /// Accepts the address of a search or an invitation, as it was copied from a message.
    func use(_ text: String) -> Bool {
        guard let r = text.firstMatch(of: /\/(s|join)\/([\w-]+)/) else { return false }
        if r.1 == "s" { visit(String(r.2)) } else { let code = String(r.2); Task { await useLink(code) } }
        return true
    }

    /// Of the server. Asked until it is ours: the server may be newer, or older, than this app.
    private var grid: Double?
    private func load(_ id: String) async throws -> Live {
        if grid != Geo.grid { grid = (try await server.get("/api/config") as Config).grid }
        async let whole = server.send("GET", "/api/cases/\(id)", nil)
        async let cells = server.send("GET", "/api/cases/\(id)/cells", nil)
        async let people = server.send("GET", "/api/cases/\(id)/searchers", nil)
        let (a, b, c) = try await (whole, cells, people)
        let l = try Live(whole: a, cells: b, searchers: c, grid: grid)
        shelf.keep(id, whole: a, cells: b, searchers: c, grid: grid)
        let photos = [l.info.photo] + (l.info.facts ?? []).map(\.photo) + l.pins.suffix(60).flatMap(\.media).filter { !$0.hasSuffix(".mp4") } + l.messages.suffix(60).map(\.photo)
        Task { for p in photos { if let p { _ = await photo(p) } } } // so that they can be opened out there too
        SavedMap.save(l.info.seen_lat, l.info.seen_lng)
        return l
    }

    /// Connects first and loads after the first ping. Events wait in the stream meanwhile, so nothing is missed.
    private func follow(_ id: String) async {
        var tries = 0.0
        while !Task.isCancelled {
            var ready = false
            do {
                for try await (name, data) in server.events(id) {
                    if Task.isCancelled { return }
                    if !ready {
                        var l = try await load(id)
                        if Task.isCancelled { return }
                        await recolor(&l)
                        live = l; online = true; ready = true; tries = 0; savedAt = nil
                        await followDuty()
                        await over(id)
                    }
                    heard = nowMs()
                    if name == "reload" || !shelf.note(id, name, data) { break }
                    if name == "alert" { UINotificationFeedbackGenerator().notificationOccurred(.warning) }
                    let going = live?.job?.mine
                    try live?.apply(name, data)
                    // Whoever is on the way has to hear that they can turn round, unless they said so themselves.
                    if name == "needs", let going, going.status == "accepted", !going.checking, going.id != ended, live?.needs.contains(where: { $0.mine?.id == going.id && $0.mine?.status == "accepted" }) != true {
                        toast = t("The team called it off. You are not needed there any more.")
                    }
                    if ["offers", "needs", "case"].contains(name) { await followDuty() }
                    if name == "case" { await over(id) }
                    if ["direct", "read"].contains(name) { Task { await readNotices() } }
                    if name == "notice" { Task { try? await Task.sleep(for: .seconds(.random(in: 0...3))); await readNotices() } } // everybody gets it in the same moment
                }
            } catch let e as APIError where e.code == 404 {
                if walk?.caseId == id { try? await walks.finish(); stopped() } // no search, nothing to record for
                shelf.forget(id); say(e); leave(); return
            } catch {
                // Some networks cut or block the stream while everything else works. Only if that fails too, the server can’t be reached.
                if Task.isCancelled { return }
                do { let l = try await load(id); if Task.isCancelled { return }; live = l; online = true; savedAt = nil; heard = nowMs() }
                catch { if Task.isCancelled { return }; online = false; savedAt = heard }
            }
            if Task.isCancelled { return }
            // After an outage thousands of phones come back at once, so each waits a little longer every time, and none at the same moment.
            try? await Task.sleep(for: .seconds(Double.random(in: 2...min(30, 6 * pow(2, tries)))))
            tries = min(tries + 1, 3)
        }
    }
    /// The search has ended, and with it the walk. What is still on the phone goes up later.
    private func over(_ id: String) async {
        guard walk?.caseId == id, let live, live.info.id == id, live.info.status != "active" else { return }
        try? await walks.finish()
        stopped()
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
        return await attempt { try await server.post("/api/cases/\(caseId)/\(path)", body, method: method) }
    }
    func change(_ kind: String, _ id: String, _ status: String) async {
        guard let caseId else { return }
        await attempt { try await server.post("/api/cases/\(caseId)/\(kind)/\(id)", ["status": status], method: "PATCH") }
    }
    /// Reports, messages and offers. They are on disk when this returns, with or without signal.
    func send(_ kind: String, _ body: [String: any Sendable], photo: Data? = nil, files: [Data] = [], in other: String? = nil) async {
        let now = kind == "pins" && ["sos", "found"].contains(body["type"] as? String)
        guard let id = other ?? (now ? walk?.caseId : nil) ?? caseId else { return }
        do {
            var body = body
            if !files.isEmpty { body["files"] = files.count }
            let key = try await (now ? urgent : outbox).add("/api/cases/\(id)/\(kind)", body, photo: photo, user: who)
            for f in files { try await films.add("/api/cases/\(id)/files", ["of": key], photo: f, user: who) }
        } catch { say(error); return }
        if now {
            Task { if await call() { toast = t("Sent, thank you") }; if !files.isEmpty { await sync() } }
            Task { try? await Task.sleep(for: .seconds(1.5)); await listen() } // says so while it is still trying
            return
        }
        await sync()
        guard await outbox.count(who) > 0 else { return }
        let me: Me? = try? await server.get("/api/me")
        if let me, me.id == nil { self.me = me; asking = .join }
        else if let me, me.terms == false { self.me = me; asking = .terms }
        else { toast = t("Saved. It will be sent when there is signal.") }
    }

    // MARK: recording

    func start(_ mode: Mode, people: Int) async {
        guard let caseId else { return }
        if let p = await gps.authorize() { gpsProblem = p; return }
        await attempt { walk = try await walks.start(caseId: caseId, mode: mode, people: people, user: who) }
        guard walk != nil else { return }
        (recorder, meters, gap, gpsProblem) = (Recorder(mode: mode), 0, 0, nil)
        runGPS()
        await sync()
        let key = "offer \(caseId)"
        guard let live, live.info.id == caseId, !live.staff, live.duty == nil, !live.offers.contains(where: { $0.mine }), !UserDefaults.standard.bool(forKey: key) else { return }
        try? await Task.sleep(for: .seconds(1)) // the page that started it has to close first
        guard walk != nil, self.caseId == caseId else { return }
        UserDefaults.standard.set(true, forKey: key)
        volunteer = true
    }
    func finish() async {
        try? await walks.finish()
        let n = Int(meters)
        stopped()
        await sync()
        toast = waiting > 0 ? t("Thank you! Your track is on your phone and uploads once there is signal.") : t("Thank you! You searched {n} meters.", ["n": n])
    }
    private func stopped() { (walk, recorder, gpsProblem, choice, saving) = (nil, nil, nil, nil, false); runGPS(again: true) }
    /// The app was closed or the phone restarted during a walk: go on, and be honest about the gap.
    private func resumeWalk() async {
        defer { runGPS() }
        guard let w = await walks.current else { return }
        let points = await walks.points(of: w), last = points.last?.t ?? w.started
        gap = Int((nowMs() - last) / 60_000)
        if gap > 12 * 60 { try? await walks.finish(); return } // nobody walks on the next day without noticing
        let r = replay(w.mode, points).recorder
        (walk, recorder, meters) = (w, r, r.meters)
        if caseId != w.caseId { open(w.caseId) } // a link may have opened another one in the meantime
    }
    private func take(_ p: Fix) async {
        guard walk != nil || !duty.isEmpty || measuring else { return }
        power()
        if saving, let walk, let last = position, p.t - last.t < walk.mode.pause * 1000 - 500, last.acc <= 40 || p.acc > 40 { return }
        position = p
        warn(p)
        gpsProblem = walk != nil && gps.rough ? t("Precise location is off, so covered ground can’t be recorded. Turn it on in Settings.") : nil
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
        if !on { ended = way[id] ?? ended; ready.remove(id); way[id] = nil; runGPS() }
        return true
    }
    private func stopTelling(_ id: String) async {
        if let order = way[id] { _ = try? await server.post("/api/cases/\(id)/orders/\(order)", ["status": "declined"], method: "PATCH") }
        if ready.contains(id) { await available(false, in: id) }
    }
    /// The answer given in a notification, without opening the app. Returns what the person has to know, if anything.
    private func answer(case id: String, order: String, _ status: String) async -> (title: String, text: String)? {
        if ["declined", "done"].contains(status) { ended = order }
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
        let need: GPS.Care? = walk != nil ? .walk : !way.isEmpty || measuring ? .way : ready.isEmpty ? nil : .wait
        guard again || need != gps.care else { return }
        gps.run(need, driving: walk?.mode == .car || walk?.mode == .bike, saving: saving)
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
    /// For a call for help from somebody who is not out searching: runs the GPS until `stopLooking`. false: the phone does not allow it.
    func startLooking(ask: Bool) async -> Bool {
        if gps.undecided, !ask { return false }
        _ = await gps.authorize()
        guard !gps.blocked else { return false }
        measuring = true
        runGPS()
        return true
    }
    func stopLooking() { guard measuring else { return }; measuring = false; runGPS() }
    /// Where the phone was last, however old or rough that is.
    var lastPlace: Fix? { position ?? gps.last }
    /// Only the newest place, and nothing is kept for later: an old one would be of no use to the team. Who only waits tells it seldom, and rounded.
    private func tellTeam() async {
        guard let p = position, !telling else { return }
        telling = true
        defer { telling = false }
        struct Answer: Decodable { let every: Double?, going: Bool? }
        for id in duty where id != walk?.caseId { // the points of a walk tell the same
            let exact = way[id] != nil, last = told[id].flatMap { $0.exact == exact ? $0 : nil }
            if exact, p.acc >= 1000, !gps.rough { continue } // a better one is coming
            if let last, nowMs() - last.at < last.pace || (exact && nowMs() - last.at < 60_000 && Geo.distance(last.fix, p) < 30) { continue } // who stands still says so once a minute
            told[id] = Told(fix: p, exact: exact, at: nowMs(), pace: exact ? 15_000 : 60_000)
            do {
                let a: Answer = try server.decode(await server.post("/api/cases/\(id)/here", exact ? ["lat": p.lat, "lng": p.lng] : ["lat": roughly(p.lat), "lng": roughly(p.lng)]))
                guard let every = a.every, exact == (way[id] != nil) else { continue }
                told[id]?.pace = every
                if exact != (a.going ?? (every < 60_000)) { await askWay(id) } // they answered on another device
            } catch let e as APIError where !e.temporary { ready.remove(id); way[id] = nil; runGPS(); toast = t(e.message, e.params) }
            catch let e as APIError where e.code != nil { told[id]?.pace = min(120_000, max(e.wait ?? 0, (last?.pace ?? 15_000) * 2)) * .random(in: 0.85...1.15) } // it is busy
            catch {}
        }
    }
    private func askWay(_ id: String) async {
        struct Whole: Decodable { let needs: [Need]? }
        guard let w: Whole = try? await server.get("/api/cases/\(id)") else { return }
        way[id] = w.needs?.first { $0.mine?.status == "accepted" }?.mine?.id
        runGPS()
    }
    /// Sends what is urgent. Returns whether all of it has arrived.
    @discardableResult private func call() async -> Bool {
        guard await urgent.all() > 0 else { if unheard { await listen() }; return true }
        let refused = await urgent.flush(to: server, user: who)
        for e in refused { toast = t("A saved report could not be sent: {error}", ["error": t(e)]) }
        await noticed()
        await listen()
        return !unheard
    }
    /// Signed out from another device. What waits here stays, and the screen says who has to sign in.
    private func noticed() async {
        let out = await (urgent.signedOut, outbox.signedOut)
        guard out.0 || out.1, let now: Me = try? await server.get("/api/me") else { return }
        me = now
        await urgent.known(); await outbox.known()
    }
    /// Looks what is still on the phone.
    private func listen() async {
        let (all, going, sleeps) = await (urgent.all(), urgent.count(who), urgent.asleep(who))
        (unheard, stuck) = (all > 0, all > 0 && going == 0)
        asleep = sleeps ? .signIn : going > 0 && online && !known ? .join : nil
    }
    func dismiss() async { await urgent.dismiss(who); await listen() }
    func forget() async { await walks.forget(who); await outbox.forget(who); await films.forget(who); left = false }
    private func sync() async {
        // A finished walk goes at once and whole, before the phone puts the app to sleep. Only a server that refused is left in peace.
        if await nowMs() - lastUpload >= max(walks.pause, walk == nil ? 0 : max(walks.every - 2000, saving ? 58_000 : 0)) {
            lastUpload = nowMs()
            UIDevice.current.isBatteryMonitoringEnabled = true
            let level = UIDevice.current.batteryLevel
            let result = await walks.upload(to: server, battery: level < 0 ? nil : Int(level * 100), user: who)
            if result == .signedOut, let now: Me = try? await server.get("/api/me") { me = now } // from another device
            if case .rejected(let why) = result {
                if await walks.current == nil, walk != nil { stopped() }
                toast = t("Tracking stopped: {error}", ["error": t(why)])
            }
        }
        for e in await outbox.flush(to: server, user: who) { toast = t("A saved report could not be sent: {error}", ["error": t(e)]) }
        await noticed()
        if let w = await walks.current, let sid = w.sid, w.caseId == live?.info.id, live?.mine.contains(sid) == false { live?.own(sid) }
        waiting = await walks.waiting(who)
        let (a, b, c) = await (walks.left(who), outbox.left(who), films.left(who))
        left = a || b || c
        unsent = await outbox.count(who) + films.count(who)
        follow()
    }
    private var following = false
    private func follow() {
        guard !following, unsent > 0 else { return }
        following = true
        Task {
            defer { following = false }
            guard await outbox.count(who) + urgent.count(who) == 0 else { return } // the report first
            for e in await films.flush(to: server, user: who) { toast = t("A saved report could not be sent: {error}", ["error": t(e)]) }
            unsent = await outbox.count(who) + films.count(who)
        }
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
        manager.pausesLocationUpdatesAutomatically = false
    }
    var last: Fix? { manager.location.map(Self.fix) }
    private static func fix(_ l: CLLocation) -> Fix { Fix(lat: l.coordinate.latitude, lng: l.coordinate.longitude, acc: l.horizontalAccuracy.rounded(), t: (l.timestamp.timeIntervalSince1970 * 1000).rounded()) }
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
    func run(_ care: Care?, driving: Bool = false, saving: Bool = false) {
        self.care = care
        guard let care else { manager.stopUpdatingLocation(); manager.allowsBackgroundLocationUpdates = false; return }
        manager.desiredAccuracy = switch care { case .walk: saving ? kCLLocationAccuracyNearestTenMeters : kCLLocationAccuracyBest; case .way: kCLLocationAccuracyNearestTenMeters; case .wait: kCLLocationAccuracyKilometer }
        manager.allowsBackgroundLocationUpdates = true
        manager.activityType = driving ? .automotiveNavigation : .fitness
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
            out.yield(Self.fix(l))
        }
    }
    func locationManager(_ m: CLLocationManager, didFailWithError error: any Error) {
        let blocked = (error as? CLError)?.code == .denied
        problem(blocked ? t("Location access is blocked. Allow it in Settings.") : t("No GPS signal. Move out under the open sky."), blocked)
    }
}
