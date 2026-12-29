import Foundation

/// What the map shows. The same names tell things apart on the map, in its filter and in the search.
public struct Layers: Equatable, Sendable {
    public static let all = [("heat", "Searched ground"), ("people", "Searchers"), ("pins", "Reports"), ("jobs", "Tasks"), ("zones", "Zones"), ("needs", "Requests and who goes where"), ("offers", "Offers of help")]
    /// What can be told apart within a layer. With a dot: what it is; with a colon: how it stands. Something of a newer kind is always shown.
    public static let parts: [String: [(key: String, name: String)]] = [
        "heat": [("heat.app", "Walked with the app"), ("heat.told", "Searched without the app")],
        "people": [("people:live", "Connected"), ("people:lost", "No signal")],
        "pins": [("pins.sighting", "Sighting"), ("pins.clue", "Clue, object"), ("pins.camera", "Camera"), ("pins.building", "Checked building"), ("pins.danger", "Danger"), ("pins.meeting", "Meeting point"), ("pins.found", "Found?"), ("pins.sos", "Needs help"), ("pins.other", "Other"),
                 ("pins:open", "To be checked"), ("pins:verified", "Confirmed"), ("pins:done", "Settled")],
        "jobs": [("jobs:free", "Free to take"), ("jobs:taken", "Taken"), ("jobs:mine", "You took it"), ("jobs:done", "Done")],
        "zones": [("zones.danger", "Danger"), ("zones.closed", "No entry"), ("zones.likely", "Probably here"), ("zones.base", "Meeting point")],
        "needs": ["Dog", "Drone", "Search by boat", "Plane, helicopter", "Off-road vehicle", "Transport", "Accommodation", "Camera footage", "First aid", "Food", "Posters", "Phone calls", "On foot"].map { ("needs.\($0)", $0) }
            + [("needs.", "Other"), ("needs:open", "Nobody has taken it yet"), ("needs:taken", "Taken"), ("needs:ways", "Who goes where")],
        "offers": [("offers:free", "available"), ("offers:asked", "Was asked"), ("offers:moving", "On the way"), ("offers:call", "Can only be called")],
    ]
    private static let names = Dictionary(parts.values.joined().map { ($0.key, $0.name) } + [("pins:rejected", "Ruled out")], uniquingKeysWith: { a, _ in a })
    public static func name(_ tag: String) -> String? { names[tag] }

    private var team: [String: String], own: [String: Bool]
    /// Only these, for instance what was just found. The ground stays.
    public var only: Set<String>?
    /// Only what is in this outline. The ground stays.
    public var area: [[Double]]?
    /// What was opened last. It is always on the map, or nobody would see where the map went.
    public var opened: String?
    public init(team: [String: String] = [:], own: [String: Bool] = [:], only: Set<String>? = nil, area: [[Double]]? = nil, opened: String? = nil) { (self.team, self.own, self.only, self.area, self.opened) = (team, own, only, area, opened) }
    /// What the team forces comes first, then what this person chose, then what the team suggests.
    public subscript(_ key: String) -> Bool {
        let layer = String(key.prefix { $0 != "." && $0 != ":" })
        return team[layer] == "must" || (own[key] ?? (key != layer || team[key] != "off"))
    }
    public func shows(_ x: Found) -> Bool { x.calls || opened == x.key || x.within(area) && (only.map { $0.contains(x.key) } ?? (self[x.sort] && x.tags.allSatisfy { self[$0] })) }
    /// Whether a sign of the legend is lit: a whole layer, or one kind of report.
    public func lit(_ key: String) -> Bool { self[String(key.prefix { $0 != "." && $0 != ":" })] && self[key] }
    /// What has to be switched when that sign is tapped. From a layer that is off, only what was asked for comes back.
    public func tapped(_ key: String) -> [(String, Bool)] {
        let layer = String(key.prefix { $0 != "." && $0 != ":" }), on = lit(key)
        if key == layer { return [(key, !on)] }
        if self[layer] { return [(key, !on)] }
        return (Self.parts[layer] ?? []).filter { $0.key.contains(".") }.map { ($0.key, $0.key == key) } + [(layer, true)]
    }
    /// Somebody chose to see less than there is.
    public var less: Bool { only != nil || area != nil || Self.all.contains { !self[$0.0] || (Self.parts[$0.0] ?? []).contains { !self[$0.key] } } }
}

/// Anything of a search that can be found: the layer it belongs to, and what tells it apart there.
public struct Found: Identifiable, Equatable, Sendable {
    public let sort, id: String, tags: [String]
    /// Where it is: one place, or the corners of an outline.
    public let at: [[Double]]
    public var title = "", text = "", more = "", lat: Double?, lng: Double?
    public var key: String { "\(sort) \(id)" }
    /// Somebody calls for help. No filter hides it.
    public var calls: Bool { tags.contains("pins.sos") && (tags.contains("pins:open") || tags.contains("pins:verified")) }
    init(_ sort: String, _ id: String, _ tags: [String], _ at: [[Double]] = []) { (self.sort, self.id, self.tags, self.at) = (sort, id, tags, at.filter { $0.count == 2 }) }
    /// Whether any of it is in this outline. Without an outline everything is.
    public func within(_ area: [[Double]]?) -> Bool {
        guard let area, area.count > 2 else { return true }
        return at.contains { Geo.inside($0[0], $0[1], area) } || at.count > 2 && area.contains { Geo.inside($0[0], $0[1], at) }
    }
}
extension Pin { public var found: Found { Found("pins", id, ["pins.\(type)", "pins:\(status)"], lat.flatMap { a in lng.map { [[a, $0]] } } ?? []) } }
extension Searcher { public var found: Found { Found("people", id, [live ? "people:live" : "people:lost"], [[lat, lng]]) } }
extension Job { public var found: Found { Found("jobs", id, [status == "done" ? "jobs:done" : mine ? "jobs:mine" : "jobs:\(status)"], polygon ?? []) } }
extension Zone { public var found: Found { Found("zones", id, ["zones.\(kind)"], polygon) } }
extension Need { public var found: Found { Found("needs", id, ["needs.\(kind)", "needs:\(status)"], polygon ?? [[lat, lng]]) } }
extension Help { public var found: Found { Found("offers", id, [job == .free ? "offers:free" : job == .asked ? "offers:asked" : job == .moving ? "offers:moving" : "offers:call"], [[lat, lng]]) } }

