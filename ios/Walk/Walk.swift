import XCTest

/// The hands of tools/walk.mjs on an iPhone or iPad: it asks for the next step, does it, and says what happened.
final class Walk: XCTestCase {
    private struct Step: Decodable { let `do`: String; var text: String?; var into: String?; var wait: Double? }
    private struct Trouble: Error { let text: String }
    private let app = XCUIApplication(bundleIdentifier: "org.searchtogether.app")
    private let board = XCUIApplication(bundleIdentifier: "com.apple.springboard")

    func testWalk() async throws {
        guard let to = ProcessInfo.processInfo.environment["WALK"], let next = URL(string: to) else { throw XCTSkip("started by tools/walk.mjs only") }
        continueAfterFailure = true
        var said: [String: String] = [:]
        while true {
            var r = URLRequest(url: next, timeoutInterval: 300); r.httpMethod = "POST"; r.httpBody = try JSONEncoder().encode(said)
            let step = try JSONDecoder().decode(Step.self, from: try await URLSession.shared.data(for: r).0)
            if step.do == "end" { return }
            said = await MainActor.run {
                do { return ["ok": try run(step)] } catch { return ["error": (error as? Trouble)?.text ?? "\(error)"] }
            }
        }
    }
    @MainActor private func run(_ s: Step) throws -> String {
        let text = s.text ?? ""
        switch s.do {
        case "start":
            app.launchArguments = ["-AppleLanguages", "(en)", "-AppleLocale", "en_US"]; app.launch()
        case "tap":
            let e = try find(text, s.wait ?? 10)
            if e.elementType == .switch { e.coordinate(withNormalizedOffset: .init(dx: 0.93, dy: 0.5)).tap() } // its text does nothing
            else if e.isHittable { e.tap() } else { e.coordinate(withNormalizedOffset: .init(dx: 0.5, dy: 0.5)).tap() }
        case "point": let p = text.split(separator: ",").compactMap { Double($0) }; app.coordinate(withNormalizedOffset: .zero).withOffset(CGVector(dx: p[0], dy: p[1])).tap() // for pages of the system, whose parts have no useful names
        case "hold": try find(text, s.wait ?? 10).press(forDuration: 1.5)
        case "see": _ = try find(text, s.wait ?? 10)
        case "gone":
            let end = Date().addingTimeInterval(s.wait ?? 10)
            while look(text) != nil { if Date() > end { throw Trouble(text: "still there: \(text)") }; usleep(300_000) }
        case "is": return look(text) == nil ? "" : "yes"
        case "type":
            let into = try find(s.into ?? "", s.wait ?? 10, fields: true); into.tap(); into.typeText(text)
        case "link": XCUIDevice.shared.system.open(URL(string: text)!)
        case "down": app.swipeUp(velocity: .slow)
        case "close": // with its button, or pulled down
            if let b = ["Close", "Done", "Cancel"].lazy.compactMap({ self.look($0) }).first(where: { $0.elementType == .button }) { b.tap(); break }
            let w = app.windows.firstMatch; w.coordinate(withNormalizedOffset: .init(dx: 0.5, dy: 0.12)).press(forDuration: 0.05, thenDragTo: w.coordinate(withNormalizedOffset: .init(dx: 0.5, dy: 0.95)))
        case "home": XCUIDevice.shared.press(.home)
        case "front": app.activate(); _ = app.wait(for: .runningForeground, timeout: 8)
        case "screen": return app.debugDescription
        case "shot": try app.screenshot().pngRepresentation.write(to: URL(fileURLWithPath: text))
        default: throw Trouble(text: "unknown step \(s.do)")
        }
        if s.do != "home", app.state != .runningForeground { throw Trouble(text: "the app is gone") }
        return ""
    }
    /// The system asks about the place and notifications whenever it likes.
    @MainActor private func answer() {
        let a = board.alerts.firstMatch
        guard a.exists else { return }
        for b in ["Allow While Using App", "Allow", "Open", "OK"] where a.buttons[b].exists { a.buttons[b].tap(); return }
    }
    @MainActor private func look(_ text: String, fields: Bool = false) -> XCUIElement? {
        let same = NSPredicate(format: fields ? "label == %@ OR placeholderValue == %@" : "label == %@ OR label BEGINSWITH %@", text, fields ? text : text + ",")
        let kinds: [XCUIElementQuery] = fields ? [app.textFields, app.textViews, app.searchFields, app.secureTextFields]
            : [app.buttons, app.switches, app.links, app.staticTexts, app.otherElements]
        for k in kinds { let all = k.matching(same); let n = all.count; for i in 0..<n where all.element(boundBy: i).isHittable { return all.element(boundBy: i) } }
        return nil
    }
    @MainActor private func find(_ text: String, _ wait: Double, fields: Bool = false) throws -> XCUIElement {
        let end = Date().addingTimeInterval(wait)
        while true {
            if let e = look(text, fields: fields) { return e }
            if app.state != .runningForeground, app.state != .runningBackground { throw Trouble(text: "the app is gone") }
            if Date() > end { throw Trouble(text: "not there: \(text)") }
            answer()
            if below(text, fields: fields) { app.coordinate(withNormalizedOffset: .init(dx: 0.5, dy: 0.5)).press(forDuration: 0.05, thenDragTo: app.coordinate(withNormalizedOffset: .init(dx: 0.5, dy: 0.25))) }
            usleep(300_000)
        }
    }
    /// There, but under the keyboard or the edge of the page.
    @MainActor private func below(_ text: String, fields: Bool) -> Bool {
        let same = NSPredicate(format: "label == %@ OR placeholderValue == %@", text, text)
        return (fields ? [app.textFields, app.textViews] : [app.buttons, app.switches]).contains { let e = $0.matching(same).firstMatch; return e.exists && e.frame.midY > app.frame.height * 0.5 }
    }
}
