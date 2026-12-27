import Foundation

public struct Me: Decodable, Equatable, Sendable {
    public let id: String?
    public let name: String?, email: String?, phone: String?
    public let anon: Bool?, terms: Bool?
}
public struct Config: Decodable, Sendable { public let terms: String }

public struct Summary: Decodable, Identifiable, Equatable, Sendable {
    public let id, name: String
    public let age: Int?, photo: String?
    public let seen_at, seen_lat, seen_lng: Double
    public let seen_place, status: String
    public let live: Int
}
public struct Case: Decodable, Equatable, Sendable {
    public let id, name: String
    public let age: Int?, photo: String?
    public let description, clothing, health, seen_place, police_ref: String
    public let seen_at, seen_lat, seen_lng: Double
    public let notice: String?, vague: Bool?
    public let status: String
}
/// What this person may see. The server has already removed the rest.
public struct Can: Decodable, Equatable, Sendable { public let details, place, health, people, ground, reports, chat: Bool }
public struct Pin: Decodable, Identifiable, Equatable, Sendable {
    public let id, type, status: String
    public let t: Double
    public let lat, lng: Double?, text, photo, author: String?
    public let mine, waiting, hidden: Bool?
}
public struct Resource: Decodable, Identifiable, Equatable, Sendable { public let id, kind, title, value: String }
/// An area or a task: something one can take, finish or give back.
public struct Job: Decodable, Identifiable, Equatable, Sendable {
    public let id, status: String
    public let name, text, who: String?, polygon: [[Double]]?, mine: Bool
}
public struct Ground: Decodable, Identifiable, Equatable, Sendable { public let id, status: String; public let polygon: [[Double]] }
public struct Message: Decodable, Identifiable, Equatable, Sendable {
    public let id, text: String
    public let t: Double, author, photo, role: String?, mine, staff: Bool
}
public struct Stats: Decodable, Equatable, Sendable { public let live, helpers, cells: Int; public let meters: Double }
public struct Searcher: Decodable, Identifiable, Equatable, Sendable {
    public let n: Int
    public let id: String
    public var lat, lng, meters, t: Double
    public let live: Bool
    public let name: String?
}

/// One search as this person may see it, kept up to date by the event stream.
public struct Live: Sendable {
    public private(set) var info: Case
    public let can: Can
    public let role: String?, mine: [String]
    public private(set) var pins: [Pin], resources: [Resource], areas: [Job], tasks: [Job], grounds: [Ground], messages: [Message], stats: Stats
    public private(set) var searchers: [Searcher] = []
    public private(set) var cells: [Cell: Int] = [:]
    /// Changes with every new square, so the picture of the ground is only redrawn when needed.
    public private(set) var cellsVersion = 0

    struct Whole: Decodable {
        let `case`: Case, can: Can, role: String?, mine: [String]
        let pins: [Pin], resources: [Resource], areas, tasks: [Job], grounds: [Ground], messages: [Message], stats: Stats
    }

    public init(whole: Data, cells list: Data, searchers: Data) throws {
        let d = JSONDecoder(), w = try d.decode(Whole.self, from: whole)
        (info, can, role, mine) = (w.case, w.can, w.role, w.mine)
        (pins, resources, areas, tasks, grounds, messages, stats) = (w.pins, w.resources, w.areas, w.tasks, w.grounds, w.messages, w.stats)
        self.searchers = try d.decode([Searcher].self, from: searchers)
        for c in try d.decode([[Double]].self, from: list) where c.count >= 3 { cells[Cell(Int(c[0]), Int(c[1]))] = Int(c[2]) }
    }

    private struct Moved: Decodable { let t: Double, set: [Searcher], gone: [Int], origin: [Double]?, at: [Double] }
    private struct Squares: Decodable { let c: [Int] }
    private struct Gone: Decodable { let id: String }

    /// Events of an unknown kind are ignored: a newer server may send more.
    public mutating func apply(_ event: String, _ data: Data) throws {
        func value<T: Decodable>() throws -> T { try JSONDecoder().decode(T.self, from: data) }
        switch event {
        case "case": info = try value()
        case "pins": pins = try value()
        case "resources": resources = try value()
        case "areas": areas = try value()
        case "tasks": tasks = try value()
        case "grounds": grounds = try value()
        case "stats": stats = try value()
        case "searchers": searchers = try value()
        case "message":
            let m: Message = try value()
            if !messages.contains(where: { $0.id == m.id }) { messages.append(m) }
        case "unmessage":
            let g: Gone = try value()
            messages.removeAll { $0.id == g.id }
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
            for i in stride(from: 0, to: c.count - 2, by: 3) { x += c[i]; y += c[i + 1]; cells[Cell(x, y)] = c[i + 2] }
            cellsVersion += 1
        default: break
        }
    }

    /// Ground covered by this phone shows at once, even without signal.
    public mutating func cover(_ list: [Cell]) {
        for c in list where cells[c] == nil { cells[c] = 1 }
        if !list.isEmpty { cellsVersion += 1 }
    }
}
