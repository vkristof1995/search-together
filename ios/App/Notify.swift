import CoreLocation
import SearchCore
import SwiftUI
import UserNotifications

/// Apple's side of notifications. What they are about is decided on the server, topic by topic.
@MainActor final class Push: NSObject, UIApplicationDelegate, @preconcurrency UNUserNotificationCenterDelegate {
    /// Sends an answer given under a notification, and returns what the person has to know about it.
    static var answer: ((_ case: String, _ order: String, _ status: String) async -> (title: String, text: String)?)?
    /// Sends a message written under a notification.
    static var reply: ((_ case: String, _ with: String, _ text: String) async -> Void)?
    /// Whether this conversation is on the screen already.
    static var quiet: ((_ with: String) -> Bool)?
    static var token: ((String?) -> Void)?
    /// Set when the app starts from a notification, before there is anybody to open it.
    private static var early: URL?
    static var opened: ((URL) -> Void)? { didSet { if let u = early { early = nil; opened?(u) } } }

    func application(_ app: UIApplication, didFinishLaunchingWithOptions options: [UIApplication.LaunchOptionsKey: Any]? = nil) -> Bool {
        let center = UNUserNotificationCenter.current()
        center.delegate = self
        // Under a request it can be answered without opening the app. The names come with the notification: docs/api.md.
        center.setNotificationCategories(Set(([["accepted": "I’m going", "declined": "I can’t"], ["also": "I’m going too", "declined": "I can’t"], ["accepted": "Still on it", "done": "Done"]] as [KeyValuePairs<String, String>]).map { names in
            UNNotificationCategory(identifier: names.map(\.key).joined(separator: "-"), actions: names.map { UNNotificationAction(identifier: $0.key, title: t($0.value)) }, intentIdentifiers: [])
        } + [UNNotificationCategory(identifier: "reply", actions: [UNTextInputNotificationAction(identifier: "reply", title: t("Reply"), textInputButtonTitle: t("Send"), textInputPlaceholder: t("Message"))], intentIdentifiers: [])]))
        return true
    }
    func application(_ app: UIApplication, didRegisterForRemoteNotificationsWithDeviceToken token: Data) { Self.token?(token.map { String(format: "%02x", $0) }.joined()) }
    func application(_ app: UIApplication, didFailToRegisterForRemoteNotificationsWithError error: any Error) { Self.token?(nil) }
    func userNotificationCenter(_ center: UNUserNotificationCenter, willPresent n: UNNotification) async -> UNNotificationPresentationOptions {
        if let with = n.request.content.userInfo["with"] as? String, Self.quiet?(with) == true { [] } else { [.banner, .list, .sound] }
    }
    func userNotificationCenter(_ center: UNUserNotificationCenter, didReceive r: UNNotificationResponse) async {
        let about = r.notification.request.content.userInfo
        if ["accepted", "also", "declined", "done"].contains(r.actionIdentifier), let id = about["case"] as? String, let order = about["order"] as? String {
            guard let news = await Self.answer?(id, order, r.actionIdentifier) else { return }
            let note = UNMutableNotificationContent()
            (note.title, note.body, note.userInfo) = (news.title, news.text, ["url": "/s/\(id)"])
            try? await center.add(UNNotificationRequest(identifier: order, content: note, trigger: nil))
            return
        }
        let with = about["with"] as? String
        if let written = r as? UNTextInputNotificationResponse, let id = about["case"] as? String, let with {
            let text = written.userText.trimmingCharacters(in: .whitespacesAndNewlines)
            if !text.isEmpty { await Self.reply?(id, with, text) }
            return
        }
        guard let path = about["url"] as? String, path.hasPrefix("/"), var u = URL(string: path) else { return }
        if let with { u.append(queryItems: [URLQueryItem(name: "with", value: with)]) }
        if let open = Self.opened { open(u) } else { Self.early = u }
    }

