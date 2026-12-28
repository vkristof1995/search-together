import CoreLocation
import SearchCore
import SwiftUI

/// Against noise: who may write how much, and what the team does with too many similar reports.

private let waits = [0, 30, 60, 300, 900]
private func wait(_ n: Int) -> String { n == 0 ? t("No waiting") : n < 60 ? t("{n} seconds", ["n": n]) : t("{n} minutes", ["n": n / 60]) }

struct RulesForm: View {
    @Environment(Model.self) private var model
    @State private var team = false
    @State private var slow = 0
    @State private var reports = 0
    var body: some View {
        FormPage(title: t("Chat and reports"), button: t("Save"), submit: {
            var body: [String: any Sendable] = ["reports": reports]
            if model.live?.chats == true { body["team"] = team; body["slow"] = slow }
            return await model.act("POST", "rules", body)
        }) {
            Section {
                if model.live?.chats == true {
                    Picker(t("Who writes in the common chat"), selection: $team) { Text(t("Everyone")).tag(false); Text(t("Only the team")).tag(true) }
                    Picker(t("Between two messages of the same person"), selection: $slow) { ForEach(waits, id: \.self) { Text(wait($0)).tag($0) } }
                }
                Picker(t("Reports from one person in an hour"), selection: $reports) { ForEach([0, 1, 3, 10], id: \.self) { Text($0 == 0 ? t("No limit") : "\($0)").tag($0) } }
            } footer: { Text(t("Calls for help and “found” always get through.")) }
        }.halfSheet().onAppear { if let r = model.live?.rules { (team, slow, reports) = (r.team, r.slow, r.reports) } }
    }
}

/// Somebody who writes too much: for how long they may not. -1 leaves it as it is.
struct MuteForm: View {
    @Environment(Model.self) private var model
    let user: String, name: String
    @State private var chat = 0
    @State private var pins = 0
    private func until(_ what: KeyPath<Mute, Double>) -> Double? { model.live?.muted(user, what) }
    var body: some View {
        FormPage(title: who(name), button: t("Save"), submit: {
            var body: [String: any Sendable] = [:]
            if chat > 0 || chat == 0 && until(\.chat) != nil { body["chat"] = chat }
            if pins > 0 || pins == 0 && until(\.pins) != nil { body["pins"] = pins }
            guard !body.isEmpty else { return true }
            body["user_id"] = user
            return await model.act("POST", "mutes", body)
        }) {
            Section {
                choice("Common chat", $chat, until(\.chat))
                choice("Reports", $pins, until(\.pins))
            } footer: { Text(t("Calls for help and “found” always get through. They see that they are muted, and until when.")) }
        }.halfSheet().onAppear { if until(\.chat) != nil { chat = -1 }; if until(\.pins) != nil { pins = -1 } }
    }
    private func choice(_ title: String, _ value: Binding<Int>, _ now: Double?) -> some View {
        Picker(t(title), selection: value) {
            if let now { Text(t("Muted until {when}", ["when": when(now)])).tag(-1) }
            Text(t("Allowed")).tag(0); Text(t("Not for an hour")).tag(1); Text(t("Not for a day")).tag(24); Text(t("Not for a week")).tag(168)
        }
    }
}

/// The message the team wants everybody to see, above the common chat.
struct PinnedMessage: View {
    @Environment(Model.self) private var model
    let m: Rules.Pinned, staff: Bool, goTo: (CLLocationCoordinate2D) -> Void
    @State private var whole = false
    var body: some View {
        HStack(spacing: 10) {
            Image(systemName: "pin.fill").foregroundStyle(.tint)
            Button {
                if (m.text ?? "").isEmpty, let lat = m.lat, let lng = m.lng { goTo(.init(latitude: lat, longitude: lng)) } else { withAnimation { whole.toggle() } }
            } label: {
                VStack(alignment: .leading, spacing: 4) {
                    Text(who(m.author)).font(.footnote.bold()).foregroundStyle(.secondary)
                    Text(m.text.flatMap { $0.isEmpty ? nil : $0 } ?? (m.photo != nil ? t("Photo") : t("I am here"))).lineLimit(whole ? nil : 2).multilineTextAlignment(.leading)
                    if whole, let f = m.photo { Picture(name: f) { $0.resizable().scaledToFit() } placeholder: { ProgressView() }.frame(maxHeight: 240).clipShape(.rect(cornerRadius: 12)) }
                }.frame(maxWidth: .infinity, alignment: .leading).contentShape(.rect)
            }.buttonStyle(.plain)
            if staff { Button { Task { await model.act("POST", "rules", ["pinned": NSNull()]) } } label: { Image(systemName: "xmark").frame(width: 32, height: 32) }.accessibilityLabel(t("Unpin")) }
        }.padding(.horizontal, 14).padding(.vertical, 8)
    }
}

/// Stands where the field for writing would be, and says why there is none.
struct Silenced: View {
    @Environment(Model.self) private var model
    let live: Live, until: Double?
    @State private var writing = false
    var body: some View {
        VStack(spacing: 8) {
            Text(live.rules?.team == true ? t("Only the team writes here now.") : t("The team stopped your messages until {when}.", ["when": when(until ?? 0)])).foregroundStyle(.secondary).multilineTextAlignment(.center)
            if live.can.direct == true, model.me?.id != nil { Button(t("Write to the team"), systemImage: "bubble.left.and.bubble.right") { writing = true }.buttonStyle(.bordered).buttonBorderShape(.capsule) }
        }.frame(maxWidth: .infinity).padding(14).background(.bar)
            .sheet(isPresented: $writing) { if let id = model.me?.id { TalkPage(with: id, name: "").environment(model) } }
    }
}

/// Which of the similar reports stays on the map: first the ones that tell the most.
struct MergeForm: View {
    @Environment(Model.self) private var model
    @Environment(\.dismiss) private var dismiss
    let pins: [Pin], done: () -> Void
    var body: some View {
        Page(title: t("Which one should stay?")) {
            List {
                Section {
                    ForEach(pins.sorted { ($0.photo != nil ? 1 : 0, $0.text?.count ?? 0) > ($1.photo != nil ? 1 : 0, $1.text?.count ?? 0) }) { p in
                        Button { Task { if await model.act("POST", "pins/merge", ["ids": pins.map(\.id), "into": p.id]) { dismiss(); done() } } } label: { PinLine(p: p) }.buttonStyle(.plain)
                    }
                } footer: { Text(t("The others disappear from the map, and you find them in this one. You can separate them again.")) }
            }
        }.halfSheet()
    }
}

struct PinLine: View {
    let p: Pin
    var body: some View {
        HStack(spacing: 12) {
            Image(systemName: PinLook.icons[p.type] ?? "info.circle").font(.title3).foregroundStyle(p.type == "sos" && ["open", "verified"].contains(p.status) ? Color(.red) : Color(.violet)).frame(width: 32)
            VStack(alignment: .leading, spacing: 2) {
                Text(p.text.flatMap { $0.isEmpty ? nil : $0 } ?? t(PinLook.names[p.type] ?? "Other")).lineLimit(2)
                Text(["\(when(p.t))", t(PinLook.states[p.status] ?? ""), (p.same ?? 0) > 0 ? t("{n} similar", ["n": p.same!]) : ""].filter { !$0.isEmpty }.joined(separator: " · ")).font(.footnote).foregroundStyle(.secondary)
            }
            Spacer(minLength: 0)
            if p.photo != nil { Image(systemName: "photo").foregroundStyle(.secondary).accessibilityLabel(t("Photo")) }
        }.contentShape(.rect)
    }
}
