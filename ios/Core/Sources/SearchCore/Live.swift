import Foundation

public struct Me: Decodable, Equatable, Sendable {
    public let id: String?
    public let name: String?, email: String?, phone: String?
    public let anon: Bool?, terms: Bool?, verified: Bool?, admin: Bool?, avatar: String?
}
public struct Config: Decodable, Sendable { public let terms: String, mail: Bool?, found: Int?, push: Push?, grid: Double?, traits: [Trait]?, sources: [Trait]?
    public struct Push: Decodable, Sendable { public let ios: Bool? }
}

/// A chip for the missing person, or who says that they may be dangerous (without a group).
public struct Trait: Codable, Identifiable, Equatable, Sendable { public let id, label: String, group: String? }
/// Why somebody may be dangerous. Only for the team.
public struct Risk: Codable, Equatable, Sendable {
    public var `is`: [String] = [], by = "police", out = false
    public init() {}
    /// Something of one's own in the list of chips, as the server keeps it.
    public static func with(_ own: String, _ list: [String]) -> [String] {
        let x = "own:" + String(own.split(whereSeparator: \.isWhitespace).joined(separator: " ").prefix(60))
        return x == "own:" || list.contains(x) ? list : list + [x]
    }
}
public struct Summary: Decodable, Identifiable, Equatable, Sendable {
    public let id, name: String
    public let age: Int?, photo: String?
    public let seen_at, seen_lat, seen_lng: Double
    public let seen_place, status: String
    public let live: Int
    public let listed: Bool?, deleted_t: Double?
}
/// Anything the team wants to tell about somebody: a licence plate, a car, a bag. What it is about is not limited.
public struct Fact: Codable, Equatable, Sendable {
    public var label = "", value = "", photo: String?, staff: Bool? = false
    public init() {}
    public var empty: Bool { label.isEmpty && value.isEmpty && photo == nil }
    public var ready: Bool { empty || (!label.isEmpty && (!value.isEmpty || photo != nil)) }
}
public struct Case: Decodable, Equatable, Sendable {
    public let id, name: String
    public let age: Int?, photo: String?
    public let description, clothing, health, seen_place, police_ref: String
    public let seen_at, seen_lat, seen_lng: Double
    public let notice: String?, notice_t: Double?, vague: Bool?
    public let status: String
    public let listed: Bool?, card: String?
    /// Found alive, and this person helped: there are numbers to show.
    public let thanks: Bool?
    /// Missing on an older server.
    public let facts: [Fact]?
    /// What the team decided about the map: on, off, must or team for each layer. A missing one is left to the app.
    public let layers: [String: String]?
    /// What one has to know about them (for whoever may see their health), and what everybody is told to do because of it.
    public let traits, tell: [String]?
    /// Somebody who may be dangerous. hold: volunteers are not to go out. risk: why, for the team.
    public let danger, hold: Bool?, risk: Risk?
}
/// What everybody did together. Anonymous helpers are only in the total.
public struct Thanks: Decodable, Equatable, Sendable {
    public struct Mine: Decodable, Equatable, Sendable { public let meters, ms: Double, walks, reports: Int }
    public struct Total: Decodable, Equatable, Sendable { public let helpers, reports: Int, meters, ms, km2: Double }
    public struct Person: Decodable, Equatable, Sendable { public let name: String, avatar: String?, meters: Double, mine: Bool? }
    public let mine: Mine, total: Total, people: [Person]
}
/// Who sees what. 0: anyone, 1: joined volunteers, 2: volunteers approved by the team, 3: the team.
public struct Settings: Codable, Equatable, Sendable {
    public var place, health, people, ground, reports, chat: Int
    public var review, hide_closed: Bool
    /// `alive` or `dead`, once the search is closed. For the team only.
    public var outcome: String?
    /// The same as in `server/privacy.mjs`.
    public static let open = Settings(place: 0, health: 0, people: 0, ground: 0, reports: 0, chat: 1, review: false, hide_closed: true)
    public static let balanced = Settings(place: 0, health: 3, people: 1, ground: 0, reports: 1, chat: 1, review: true, hide_closed: true)
    public static let protected = Settings(place: 2, health: 3, people: 3, ground: 2, reports: 2, chat: 2, review: true, hide_closed: true)
}
/// What this person may see. The server has already removed the rest.
public struct Can: Decodable, Equatable, Sendable { public let details, place, health, people, ground, reports, chat: Bool, direct: Bool?
    /// Only for a visitor: whether joining would show searchers or reports.
    public let join: Bool?
}
public struct Pin: Decodable, Identifiable, Equatable, Sendable {
    public let id, type, status: String
    public let t: Double
    public let lat, lng: Double?, text, photo, author: String?
    /// Of the sender, for the organisers.
    public let phone: String?
    public let mine, waiting, hidden, staff, quiet: Bool?
    /// Of a find: `alive`, `dead` or `unsure`. Only the team and the sender get it.
    public let state: String?
    /// How many similar ones were merged into it. For the team also who sent it, and the one it was merged into.
    public let same: Int?, user_id, same_as: String?
    /// Pictures and videos that came after it.
    public let files: [String]?
    public var media: [String] { [photo].compactMap(\.self) + (files ?? []) }
}
/// How the team keeps the noise down. `slow`: seconds between two messages of one person; `reports`: from one person in an hour, 0 without a limit.
public struct Rules: Decodable, Equatable, Sendable {
    public struct Pinned: Decodable, Equatable, Sendable { public let id: String, author, text, photo: String?, lat, lng: Double?, t: Double }
    public let team: Bool, slow, reports: Int, pinned: Pinned?
}
/// Until when somebody may not write in the common chat, or send reports. The team gets everybody, others only themselves.
public struct Mute: Decodable, Equatable, Sendable { public let user_id: String, name: String?, chat, pins: Double }
public struct Resource: Decodable, Identifiable, Equatable, Sendable { public let id, kind, title, value: String; public let staff: Bool? }
/// An area or a task: something one can take, finish or give back.
public struct Job: Decodable, Identifiable, Equatable, Sendable {
    public let id, status: String
    public let name, text, who: String?, polygon: [[Double]]?, mine: Bool
}
public struct Ground: Decodable, Identifiable, Equatable, Sendable {
    public let id, status: String, polygon: [[Double]]
    public let note: String?, people: Int?, t: Double?
}
/// Marked by the team for anything but searching. `kind`: danger, closed, likely or base; newer ones may come.
public struct Zone: Decodable, Identifiable, Equatable, Sendable {
    public let id, kind, name: String, note: String?, polygon: [[Double]]
    /// The phone warns whoever walks in.
    public var warns: Bool { kind == "danger" || kind == "closed" }
    public func has(_ lat: Double, _ lng: Double) -> Bool { polygon.count > 2 && polygon.allSatisfy { $0.count == 2 } && Geo.inside(lat, lng, polygon) }
}
/// Somebody of the search as the organisers see them. `role` nil or missing: an ordinary volunteer.
public struct Member: Decodable, Identifiable, Equatable, Sendable {
    public let user_id, name: String
    public let role, avatar, phone: String?
    public let account: Int
    public var id: String { user_id }
}
public struct Help: Decodable, Identifiable, Equatable, Sendable {
    public let id, text, phone, status, name: String
    public var lat, lng: Double, at_t: Double?
    public let t: Double, mine: Bool, ready: Bool?, order: Order?
    /// Where they offered to help, and how far from there they go; without `km` anywhere.
    public let base_lat, base_lng: Double?, km: Int?
    /// The private conversation with them. Only the team gets it.
    public let with: String?
    /// Where the team asked them to go. They decide every time.
    public struct Order: Decodable, Identifiable, Equatable, Sendable {
        public let id, text, status: String, lat, lng, t: Double, need_id: String?
    }
    public enum Job: Sendable { case free, asked, moving }
    /// What somebody the team may send is doing; nil: they may only be called. A finished or refused request leaves them free for the next one.
    public var job: Job? { ready != true ? nil : order?.status == "sent" ? .asked : order?.status == "accepted" ? .moving : .free }
}
/// What the team needs at a place. The server looks for people; several may go.
public struct Need: Decodable, Identifiable, Equatable, Sendable {
    public let id, kind, text, status: String
    public let count: Int, lat, lng, changed_t: Double, mine: Mine?
    /// The outline, if it is about an area. `lat` and `lng` are its middle then.
    public let polygon: [[Double]]?
    /// How many said yes so far. Missing on an older server.
    public let going: Int?
    /// Everybody who was asked. Only the team gets them.
    public var people: [Person]?
    /// My own request. `others`: so many are going already.
    public struct Mine: Decodable, Equatable, Sendable { public let id, status: String, checking: Bool, others: Int }
    public struct Person: Decodable, Identifiable, Equatable, Sendable {
        public let id, status, name: String, changed_t: Double, until: Double?, checking: Bool
        public let avatar, phone, offer, with: String?
        public var lat, lng, at_t: Double?
    }
    public func people(_ status: String) -> [Person] { (people ?? []).filter { $0.status == status } }
    /// Enough are going already, so one more is welcome but not needed.
    public var full: Bool { status == "taken" && (mine?.others ?? 0) > 0 }
}
/// A place as somebody who only waits tells it: to about a kilometre.
public func roughly(_ x: Double) -> Double { (x * 100).rounded() / 100 }
public struct Message: Decodable, Identifiable, Equatable, Sendable {
    public let id, text: String
    public let t: Double, author, photo, role, user_id: String?, mine, staff: Bool, lat, lng: Double?
}
/// A private message between the team and one helper. `with` is the conversation, `name` and `avatar` are the helper's, whoever wrote it.
public struct Direct: Decodable, Identifiable, Equatable, Sendable {
    public let id, with, name, text: String
    public let avatar, author: String?, mine, team: Bool, t: Double
}
/// A private conversation, with its newest message.
public struct Talk: Decodable, Identifiable, Equatable, Sendable {
    public let `case`: String, case_name: String?, with, name, text: String
    public let avatar: String?, team: Bool, t: Double, unread: Int
    public var id: String { `case` + with }
}
/// Something that was, or would have been, a notification. `status`: how it stands with a request, as in `Need.Mine`, or `gone`.
public struct Notice: Decodable, Identifiable, Equatable, Sendable {
    public let id: String, `case`, case_name: String?, topic, title, text: String
    public let t: Double, read, urgent: Bool?, order, status, pin: String?
    /// So many are going already.
    public let others: Int?
    public let about: About?
    /// What it opens. An older server does not say it, then the topic at least leads to the right list.
    public var target: About {
        if let about { return about }
        if let pin { return About(kind: "pin", id: pin) }
        if let order { return About(kind: "order", id: order) }
        return About(kind: ["team": "join", "tasks": "task", "progress": "task", "reports": "pin"][topic] ?? "notice", id: nil)
    }
}
/// What a notification is about: need, offer, pin, area, task, zone, ground, walk, join, team_chat, notice; order is my own request.
public struct About: Decodable, Equatable, Sendable {
    public let kind: String, id: String?
    public init(kind: String, id: String?) { (self.kind, self.id) = (kind, id) }
    /// As in a link: "need.abc".
    public init?(_ text: String) {
        let p = text.split(separator: ".", maxSplits: 1).map(String.init)
        guard let kind = p.first else { return nil }
        self.init(kind: kind, id: p.count > 1 ? p[1] : nil)
    }
}
/// What GET /api/me/notices answers.
public struct Notices: Decodable, Equatable, Sendable {
    public struct Unread: Decodable, Equatable, Sendable {
        public var notices, messages: Int
        public init(notices: Int = 0, messages: Int = 0) { (self.notices, self.messages) = (notices, messages) }
        public var all: Int { notices + messages }
    }
    public let notices: [Notice], unread: Unread, talks: [Talk]?
}
public struct Stats: Decodable, Equatable, Sendable { public let live, helpers, cells: Int; public let meters: Double }
public struct Searcher: Decodable, Identifiable, Equatable, Sendable {
    public let n: Int
    public let id: String
    public var lat, lng, meters, t: Double
    public let live: Bool
    public let name: String?
    // The rest is for the organisers.
    public let mode: Mode?, people: Int?, user_id, phone: String?, battery: Int?
}