    static func blocked() async -> Bool { await UNUserNotificationCenter.current().notificationSettings().authorizationStatus == .denied }
    static func allow() async -> Bool { (try? await UNUserNotificationCenter.current().requestAuthorization(options: [.alert, .sound, .badge])) == true }
    /// The address of this phone at Apple, or nil without permission or connection.
    static func register() async -> String? {
        guard await allow() else { return nil }
        return await withCheckedContinuation { done in
            var open = true
            let finish = { (t: String?) in if open { open = false; done.resume(returning: t) } }
            token = finish
            UIApplication.shared.registerForRemoteNotifications()
            Task { try? await Task.sleep(for: .seconds(15)); finish(nil) }
        }
    }
}

struct Topic: Decodable, Identifiable { let id: String, on: Bool }
extension Topic {
    static let names = ["notice": "Announcements", "mine": "What concerns you", "safety": "Calls for help, dangers, meeting points", "tasks": "New areas and tasks",
                        "end": "Somebody was found, or the search is over", "chat": "Chat messages", "reports": "Confirmed reports", "progress": "Progress of the search", "team": "Work for the team"]
    func hint(_ role: String?) -> String? {
        switch id {
        case "mine": "The team needs you somewhere, your report was confirmed, you got a role"
        case "safety", "tasks": ["admin", "moderator", "family"].contains(role) ? nil : "Only near you, while you are searching"
        case "end": role == "family" ? "Off for relatives unless you turn it on: this news should come from a person, not from a phone." : nil
        case "progress": "Somebody goes out searching, an area is done"
        case "team": "Reports to check, offers, requests to join, lost signals"
        default: nil
        }
    }
}

private struct Obstacle: View {
    @Environment(Model.self) private var model
    @State private var blocked = false
    var body: some View {
        Group {
            if !model.canPush { Section { Label(t("This server can’t send notifications to the app yet."), systemImage: "bell.slash") } }
            else if blocked {
                Section { Label(t("Notifications are blocked. Allow them in the settings of your phone or browser."), systemImage: "bell.slash")
                    Link(t("Open Settings"), destination: URL(string: UIApplication.openNotificationSettingsURLString)!) }
            }
        }.task { blocked = await Push.blocked() }
    }
}

/// What to hear about in this search. Saving also turns notifications on for this phone.
struct Follow: View {
    @Environment(Model.self) private var model
    @State private var topics: [Topic] = []
    @State private var chosen: Set<String> = []
    var body: some View {
        FormPage(title: t("Notifications"), button: t("Save"), submit: {
            guard await model.act("POST", "follow", ["topics": Array(chosen)]) else { return false }
            if !model.pushOn, model.canPush { return await model.turnPush(true) }
            return true
        }) {
            Obstacle()
            Section(t("What do you want to hear about?")) {
                ForEach(topics) { x in
                    Toggle(isOn: Binding { chosen.contains(x.id) } set: { if $0 { chosen.insert(x.id) } else { chosen.remove(x.id) } }) {
                        Text(t(Topic.names[x.id] ?? x.id))
                        if let h = x.hint(model.live?.role) { Text(t(h)) }
                    }
                }
            }
        }.task {
            struct Answer: Decodable { let topics: [Topic] }
            guard let id = model.caseId else { return }
            await model.attempt {
                let a: Answer = try await model.server.get("/api/cases/\(id)/follow")
                topics = a.topics.filter { Topic.names[$0.id] != nil }
                chosen = Set(topics.filter(\.on).map(\.id))
                if chosen.isEmpty, !model.pushOn { chosen = ["notice", "mine"] } // has not taken part yet
            }
        }
    }
}

