import Foundation

/// Reports and messages. Everything is written to disk first and removed when the server has it.
public actor Outbox {
    private struct Item: Codable { let path: String, body: Data, photo: Data?, at: Double }
    private let dir: URL
    private var busy = false

    public init(dir: URL) throws {
        self.dir = dir
        try FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
    }

    private func files() -> [URL] {
        ((try? FileManager.default.contentsOfDirectory(at: dir, includingPropertiesForKeys: nil)) ?? []).sorted { $0.lastPathComponent < $1.lastPathComponent }
    }
    public var count: Int { files().count }

    /// `photo`: JPEG, already shrunk and without metadata.
    public func add(_ path: String, _ body: [String: any Sendable], photo: Data? = nil) throws {
        var body: [String: Any] = body
        body["once"] = onceKey()
        let item = Item(path: path, body: try JSONSerialization.data(withJSONObject: body), photo: photo, at: nowMs())
        try JSONEncoder().encode(item).write(to: dir.appendingPathComponent("\(Int(item.at))-\(onceKey().prefix(6))"), options: .atomic)
    }

    /// Returns the messages of what the server refused for good.
    public func flush(to server: any Server) async -> [String] {
        guard !busy else { return [] }
        busy = true
        defer { busy = false }
        var refused: [String] = []
        while let f = files().first {
            guard let item = try? JSONDecoder().decode(Item.self, from: Data(contentsOf: f)),
                  var body = try? JSONSerialization.jsonObject(with: item.body) as? [String: Any] else { try? FileManager.default.removeItem(at: f); continue }
            do {
                if let photo = item.photo {
                    struct Uploaded: Decodable { let photo: String }
                    let u: Uploaded = try server.decode(await server.send("POST", "/api/photos", photo))
                    body["photo"] = u.photo
                }
                body["late"] = max(0, nowMs() - item.at)
                _ = try await server.send("POST", item.path, JSONSerialization.data(withJSONObject: body))
            } catch {
                guard let e = error as? APIError, !e.temporary else { return refused }
                refused.append(e.message)
            }
            try? FileManager.default.removeItem(at: f)
        }
        return refused
    }
}
