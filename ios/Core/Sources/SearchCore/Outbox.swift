import Foundation

/// MP4 and MOV files say so in their first bytes.
public func isVideo(_ d: Data) -> Bool { d.count > 12 && d.dropFirst(4).prefix(4).elementsEqual("ftyp".utf8) }

/// Reports and messages. Everything is written to disk first and removed when the server has it. `calls`: for calls for help and finds.
public actor Outbox {
    /// `photo` is how older versions kept it. Now it is a file beside the item, so that looking what is here does not read whole videos.
    private struct Item: Codable { let path: String, body: Data, photo: Data?, at: Double; var user: String?, refused: Bool?, file: Bool? }
    private let dir: URL, calls: Bool, patience: Double
    private var busy: Set<Bool> = [], count = 0
    /// The server did not know who is sending: signed out from another device.
    public private(set) var signedOut = false

    /// `patience`: seconds a call waits for its picture.
    public init(dir: URL, calls: Bool = false, patience: Double = 20) throws {
        (self.dir, self.calls, self.patience) = (dir, calls, patience)
        try FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
    }

    private func files() -> [URL] {
        ((try? FileManager.default.contentsOfDirectory(at: dir, includingPropertiesForKeys: nil)) ?? []).filter { $0.pathExtension.isEmpty }.sorted { $0.lastPathComponent < $1.lastPathComponent }
    }
    private func read(_ f: URL) -> Item? { try? JSONDecoder().decode(Item.self, from: Data(contentsOf: f)) }
    private func beside(_ f: URL) -> URL { f.appendingPathExtension("file") }
    private func delete(_ f: URL) { try? FileManager.default.removeItem(at: f); try? FileManager.default.removeItem(at: beside(f)) }
    private func others(_ i: Item, _ user: String?) -> Bool { i.user != nil && i.user != user }

    public func count(_ user: String? = nil) -> Int { files().compactMap(read).filter { $0.refused != true && !others($0, user) }.count }
    /// Everything that is here, whoever it belongs to and whether it can still be sent or not.
    public func all() -> Int { files().count }
    /// Whether something of somebody else is still here.
    public func left(_ user: String?) -> Bool { files().compactMap(read).contains { others($0, user) } }
    /// Whether something would still go if its sender signed in.
    public func asleep(_ user: String?) -> Bool { files().compactMap(read).contains { $0.refused != true && others($0, user) } }
    public func forget(_ user: String?) { for f in files() { if let i = read(f), others(i, user) { delete(f) } } }
    /// Forgets what will not be sent any more.
    public func dismiss(_ user: String?) { for f in files() { if let i = read(f), i.refused != true, !others(i, user) { continue }; delete(f) } }
    public func known() { signedOut = false }

    /// `photo`: JPEG or MP4, already small and without metadata. `user`: whoever uses this phone next must not send it in their own name.
    /// Returns the key by which what belongs to it can follow.
    @discardableResult public func add(_ path: String, _ body: [String: any Sendable], photo: Data? = nil, user: String? = nil) throws -> String {
        var body: [String: Any] = body
        let key = onceKey()
        body["once"] = key
        count += 1
        let item = Item(path: path, body: try JSONSerialization.data(withJSONObject: body), photo: nil, at: nowMs(), user: user, file: photo != nil)
        let f = dir.appendingPathComponent("\(Int(item.at))-\(String(format: "%04d", count % 10_000))-\(key.prefix(6))") // in the order they were added, within a millisecond too
        try photo?.write(to: beside(f), options: .atomic) // first, so an item never exists without its picture
        try JSONEncoder().encode(item).write(to: f, options: .atomic)
        return key
    }

    /// A call must not wait for its picture on a weak signal, so it goes without.
    private func upload(_ photo: Data, to server: any Server) async throws -> String? {
        struct Uploaded: Decodable { let photo: String }
        let send: @Sendable () async throws -> String = { (try server.decode(await server.send("POST", isVideo(photo) ? "/api/videos" : "/api/photos", photo)) as Uploaded).photo }
        guard calls else { return try await send() }
        let patience = patience
        return await withTaskGroup(of: String?.self) { g in
            g.addTask { try? await send() }
            g.addTask { try? await Task.sleep(for: .seconds(patience)); return nil }
            let first = await g.next() ?? nil
            g.cancelAll()
            return first
        }
    }

    /// Returns the messages of what the server refused for good.
    public func flush(to server: any Server, user: String? = nil) async -> [String] {
        guard calls else { return await lane(server, user, nil) }
        // Whoever needs help does not wait behind somebody who was found, nor behind the picture of it.
        async let help = lane(server, user, true)
        async let found = lane(server, user, false)
        return await help + found
    }

    /// `sos`: only calls for help, or only the rest. nil: everything.
    private func lane(_ server: any Server, _ user: String?, _ sos: Bool?) async -> [String] {
        guard busy.insert(sos == true).inserted else { return [] }
        defer { busy.remove(sos == true) }
        var refused: [String] = []
        for f in files() {
            guard var item = read(f), var body = try? JSONSerialization.jsonObject(with: item.body) as? [String: Any] else { if sos != true { delete(f) }; continue }
            if let sos, (body["type"] as? String == "sos") != sos { continue }
            if item.refused == true || others(item, user) { continue }
            do {
                if let photo = item.photo ?? (item.file == true ? try? Data(contentsOf: beside(f), options: .mappedIfSafe) : nil), let name = try await upload(photo, to: server) { body["photo"] = name }
                body["late"] = max(0, nowMs() - item.at)
                _ = try await server.send("POST", item.path, JSONSerialization.data(withJSONObject: body))
            } catch {
                guard let e = error as? APIError else { return refused }
                if e.code == 401 { signedOut = true }
                if e.temporary { return refused }
                refused.append(e.message)
                // Nobody may believe that a call for help has arrived because the warning went away.
                if calls { item.refused = true; try? JSONEncoder().encode(item).write(to: f, options: .atomic); continue }
            }
            delete(f)
        }
        return refused
    }
}