/// One search as this person may see it, kept up to date by the event stream.
public struct Live: Sendable {
    public private(set) var info: Case
    public let can: Can
    public let role: String?
    public private(set) var mine: [String]
    public private(set) var pins: [Pin], resources: [Resource], areas: [Job], tasks: [Job], grounds: [Ground], messages: [Message], stats: Stats
    public private(set) var team: [Member], offers: [Help], needs: [Need], settings: Settings?
    public private(set) var direct: [Direct], read: [String: Double], zones: [Zone]
    public private(set) var rules: Rules?, mutes: [Mute]
    /// The similar reports that were merged into another one, by its id. They are neither in `pins` nor on the map.
    public private(set) var merged: [String: [Pin]] = [:]
    private mutating func take(_ all: [Pin]) {
        pins = all.filter { $0.same_as == nil }
        merged = Dictionary(grouping: all.filter { $0.same_as != nil }) { $0.same_as! }
    }
    /// The report with this id, or the one it was merged into.
    public func report(_ id: String?) -> Pin? {
        pins.first { $0.id == id } ?? merged.first { $0.value.contains { $0.id == id } }.flatMap { into, _ in pins.first { $0.id == into } }
    }
    /// Until when this person is muted, if they are now.
    public func muted(_ user: String?, _ what: KeyPath<Mute, Double>, at now: Double = nowMs()) -> Double? {
        mutes.first { $0.user_id == user }.map { $0[keyPath: what] }.flatMap { $0 > now ? $0 : nil }
    }
    /// The private conversations, the newest first. The team has one with every helper, a helper only their own.
    public var talks: [Talk] {
        Dictionary(grouping: direct, by: \.with).map { with, list in
            let last = list.max { $0.t < $1.t }!
            return Talk(case: info.id, case_name: info.name, with: with, name: last.name, text: last.text, avatar: last.avatar, team: last.team, t: last.t, unread: list.count { !$0.mine && $0.team != staff && $0.t > read[with] ?? 0 })
        }.sorted { $0.t > $1.t }
    }
    /// The common chat is off unless the team turned it on. The team can always read it, so for them the setting decides.
    public var chats: Bool { can.chat && (settings?.chat ?? 1) < 3 }
    /// Whether somebody else has written in the common chat, or in the team's, since I looked there.
    public func news(staff: Bool) -> Bool { messages.contains { $0.staff == staff && !$0.mine && $0.t > read[staff ? "staff" : "chat"] ?? 0 } }
    /// What I was asked to do: the one I said yes to, otherwise the newest. It does not take an offer to be asked.
    public var job: Need? { info.status != "active" ? nil : needs.first { $0.mine?.status == "accepted" } ?? needs.first { $0.mine != nil } }
    /// Where somebody who was asked is, if the team knows it.
    public func place(_ p: Need.Person) -> (lat: Double, lng: Double)? {
        if let o = offers.first(where: { $0.id == p.offer }) { return (o.lat, o.lng) }
        if let lat = p.lat, let lng = p.lng { return (lat, lng) }
        return nil
    }
    /// My offer, when the team may send me somewhere.
    public var duty: Help? { info.status == "active" ? offers.first { $0.mine && $0.ready == true } : nil }
    /// Runs this search: admin or moderator.
    public var staff: Bool { role == "admin" || role == "moderator" }
    /// Who can be sent to this place, the nearest first. `words`: a name, or what they offer.
    public func free(near lat: Double, _ lng: Double, _ words: String = "") -> [Help] {
        offers.filter { $0.job == .free && says(words, $0.name, $0.text) }.map { ($0, Geo.distance(lat, lng, $0.lat, $0.lng)) }.sorted { $0.1 < $1.1 }.map(\.0)
    }
    /// What the lists show with this filter. What I took on stays. One thing alone on the map is only pointed at, so the lists keep the rest.
    public func seen(_ layers: Layers) -> Live {
        var on = layers, l = self
        on.opened = nil
        if on.only?.count == 1 { on.only = nil }
        l.searchers = searchers.filter { on.shows($0.found) }; l.pins = pins.filter { on.shows($0.found) }
        l.areas = areas.filter { $0.mine || on.shows($0.found) }; l.tasks = tasks.filter { $0.mine || on.shows($0.found) }
        l.zones = zones.filter { on.shows($0.found) }; l.needs = needs.filter { $0.mine != nil || on.shows($0.found) }
        l.offers = offers.filter { $0.mine || on.shows($0.found) }
        return l
    }
    /// Who offered help: free to be sent first, then who may only be called, who is busy, and who was called already.
    public var helpers: [Help] {
        func rank(_ o: Help) -> Int { o.job == .free ? 0 : o.job != nil ? 2 : o.status == "contacted" ? 3 : 1 }
        return offers.sorted { (rank($0), -$0.t) < (rank($1), -$1.t) }
    }
    public private(set) var searchers: [Searcher] = []
    public private(set) var cells: [Cell: Int] = [:]
    /// When each square was last walked, in milliseconds.
    public private(set) var walked: [Cell: Double] = [:]
    /// Changes with every new square, so the picture of the ground is only redrawn when needed.
    public private(set) var cellsVersion = 0
    /// Into how many of ours, along one side, a square of the server is cut. 0: its grid does not fit on ours, so its ground is left out.
    private let split: Int
    private func ours(_ x: Int, _ y: Int) -> [Cell] {
        if split == 1 { return [Cell(x, y)] }
        return (0..<split).flatMap { a in (0..<split).map { b in Cell(x * split + a, y * split + b) } }
    }

