import Foundation

public struct APIError: Error, Equatable, Sendable {
    /// nil: no answer at all.
    public let code: Int?
    public let message: String
    public let params: [String: String]
    /// The server is busy and said when to come back, in milliseconds.
    public let wait: Double?
    public init(code: Int?, message: String, params: [String: String] = [:], wait: Double? = nil) { (self.code, self.message, self.params, self.wait) = (code, message, params, wait) }
    public static let offline = APIError(code: nil, message: "Can’t reach the server")
    /// Worth sending again later. Everything else in the 4xx range is final.
    public var temporary: Bool { guard let code else { return true }; return code == 401 || code == 428 || code == 429 || code >= 500 }
}

public protocol Server: Sendable {
    func send(_ method: String, _ path: String, _ body: Data?) async throws -> Data
}

public final class HTTPServer: Server {
    public let base: URL
    private let session: URLSession
    private let live: URLSession

    /// `userAgent` must contain the word iPhone or iPad: the list of signed-in devices is made from it.
    public init(base: URL, userAgent: String) {
        self.base = base
        let c = URLSessionConfiguration.default // keeps the sign-in cookie in the app's own storage
        c.httpAdditionalHeaders = ["User-Agent": userAgent]
        c.timeoutIntervalForRequest = 20
        c.requestCachePolicy = .reloadIgnoringLocalCacheData
        session = URLSession(configuration: c)
        c.timeoutIntervalForRequest = 40 // the server sends a ping every 15 seconds
        c.timeoutIntervalForResource = 86_400
        live = URLSession(configuration: c)
    }

    /// The server may live under a path of its own (https://example.org/search), so the path is added to the address.
    public func url(_ path: String) -> URL { URL(string: base.absoluteString.trimmingCharacters(in: ["/"]) + path)! }

    public func send(_ method: String, _ path: String, _ body: Data?) async throws -> Data {
        var r = URLRequest(url: url(path))
        r.httpMethod = method
        r.httpBody = body
        if path == "/api/photos" { r.timeoutInterval = 120 }
        if path == "/api/videos" { r.timeoutInterval = 900 }
        let data: Data, response: URLResponse
        do { (data, response) = try await session.data(for: r) } catch { throw APIError(code: nil, message: APIError.offline.message, params: ["why": error.localizedDescription]) }
        let code = (response as? HTTPURLResponse)?.statusCode ?? 0
        guard (200..<300).contains(code) else {
            let o = (try? JSONSerialization.jsonObject(with: data)) as? [String: Any]
            let params = (o?["params"] as? [String: Any])?.mapValues { "\($0)" } ?? [:]
            throw APIError(code: code, message: o?["error"] as? String ?? "Error ({code})", params: o?["error"] == nil ? ["code": "\(code)"] : params,
                           wait: (response as? HTTPURLResponse)?.value(forHTTPHeaderField: "Retry-After").flatMap(Double.init).map { $0 * 1000 })
        }
        return data
    }

    /// Server-sent events until the connection breaks.
    public func events(_ caseId: String) -> AsyncThrowingStream<(name: String, data: Data), Error> {
        let request = URLRequest(url: url("/api/cases/\(caseId)/stream")), live = live
        return AsyncThrowingStream { out in
            let task = Task {
                do {
                    let (bytes, response) = try await live.bytes(for: request)
                    let code = (response as? HTTPURLResponse)?.statusCode
                    if code == 404 { throw APIError(code: 404, message: "No such search", params: [:]) } // deleted, so trying again is pointless
                    guard code == 200 else { throw APIError.offline }
                    var name = ""
                    for try await line in bytes.lines { // skips empty lines; the server sends every event as one data line
                        if line.hasPrefix("event: ") { name = String(line.dropFirst(7)) }
                        else if line.hasPrefix("data: ") { out.yield((name, Data(line.dropFirst(6).utf8))) }
                    }
                    out.finish()
                } catch { out.finish(throwing: error) }
            }
            out.onTermination = { _ in task.cancel() }
        }
    }
}

public extension Server {
    func get<T: Decodable>(_ path: String, as type: T.Type = T.self) async throws -> T { try decode(await send("GET", path, nil)) }
    @discardableResult func post(_ path: String, _ body: [String: any Sendable] = [:], method: String = "POST") async throws -> Data {
        try await send(method, path, JSONSerialization.data(withJSONObject: body))
    }
    func decode<T: Decodable>(_ data: Data) throws -> T {
        do { return try JSONDecoder().decode(T.self, from: data) } catch { throw APIError(code: 500, message: "Server error") }
    }
}

/// The server stores things with the same key only once, so sending again after a lost answer is safe.
public func onceKey() -> String { UUID().uuidString.replacingOccurrences(of: "-", with: "").lowercased() }
public func nowMs() -> Double { (Date().timeIntervalSince1970 * 1000).rounded() }
