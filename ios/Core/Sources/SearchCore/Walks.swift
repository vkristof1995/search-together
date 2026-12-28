import Foundation

public struct Walk: Codable, Equatable, Sendable {
    public let once, caseId: String
    public let mode: Mode
    public let people: Int
    public let started: Double
    public var sid: String?
    public var done = false
    /// How many bytes of the points file the server has already received.
    public var sent: UInt64 = 0
    /// Whose walk it is.
    public var user: String?
}

/// Walks on the phone's disk. Every point is appended to a file before anything else happens to it, so neither a
/// killed app nor an empty battery loses more than the last line. Each walk has a small `.json` and a `.points` file.
public actor WalkStore {
    public enum Outcome: Equatable, Sendable { case idle, later, signedOut, rejected(String) }

    private let dir: URL
    private var walks: [Walk] = []
    private var handle: FileHandle?
    private var sending = false
    public private(set) var every = 0.0
    /// So long nothing is sent after the server did not take the points. They wait on the disk and go together.
    public private(set) var pause = 0.0
    private var refused = 0

    /// Longer after every refusal, and never the same for two phones, or thousands would come back in one moment. After two minutes a searcher
    /// would soon count as lost. Without any answer it is most likely the signal, which may be back at once.
    static func pause(after e: APIError, times: Int, luck: Double = .random(in: 0.85...1.15)) -> Double {
        if e.code == 401 || e.code == 428 { return 0 }
        let most = e.code == nil ? 20_000.0 : 120_000
        return min(most, max(1000, e.wait ?? 5000 * pow(2, Double(min(times, 6) - 1)))) * luck
    }

    public init(dir: URL) throws {
        self.dir = dir
        // The phone is locked while recording, so the files must stay writable then.
        #if os(iOS)
        let protection: [FileAttributeKey: Any] = [.protectionKey: FileProtectionType.completeUntilFirstUserAuthentication]
        #else
        let protection: [FileAttributeKey: Any] = [:]
        #endif
        try FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true, attributes: protection)
        walks = try FileManager.default.contentsOfDirectory(at: dir, includingPropertiesForKeys: nil)
            .filter { $0.pathExtension == "json" }
            .compactMap { try? JSONDecoder().decode(Walk.self, from: Data(contentsOf: $0)) }
            .sorted { $0.started < $1.started }
    }

    private func file(_ w: Walk, _ ext: String) -> URL { dir.appendingPathComponent("\(w.once).\(ext)") }
    private func save(_ w: Walk) throws { try JSONEncoder().encode(w).write(to: file(w, "json"), options: .atomic) }
    private func update(_ once: String, _ change: (inout Walk) -> Void) throws {
        guard let i = walks.firstIndex(where: { $0.once == once }) else { return }
        change(&walks[i])
        try save(walks[i])
    }

    public var current: Walk? { walks.last { !$0.done } }

    public func start(caseId: String, mode: Mode, people: Int, user: String? = nil, at: Double = nowMs()) throws -> Walk {
        for w in walks where !w.done { try update(w.once) { $0.done = true } }
        let w = Walk(once: onceKey(), caseId: caseId, mode: mode, people: people, started: at, user: user)
        try Data().write(to: file(w, "points"))
        try save(w)
        walks.append(w)
        handle = nil
        return w
    }

    public func add(_ p: Fix) throws {
        guard let w = current else { return }
        if handle == nil {
            handle = try FileHandle(forWritingTo: file(w, "points"))
            // A line cut in half by an empty battery must not swallow the next one.
            if try handle!.seekToEnd() > 0 { try handle!.write(contentsOf: Data("\n".utf8)) }
        }
        try handle!.write(contentsOf: JSONEncoder().encode(p) + Data("\n".utf8))
    }

    public func finish() throws {
        guard let w = current else { return }
        try handle?.close()
        handle = nil
        try update(w.once) { $0.done = true }
    }

    public func points(of w: Walk) -> [Fix] { read(w, from: 0, max: .max).points }

    /// Number of points the server does not have yet.
    public func waiting(_ user: String? = nil) -> Int { walks.filter { !others($0, user) }.reduce(0) { $0 + read($1, from: $1.sent, max: .max).points.count } }

    private func others(_ w: Walk, _ user: String?) -> Bool { w.user != nil && w.user != user }
    /// A walk of somebody else who used this phone waits until they are back.
    private func first(_ user: String?) -> Walk? { walks.first { !others($0, user) } }
    public func left(_ user: String?) -> Bool { walks.contains { others($0, user) } }
    /// Deletes what somebody left here who can't, or won't, sign in again.
    public func forget(_ user: String?) { for w in walks.filter({ others($0, user) }) { remove(w.once) } }

    private func read(_ w: Walk, from: UInt64, max: Int) -> (points: [Fix], end: UInt64) {
        guard let h = try? FileHandle(forReadingFrom: file(w, "points")) else { return ([], from) }
        defer { try? h.close() }
        guard (try? h.seek(toOffset: from)) != nil, let data = try? h.readToEnd() else { return ([], from) }
        var points: [Fix] = [], end = from, rest = data[...]
        while points.count < max, let i = rest.firstIndex(of: 10) {
            if let p = try? JSONDecoder().decode(Fix.self, from: rest[rest.startIndex..<i]) { points.append(p) }
            end += UInt64(i - rest.startIndex + 1)
            rest = rest[(i + 1)...]
        }
        return (points, end)
    }

    /// Uploads the walks in the order they were made. Safe to call at any time and as often as you like.
    public func upload(to server: any Server, battery: Int?, user: String? = nil) async -> Outcome {
        guard !sending else { return .idle }
        sending = true
        defer { sending = false }
        while let f = first(user) {
            let once = f.once
            do {
                if f.sid == nil {
                    let w = f
                    struct Started: Decodable { let id: String }
                    let s: Started = try server.decode(await server.post("/api/cases/\(w.caseId)/sessions",
                        ["mode": w.mode.rawValue, "people": w.people, "once": w.once, "late": max(0, nowMs() - w.started)]))
                    try update(once) { $0.sid = s.id }
                }
                while true {
                    guard let w = first(user), let sid = w.sid else { break }
                    let (points, end) = read(w, from: w.sent, max: 400)
                    if points.isEmpty { break }
                    struct Answer: Decodable { let every: Double? }
                    let a: Answer = try server.decode(await server.post("/api/sessions/\(sid)/points", [
                        "now": nowMs(), "battery": battery.map { $0 as any Sendable } ?? NSNull(),
                        "points": points.map { ["lat": $0.lat, "lng": $0.lng, "acc": $0.acc, "t": $0.t] as [String: Double] },
                    ]))
                    (every, pause, refused) = (min(a.every ?? 0, 120_000), 0, 0)
                    try update(once) { $0.sent = end }
                }
                guard let w = first(user), w.done, let sid = w.sid else { return .idle }
                if !read(w, from: w.sent, max: 1).points.isEmpty { continue } // points that arrived in the meantime
                try await server.post("/api/sessions/\(sid)/stop")
                remove(once)
            } catch let e as APIError {
                if e.code == 401 { return .signedOut }
                if e.temporary { refused += 1; pause = Self.pause(after: e, times: refused); return .later }
                remove(once)
                return .rejected(e.message)
            } catch { return .later } // the disk is full, for example
        }
        return .idle
    }

    private func remove(_ once: String) {
        guard let i = walks.firstIndex(where: { $0.once == once }) else { return }
        if !walks[i].done { try? handle?.close(); handle = nil }
        for ext in ["json", "points"] { try? FileManager.default.removeItem(at: file(walks[i], ext)) }
        walks.remove(at: i)
    }
}