    struct Whole: Decodable {
        let `case`: Case, can: Can, role: String?, mine: [String]
        let pins: [Pin], resources: [Resource], areas, tasks: [Job], grounds: [Ground], messages: [Message], stats: Stats
        let team: [Member]?, offers: [Help]?, needs: [Need]?, settings: Settings?, direct: [Direct]?, read: [String: Double]?, zones: [Zone]?, rules: Rules?, mutes: [Mute]?
    }

    public init(whole: Data, cells list: Data, searchers: Data, grid: Double? = Geo.grid) throws {
        let ratio = Geo.grid / (grid ?? Geo.oldGrid)
        split = ratio >= 1 && ratio <= 8 && ratio == ratio.rounded() ? Int(ratio) : 0
        let d = JSONDecoder(), w = try d.decode(Whole.self, from: whole)
        (info, can, role, mine) = (w.case, w.can, w.role, w.mine)
        (pins, resources, areas, tasks, grounds, messages, stats) = (w.pins, w.resources, w.areas, w.tasks, w.grounds, w.messages, w.stats)
        (team, offers, needs, settings, direct, read) = (w.team ?? [], w.offers ?? [], w.needs ?? [], w.settings, w.direct ?? [], w.read ?? [:])
        (zones, rules, mutes) = (w.zones ?? [], w.rules, w.mutes ?? [])
        self.searchers = try d.decode([Searcher].self, from: searchers)
        take(w.pins)
        for c in try d.decode([[Double]].self, from: list) where c.count >= 3 {
            for at in ours(Int(c[0]), Int(c[1])) {
                cells[at] = Int(c[2])
                if c.count > 3 { walked[at] = c[3] }
            }
        }
    }

