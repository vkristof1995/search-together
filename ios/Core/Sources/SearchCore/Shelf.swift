import Foundation

/// What the server last said, in files, so that everything that was opened once can be opened without signal.
/// It belongs to one profile: whoever uses the phone next must not find it.
public struct Shelf: Sendable {
    private let dir: URL
    /// What changes a search, except for the movement of people: that is old a minute later.
    private static let kept: Set = ["case", "pins", "resources", "areas", "tasks", "grounds", "team", "offers", "needs", "stats", "searchers", "message", "unmessage", "direct", "undirect", "read", "cells"]
    private static let longest = 4_000_000

    public init(dir: URL) throws {
        self.dir = dir
        try FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
        var d = dir, v = URLResourceValues()
        v.isExcludedFromBackup = true
        try? d.setResourceValues(v)
    }
    private func file(_ key: String) -> URL { dir.appendingPathComponent(key.addingPercentEncoding(withAllowedCharacters: .alphanumerics) ?? "x") }
    private func files() -> [URL] { (try? FileManager.default.contentsOfDirectory(at: dir, includingPropertiesForKeys: [.contentModificationDateKey, .fileSizeKey])) ?? [] }
    private func date(_ f: URL) -> Double? { ((try? FileManager.default.attributesOfItem(atPath: f.path))?[.modificationDate] as? Date).map { ($0.timeIntervalSince1970 * 1000).rounded() } }

    /// A full phone only means that there is nothing to fall back on.
    public func put(_ key: String, _ data: Data) { try? data.write(to: file(key), options: .atomic) }
    public func get(_ key: String) -> Data? { try? Data(contentsOf: file(key)) }
    /// When it was saved.
    public func at(_ key: String) -> Double? { date(file(key)) }
    public func clear() { for f in files() { try? FileManager.default.removeItem(at: f) } }
    /// Personal details must not stay on a phone for ever, nor fill it.
    public func prune(days: Double = 30, bytes: Int = 200_000_000) {
        var room = bytes
        for (f, t) in files().map({ ($0, date($0) ?? 0) }).sorted(by: { $0.1 > $1.1 }) {
            room -= (try? f.resourceValues(forKeys: [.fileSizeKey]))?.fileSize ?? 0
            if room < 0 || nowMs() - t > days * 86_400_000 { try? FileManager.default.removeItem(at: f) }
        }
    }

    public func keep(_ id: String, whole: Data, cells: Data, searchers: Data, grid: Double?) {
        forget(id) // nothing of the old state may mix with the new one
        put("\(id) cells", cells); put("\(id) searchers", searchers); put("\(id) grid", Data("\(grid ?? Geo.oldGrid)".utf8))
        put("\(id) whole", whole)
    }
    /// What happened since. false: it has become too long, load the search again.
    public func note(_ id: String, _ event: String, _ data: Data) -> Bool {
        guard Self.kept.contains(event) else { return true }
        let f = file("\(id) news"), line = Data("\(Int(nowMs())) \(event) ".utf8) + data + Data("\n".utf8)
        guard let h = try? FileHandle(forWritingTo: f) else { try? line.write(to: f); return true }
        defer { try? h.close() }
        let size = (try? h.seekToEnd()) ?? 0
        try? h.write(contentsOf: line)
        return size < Self.longest
    }
    /// The search as this phone last saw it, and when that was.
    public func search(_ id: String) -> (live: Live, at: Double)? {
        guard let whole = get("\(id) whole"), let cells = get("\(id) cells"), let people = get("\(id) searchers"), var at = at("\(id) whole"),
              var live = try? Live(whole: whole, cells: cells, searchers: people, grid: get("\(id) grid").flatMap { Double(String(decoding: $0, as: UTF8.self)) }) else { return nil }
        for line in get("\(id) news")?.split(separator: UInt8(ascii: "\n")) ?? [] { // a line cut off by the end of the app is left out
            let p = line.split(separator: UInt8(ascii: " "), maxSplits: 2)
            guard p.count == 3, let t = Double(String(decoding: p[0], as: UTF8.self)), (try? live.apply(String(decoding: p[1], as: UTF8.self), Data(p[2]), at: t)) != nil else { continue }
            at = t
        }
        return (live, at)
    }
    public func forget(_ id: String) { for x in ["whole", "cells", "searchers", "grid", "news"] { try? FileManager.default.removeItem(at: file("\(id) \(x)")) } }
}