extension Live {
    /// Everything with these words, in the order of `Layers.all`, then the people of the search. `say` translates, so that the words of the screen are found too.
    public func find(_ words: String, sort: String? = nil, tag: String? = nil, say: (String) -> String) -> [Found] {
        var all: [Found] = []
        func add(_ x: Found, _ title: String?, _ text: String?, more: String? = nil, _ lat: Double? = nil, _ lng: Double? = nil) {
            guard sort == nil || sort == x.sort, tag == nil || x.tags.contains(tag!) else { return }
            var x = x
            let tags = x.tags.compactMap(Layers.name).map(say), title = title ?? "", first = title.isEmpty && x.sort != "people" ? tags.first ?? "" : title
            (x.title, x.text, x.more, x.lat, x.lng) = (first, ([text ?? ""] + tags).filter { !$0.isEmpty && $0 != first }.joined(separator: " · "), more ?? "", lat, lng)
            if says(words, x.title, x.text, x.more) { all.append(x) }
        }
        func middle(_ p: [[Double]]?) -> (Double?, Double?) {
            let p = (p ?? []).filter { $0.count == 2 }
            return p.isEmpty ? (nil, nil) : (p.map { $0[0] }.reduce(0, +) / Double(p.count), p.map { $0[1] }.reduce(0, +) / Double(p.count))
        }
        for s in searchers.sorted(by: { $0.live && !$1.live }) { add(s.found, s.name, nil, more: s.phone, s.lat, s.lng) }
        for p in pins.sorted(by: { $0.t > $1.t }) { add(p.found, p.text, p.author, more: p.phone, p.lat, p.lng) }
        for j in areas + tasks { let at = middle(j.polygon); add(j.found, j.name ?? j.text, j.name == nil ? j.who : [j.text, j.who].compactMap { $0 }.joined(separator: " · "), at.0, at.1) }
        for z in zones { let at = middle(z.polygon); add(z.found, z.name, z.note, at.0, at.1) }
        for n in needs { add(n.found, n.text, nil, more: (n.people ?? []).map(\.name).joined(separator: " "), n.lat, n.lng) }
        for o in helpers { add(o.found, o.name, o.text, more: o.phone, o.lat, o.lng) }
        for m in team { add(Found("team", m.user_id, []), m.name, nil, more: m.phone) }
        return all
    }
}

/// Ready-made filters: what the team and the searchers look for most, one tap away.
public enum Quick: String, CaseIterable, Sendable {
    case waiting, fresh, silent, near, mine, danger
    public var name: String {
        switch self { case .waiting: "Waits for a decision"; case .fresh: "New in the last hour"; case .silent: "No signal"; case .near: "Near me"; case .mine: "Mine"; case .danger: "Dangerous places" }
    }
    public static func of(staff: Bool) -> [Quick] { staff ? [.waiting, .fresh, .silent] : [.near, .mine, .danger] }
}
extension Live {
    /// What one of them leaves on the map. What is settled does not count. `me`: where this phone is.
    public func quick(_ q: Quick, me: (lat: Double, lng: Double)?, now: Double) -> [Found] {
        let open = pins.filter { $0.hidden != true && ["open", "verified"].contains($0.status) }, wanted = needs.filter { $0.status != "done" }, jobs = (areas + tasks).filter { $0.status != "done" }
        let all: [Found]
        switch q {
        case .waiting: all = open.filter { $0.status == "open" }.map(\.found) + wanted.filter { $0.status == "open" }.map(\.found)
        case .fresh: all = open.filter { now - $0.t < 3_600_000 }.map(\.found) + wanted.filter { now - $0.changed_t < 3_600_000 }.map(\.found)
        case .silent: all = searchers.filter { !$0.live }.map(\.found)
        case .mine: all = open.filter { $0.mine == true }.map(\.found) + jobs.filter(\.mine).map(\.found) + wanted.filter { $0.mine?.status == "accepted" }.map(\.found) + searchers.filter { mine.contains($0.id) }.map(\.found)
        case .danger: all = open.filter { $0.type == "danger" }.map(\.found) + zones.filter(\.warns).map(\.found)
        case .near:
            guard let me else { return [] }
            let rest = open.map(\.found) + wanted.map(\.found) + jobs.filter { $0.status == "open" }.map(\.found) + zones.map(\.found)
            all = rest.filter { x in x.at.contains { Geo.distance($0[0], $0[1], me.lat, me.lng) < 2000 } }
        }
        return all.filter { !$0.at.isEmpty }
    }
}
