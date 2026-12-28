import FirebaseCore
import FirebaseCrashlytics
import SwiftUI

/// Crash reports, only after a yes. Until then Firebase is not even started, so it stores nothing on the phone.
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

    static func start() { if crashes { apply() } }
    static func choose(crashes: Bool) {
        let before = Self.crashes
        saved.set(crashes, forKey: "crashes")
        guard crashes || FirebaseApp.app() != nil else { return }
        apply()
        if !before || !crashes { Crashlytics.crashlytics().deleteUnsentReports() } // what happened before the yes is not sent
    }
    private static func apply() {
        guard let options else { return }
        if FirebaseApp.app() == nil { FirebaseApp.configure(options: options) }
        Crashlytics.crashlytics().setCrashlyticsCollectionEnabled(crashes)
    }
}

/// Off until somebody turns it on.
struct Improve: View {
    @State private var crashes = Telemetry.crashes
    var body: some View {
        Form {
            Text(t("It is off until you turn it on, and everything works without it.")).listRowBackground(Color.clear).listRowInsets(EdgeInsets(top: 0, leading: 4, bottom: 0, trailing: 4))
            Section { Toggle(t("Send crash reports"), isOn: $crashes) }
                footer: { Text(t("When the app stops working: what went wrong, the type of the phone and a random number. Deleted after 90 days.")) }
            Section {} footer: { Text(t("Google (Firebase) processes them for us. You can change this any time in your profile.")) }
        }
        .onChange(of: crashes) { Telemetry.choose(crashes: crashes) }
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
                Text(t("You can let the app send crash reports. Nothing is sent unless you say yes.")).font(.subheadline).foregroundStyle(.secondary)
                HStack { Button(t("No, thanks")) { asked = true }; Button(t("Choose")) { choosing = true } }.buttonStyle(.bordered).buttonBorderShape(.capsule)
            }.padding(.vertical, 4)
                .sheet(isPresented: $choosing, onDismiss: { asked = true }) { Page(title: t("Help improve the app")) { Improve() } }
        }
    }
}