/// Thins the GPS stream and adds up what one walk has covered.
public struct Recorder: Sendable {
    public let mode: Mode
    public private(set) var last: Fix?
    public private(set) var meters = 0.0
    private var anchor: Fix?
    /// Where they went, fast or slow, in pieces: nobody knows the way over a gap.
    public private(set) var path: [[Fix]] = []
    /// The last stretch was travelling, not searching.
    public private(set) var fast = false
    /// Of the last stretch, km/h.
    public private(set) var speed = 0
    public init(mode: Mode) { self.mode = mode }

    /// nil: too close to the previous point to be worth keeping.
    public mutating func take(_ p: Fix) -> [Cell]? {
        if let last, p.t - last.t < 5000, Geo.distance(last, p) < 8 { return nil }
        let cells = Geo.searchedCells(last, p, mode)
        let step = Geo.walked(anchor, p, counted: !cells.isEmpty)
        (anchor, meters) = (step.anchor, meters + step.meters)
        if let last, p.t > last.t {
            let v = Geo.distance(last, p) / (p.t - last.t) * 1000
            fast = v > mode.maxSpeed && max(last.acc, p.acc) <= 40
            speed = Int((v * 3.6).rounded(.up)) // never "too fast: 50" where 50 is allowed
        }
        if p.acc <= 100 {
            if let end = path.last?.last, p.t - end.t <= 120_000 { path[path.count - 1].append(p) } else { path.append([p]) }
        }
        last = p
        return cells
    }
}
