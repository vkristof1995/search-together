import SearchCore
import SwiftUI

/// What the app can do, on one page. It opens by itself the first time and stays in the profile.
/// The team's one is also the description of a moderator's task, and every line of it opens the thing it is about.
struct Guide: View {
    enum Try: String, CaseIterable { case reports, area, call, people, notice, messages, layers, privacy }
    @Environment(\.dismiss) private var dismiss
    @State var team: Bool
    var both = true
    var start: ((Try) -> Void)?
    var admin = false
    @AppStorage("tried") private var tried = ""

    private static let search = [
        ("figure.walk", "Search with the phone in your pocket", "Press the big button when you set off. The map shows where you have been, so nobody walks there twice."),
        ("camera.fill", "Seen or found something?", "Send a report with a photo. Leave everything where it is."),
        ("light.beacon.max.fill", "Found the person, or somebody is in danger?", "Call 112 first, then tell the team in the app."),
        ("hand.raised.fill", "The team may ask you", "If you offer help, they can ask you to go somewhere. You decide every time."),
        ("bell.fill", "Everything important is behind the bell", "Announcements, requests and messages."),
        ("wifi.slash", "No signal? Just go on", "Your phone keeps everything and sends it later."),
    ]
    private static let lead: [(Try, String, String, String)] = [
        (.reports, "checkmark.seal.fill", "Check the reports", "Confirm what is true and rule out the rest, so that searchers only see what helps."),
        (.area, "skew", "Say where to search", "Draw areas on the map. Searchers take them, and you see how much is covered."),
        (.call, "person.wave.2.fill", "Ask for what is needed", "Show the place and what is needed. The app asks the nearest people by itself."),
        (.people, "person.2.fill", "Know your people", "Call or write to anyone, approve volunteers, and ban who does harm."),
        (.notice, "megaphone.fill", "Tell everybody", "An announcement reaches every searcher at once."),
        (.messages, "bubble.left.and.bubble.right.fill", "Talk to the team", "The team has its own chat, and private conversations with helpers."),
        (.layers, "square.3.layers.3d", "Read the map", "Choose what the map shows: covered ground, people, reports, areas."),
        (.privacy, "eye.fill", "Decide who sees what", "Admins only. Private details can stay with the team."),
    ]
    var body: some View {
        NavigationStack {
            List {
                Section {
                    if both { Picker("", selection: $team) { Text(t("Searchers")).tag(false); Text(t("Team")).tag(true) }.pickerStyle(.segmented).labelsHidden() }
                    Text(t(team ? "You keep the search in order: check what comes in, decide where to look, and send people where they are needed." : "You can start in half a minute. This is all you need to know."))
                        .font(.headline).frame(maxWidth: .infinity, alignment: .leading)
                    if team, start != nil { Text(t("Tap a line to try it. Nothing is sent until you save.")).font(.subheadline).foregroundStyle(.secondary) }
                }.listRowBackground(Color.clear).listRowSeparator(.hidden).listRowInsets(EdgeInsets(top: 4, leading: 4, bottom: 4, trailing: 4))
                Section {
                    if team {
                        ForEach(Self.lead.filter { admin || start == nil || $0.0 != .privacy }, id: \.0) { what, icon, title, text in
                            if let start {
                                Button { tried += what.rawValue + " "; start(what) } label: { line(icon, title, text, done: tried.contains(what.rawValue)) }.buttonStyle(.plain)
                            } else { line(icon, title, text) }
                        }
                    } else { ForEach(Self.search, id: \.0) { line($0.0, $0.1, $0.2) } }
                }
            }
            .contentMargins(.top, 8, for: .scrollContent).listSectionSpacing(.compact)
            .navigationTitle(t(team ? "The team’s work" : "How to search")).navigationBarTitleDisplayMode(.inline)
            .bottomBar { Button { dismiss() } label: { Text(t("Got it")).font(.headline).frame(maxWidth: .infinity).padding(.vertical, 6) }.buttonStyle(.borderedProminent).buttonBorderShape(.capsule).padding(.horizontal, 20).padding(.vertical, 10).keyboardShortcut(.defaultAction) }
        }
    }
    private func line(_ icon: String, _ title: String, _ text: String, done: Bool? = nil) -> some View {
        HStack(alignment: .center, spacing: 14) {
            Image(systemName: icon).font(.title3).foregroundStyle(.tint).frame(width: 32).accessibilityHidden(true)
            VStack(alignment: .leading, spacing: 2) { Text(t(title)).font(.headline); Text(t(text)).font(.subheadline).foregroundStyle(.secondary) }
            Spacer(minLength: 0)
            if let done { Image(systemName: done ? "checkmark.circle.fill" : "chevron.forward").foregroundStyle(done ? AnyShapeStyle(.green) : AnyShapeStyle(.tertiary)).accessibilityLabel(done ? t("Done") : "") }
        }.padding(.vertical, 2).contentShape(.rect)
    }
}
