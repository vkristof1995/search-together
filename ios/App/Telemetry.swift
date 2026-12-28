import FirebaseAnalytics
import FirebaseCore
import FirebaseCrashlytics
import SwiftUI

/// Crash reports and usage data, each only after its own yes. Until then Firebase is not even started, so it stores nothing on the phone.
/// Whoever builds the app without a Firebase project has none of this, and is never asked.
@MainActor enum Telemetry {
    private static let options: FirebaseOptions? = {
        let x = { (key: String) in (Bundle.main.object(forInfoDictionaryKey: key) as? String).flatMap { $0.isEmpty ? nil : $0 } }
        guard let app = x("TelemetryApp"), let key = x("TelemetryKey"), let project = x("TelemetryProject") else { return nil }
        let o = FirebaseOptions(googleAppID: app, gcmSenderID: String(app.split(separator: ":")[1]))
        (o.apiKey, o.projectID) = (key, project)
        return o
    }()
    static var offered: Bool { options != nil }
    private static let saved = UserDefaults.standard
    static var crashes: Bool { saved.bool(forKey: "crashes") }
    static var usage: Bool { saved.bool(forKey: "usage") }

    static func start() { if crashes || usage { apply() } }
    static func choose(crashes: Bool, usage: Bool) {
        let before = Self.crashes
        saved.set(crashes, forKey: "crashes"); saved.set(usage, forKey: "usage")
        guard crashes || usage || FirebaseApp.app() != nil else { return }
        apply()
        if !before || !crashes { Crashlytics.crashlytics().deleteUnsentReports() } // what happened before the yes is not sent
        if !usage { Analytics.resetAnalyticsData() }
    }
    private static func apply() {
        guard let options else { return }
        if FirebaseApp.app() == nil { FirebaseApp.configure(options: options) }
        Crashlytics.crashlytics().setCrashlyticsCollectionEnabled(crashes)
        Analytics.setAnalyticsCollectionEnabled(usage)
    }
    /// Only the name of the function that was used: never a text, a place or a person.
    static func used(_ what: String) {
        guard offered, usage else { return }
        Analytics.logEvent(String("use_\(what)".filter { $0.isASCII && ($0.isLetter || $0 == "_") }.prefix(40)), parameters: nil)
    }
}

/// The two choices. Off until somebody turns them on.
struct Improve: View {
    @State private var crashes = Telemetry.crashes
    @State private var usage = Telemetry.usage
    var body: some View {
        Form {
            Text(t("Both are off until you turn them on, and everything works without them.")).listRowBackground(Color.clear).listRowInsets(EdgeInsets(top: 0, leading: 4, bottom: 0, trailing: 4))
            Section { Toggle(t("Send crash reports"), isOn: $crashes) }
                footer: { Text(t("When the app stops working: what went wrong, the type of the phone and a random number. Deleted after 90 days.")) }
            Section { Toggle(t("Send usage data"), isOn: $usage) }
                footer: { Text(t("Which functions are used and how often, the type of the phone, the country and a random number. Never what you write, where you are or whom you are looking for.")) }
            Section {} footer: { Text(t("Google (Firebase) processes them for us. You can change this any time in your profile.")) }
        }
        .onChange(of: crashes) { Telemetry.choose(crashes: crashes, usage: usage) }
        .onChange(of: usage) { Telemetry.choose(crashes: crashes, usage: usage) }
        .navigationTitle(t("Help improve the app")).navigationBarTitleDisplayMode(.inline)
    }
}
/// Asked once, on the first page and not during a search. No answer means no.
struct AskToImprove: View {
    @AppStorage("askedToImprove") private var asked = false
    @State private var choosing = false
    var body: some View {
        if Telemetry.offered, !asked {
            VStack(alignment: .leading, spacing: 10) {
                Text(t("Help improve the app")).font(.headline)
                Text(t("You can let the app send crash reports and usage data. Nothing is sent unless you say yes.")).font(.subheadline).foregroundStyle(.secondary)
                HStack { Button(t("No, thanks")) { asked = true }; Button(t("Choose")) { choosing = true } }.buttonStyle(.bordered).buttonBorderShape(.capsule)
            }.padding(.vertical, 4)
                .sheet(isPresented: $choosing, onDismiss: { asked = true }) { Page(title: t("Help improve the app")) { Improve() } }
        }
    }
}