    private struct Moved: Decodable { let t: Double, set: [Searcher], gone: [Int], origin: [Double]?, at: [Double] }
    private struct Squares: Decodable { let c: [Int] }
    private struct Gone: Decodable { let id: String }
    private struct Seen: Decodable { let with: String, t: Double }
    private struct At: Decodable { let id: String, lat, lng, t: Double }

    /// Events of an unknown kind are ignored: a newer server may send more.
    public mutating func apply(_ event: String, _ data: Data, at now: Double = nowMs()) throws {
        func value<T: Decodable>() throws -> T { try JSONDecoder().decode(T.self, from: data) }
        switch event {
        case "case": info = try value()
        case "pins": take(try value())
        case "rules": rules = try value()
        case "mutes": mutes = try value()
        case "resources": resources = try value()
        case "areas": areas = try value()
        case "tasks": tasks = try value()
        case "grounds": grounds = try value()
        case "zones": zones = try value()
        case "team": team = try value()
        case "offers": offers = try value()
        case "offer-at":
            let a: At = try value()
            guard let i = offers.firstIndex(where: { $0.id == a.id }) else { return }
            (offers[i].lat, offers[i].lng, offers[i].at_t) = (a.lat, a.lng, a.t)
        case "needs": needs = try value()
        case "order-at":
            let a: At = try value()
            for i in needs.indices {
                guard let k = needs[i].people?.firstIndex(where: { $0.id == a.id }) else { continue }
                (needs[i].people![k].lat, needs[i].people![k].lng, needs[i].people![k].at_t) = (a.lat, a.lng, a.t)
            }
        case "stats": stats = try value()
        case "searchers": searchers = try value()
        case "message":
            let m: Message = try value()
            if !messages.contains(where: { $0.id == m.id }) { messages.append(m) }
        case "unmessage":
            let g: Gone = try value()
            messages.removeAll { $0.id == g.id }
        case "direct":
            let m: Direct = try value()
            if !direct.contains(where: { $0.id == m.id }) { direct.append(m) }
        case "undirect":
            let g: Gone = try value()
            direct.removeAll { $0.id == g.id }
        case "read":
            let s: Seen = try value()
            seen(s.with, s.t)
        case "moved":
            let m: Moved = try value()
            searchers.removeAll { s in m.gone.contains(s.n) || m.set.contains { $0.n == s.n } }
            searchers += m.set
            guard let o = m.origin, o.count == 2 else { return }
            let index = Dictionary(searchers.enumerated().map { ($1.n, $0) }, uniquingKeysWith: { a, _ in a })
            for i in stride(from: 0, to: m.at.count - 3, by: 4) {
                guard let k = index[Int(m.at[i])] else { continue }
                searchers[k].lat = (o[0] + m.at[i + 1]) / 1e5
                searchers[k].lng = (o[1] + m.at[i + 2]) / 1e5
                searchers[k].meters = m.at[i + 3]
                searchers[k].t = m.t
            }
        case "cells":
            let c = (try value() as Squares).c
            var x = 0, y = 0
            for i in stride(from: 0, to: c.count - 2, by: 3) { 
                x += c[i]; y += c[i + 1]
                for at in ours(x, y) { cells[at] = c[i + 2]; walked[at] = now }
            }
            cellsVersion += 1
        default: break
        }
    }