/// For this phone, and for searches that do not exist yet.
struct Notifications: View {
    @Environment(Model.self) private var model
    @State private var on = false
    @State private var km = 0
    @State private var busy = false
    var body: some View {
        Form {
            Obstacle()
            Section { Toggle(t("Notifications on this device"), isOn: $on).disabled(!model.canPush || busy) }
            Section { Picker(t("Tell me when somebody is missing or help is needed near me"), selection: $km) {
                Text(t("Off")).tag(0)
                ForEach([10, 25, 50, 100], id: \.self) { Text(t("Within {km} km", ["km": $0])).tag($0) }
            }.pickerStyle(.inline).disabled(busy || !model.pushOn && km == 0) } footer: { Text(t("Your place is stored rounded to about 5 km.")) }
        }
        .navigationTitle(t("Notifications"))
        .task {
            await model.attempt { let a: Around = try await model.server.get("/api/me/push"); km = a.nearby?.km ?? 0; saved = km }
            on = model.pushOn
        }
        .onChange(of: on) { _, now in if now != model.pushOn { Task { busy = true; _ = await model.turnPush(now); on = model.pushOn; busy = false } } }
        .onChange(of: km) { _, now in if now != saved { Task { busy = true; await save(now); busy = false } } }
    }
    @State private var saved = 0
    private func save(_ now: Int) async {
        if await model.near(now) { saved = now } else { km = saved }
    }
}
private struct Around: Decodable { struct Near: Decodable { let km: Int }; let nearby: Near? }

extension Model {
    /// Where this person wants to hear of missing people and of needed help. 0: nowhere.
    @discardableResult func near(_ km: Int) async -> Bool {
        await attempt {
            if km == 0 { try await server.post("/api/me/nearby", ["km": NSNull()]) }
            else {
                guard let p = await Place().now() else { throw APIError(code: 0, message: "Location access is blocked. Allow it in Settings.") }
                try await server.post("/api/me/nearby", ["km": km, "lat": p.latitude, "lng": p.longitude])
            }
            UserDefaults.standard.set(nowMs(), forKey: "nearAt")
        }
    }
    /// Asked once per profile, on the start screen. Whoever said yes is looked up again once a day, because people move.
    func checkNear() async {
        guard pushOn, let id = me?.id, nowMs() - UserDefaults.standard.double(forKey: "nearAt") > 86_400_000, let a: Around = try? await server.get("/api/me/push") else { return }
        if let km = a.nearby?.km {
            guard [.authorizedAlways, .authorizedWhenInUse].contains(CLLocationManager().authorizationStatus), let p = await Place().now() else { return }
            if (try? await server.post("/api/me/nearby", ["km": km, "lat": p.latitude, "lng": p.longitude])) != nil { UserDefaults.standard.set(nowMs(), forKey: "nearAt") }
        } else if !UserDefaults.standard.bool(forKey: "nearAsked \(id)"), caseId == nil, asking == nil, offer == nil, !starting {
            UserDefaults.standard.set(true, forKey: "nearAsked \(id)")
            askingNear = true
        }
    }
}

/// Where the phone is, asked once.
@MainActor private final class Place: NSObject, @preconcurrency CLLocationManagerDelegate {
    private let manager = CLLocationManager()
    private var done: CheckedContinuation<CLLocationCoordinate2D?, Never>?
    func now() async -> CLLocationCoordinate2D? {
        manager.delegate = self
        manager.desiredAccuracy = kCLLocationAccuracyKilometer
        return await withCheckedContinuation { done = $0; ask() }
    }
    private func ask() {
        switch manager.authorizationStatus {
        case .notDetermined: manager.requestWhenInUseAuthorization()
        case .denied, .restricted: finish(nil)
        default: manager.requestLocation()
        }
    }
    private func finish(_ p: CLLocationCoordinate2D?) { done?.resume(returning: p); done = nil }
    func locationManagerDidChangeAuthorization(_ m: CLLocationManager) { if done != nil, m.authorizationStatus != .notDetermined { ask() } }
    func locationManager(_ m: CLLocationManager, didUpdateLocations l: [CLLocation]) { finish(l.last?.coordinate) }
    func locationManager(_ m: CLLocationManager, didFailWithError e: any Error) { finish(nil) }
}