    /// The search was loaded before this walk had a number, and nobody is somebody else on their own map.
    public mutating func own(_ walk: String) { if !mine.contains(walk) { mine.append(walk) } }
    /// Read on this device or on another one. It never goes backwards.
    public mutating func seen(_ with: String, _ t: Double) { read[with] = max(t, read[with] ?? 0) }

    /// Ground covered by this phone shows at once, even without signal.
    public mutating func cover(_ list: [Cell]) {
        for c in list { if cells[c] == nil { cells[c] = 1 }; walked[c] = nowMs() }
        if !list.isEmpty { cellsVersion += 1 }
    }
}

/// Whether every word is in one of the texts. Accents and capitals don't matter: "dron" also finds "Drón".
public func says(_ words: String, _ texts: String...) -> Bool {
    func plain(_ s: String) -> String { s.folding(options: [.diacriticInsensitive, .caseInsensitive], locale: nil) }
    let all = plain(texts.joined(separator: " "))
    return plain(words).split(separator: " ").allSatisfy { all.contains($0) }
}
extension Live {
    /// Somebody who may be dangerous is being looked for, and this person is a volunteer: they stay at home.
    public var held: Bool { info.hold == true && !staff }
    /// The first screen of whoever is not asked for anything yet says first who is missing, and what the team has announced.
    public var briefs: Bool { info.status == "active" && !staff && job?.mine == nil && duty == nil }
}
extension Live {
    /// The area or task this person has taken, unless they were asked to go somewhere.
    public var own: (kind: String, job: Job)? {
        guard info.status == "active", job == nil else { return nil }
        return areas.first { $0.mine && $0.status == "taken" }.map { ("areas", $0) } ?? tasks.first { $0.mine && $0.status == "taken" }.map { ("tasks", $0) }
    }
    /// What this person has said yes to, if anything.
    public var taken: String? { if let n = job { n.mine?.status == "accepted" ? n.found.key : nil } else { own?.job.found.key } }
    /// Whoever has taken something on sees that, themselves, what is dangerous and where the base is. Everything else can wait.
    public var focus: Set<String>? {
        guard let taken else { return nil }
        let pins = pins.filter { ($0.type == "danger" || $0.type == "meeting") && $0.status != "rejected" && $0.status != "done" && $0.hidden != true }.map(\.found.key)
        return Set([taken] + mine.map { "people \($0)" } + pins + zones.filter { $0.kind != "likely" }.map(\.found.key))
    }
}

/// One thing the team has to decide.
public enum Decision: Identifiable, Sendable {
    case report(Pin), request(Need), join(Member)
    public var id: String { switch self { case .report(let p): "pin \(p.id)"; case .request(let n): "need \(n.id)"; case .join(let m): "join \(m.id)" } }
}
extension Live {
    /// Everything that waits for the team, the most urgent first: a life, then a place nobody goes to, then what may lead to the missing person.
    public var decisions: [Decision] {
        let rank = ["sos": 0, "found": 1, "danger": 2, "sighting": 2]
        func of(_ p: Pin) -> Int { rank[p.type] ?? 3 }
        let open: [Pin] = pins.filter { $0.status == "open" }.sorted { of($0) == of($1) ? $0.t > $1.t : of($0) < of($1) }
        let wanted: [Need] = needs.filter { $0.status == "open" }.sorted { $0.changed_t < $1.changed_t }
        var all: [Decision] = open.filter { of($0) < 2 }.map { .report($0) }
        all += wanted.map { .request($0) }
        all += open.filter { of($0) > 1 }.map { .report($0) }
        all += team.filter { $0.role == "pending" }.map { .join($0) }
        return all
    }
}
