import SearchCore
import SwiftUI

/// The bell, with the number of what is new.
struct Bell: View {
    @Environment(Model.self) private var model
    let open: () -> Void
    var body: some View {
        let n = model.unread.all
        Button { if model.joined { open() } else { model.asking = .join } } label: {
            Image(systemName: n > 0 ? "bell.badge" : "bell").symbolRenderingMode(n > 0 ? .multicolor : .monochrome)
        }.accessibilityLabel(t("Notifications")).accessibilityValue(n > 0 ? t("{n} new", ["n": n]) : "")
    }
}

/// Everything important in one place, also for who has notifications turned off. `go` closes it before something else opens.
struct Center: View {
    @Environment(Model.self) private var model
    @Environment(\.dismiss) private var dismiss
    @State private var messages = false
    @State private var choosing = false
    @State private var new: Set<String> = [] // what was unread when the list was opened
    var body: some View {
        NavigationStack {
            List { if messages { talks } else { notices } }
                .navigationTitle(messages ? t("Messages") : t("Notifications")).navigationBarTitleDisplayMode(.inline)
                .toolbar {
                    ToolbarItem(placement: .cancellationAction) { Button(t("Close")) { dismiss() }.keyboardShortcut(.cancelAction) }
                    ToolbarItem(placement: .primaryAction) { Button(t("What do you want to hear about?"), systemImage: "gearshape") { choosing = true } }
                }
                .safeAreaInset(edge: .top) {
                    Picker("", selection: $messages) {
                        Text(label("Notifications", model.unread.notices)).tag(false)
                        Text(label("Messages", model.unread.messages)).tag(true)
                    }.pickerStyle(.segmented).labelsHidden().padding(.horizontal, 16).padding(.vertical, 8)
                }
                .refreshable { await model.readNotices() }
                .task {
                    await model.readNotices()
                    if model.unread.notices == 0, model.unread.messages > 0 { messages = true }
                }
                .task(id: "\(messages) \(model.notices.map(\.t).max() ?? 0)") {
                    guard !messages else { return }
                    new.formUnion(model.notices.filter { $0.read != true }.map(\.id))
                    await model.sawNotices()
                }
                .navigationDestination(for: Room.self) { room in
                    switch room {
                    case .chat(let team): ChatView(team: team) { _ in dismiss() }.navigationTitle(t("Chat"))
                    case .talk(let with): TalkView(with: with)
                    }
                }
        }
        .sheet(isPresented: $choosing) { Group { if model.live != nil { Follow() } else { Page(title: t("Notifications")) { Notifications() } } }.environment(model) }
        .overlay(alignment: .top) { Toast() }
    }
    private enum Room: Hashable { case chat(team: Bool), talk(String?) }
    private func label(_ name: String, _ n: Int) -> String { t(name) + (n > 0 ? " · \(n)" : "") }

    @ViewBuilder private var notices: some View {
        if model.notices.isEmpty { ContentUnavailableView(t("Nothing here yet"), systemImage: "bell").listRowBackground(Color.clear) }
        ForEach(model.notices) { n in
            VStack(alignment: .leading, spacing: 10) {
                Button { open(n) } label: {
                    HStack(alignment: .top, spacing: 12) {
                        Image(systemName: Self.icons[n.topic] ?? "bell").foregroundStyle(n.urgent == true ? Color.red : .accentColor).frame(width: 28).accessibilityHidden(true)
                        VStack(alignment: .leading, spacing: 3) {
                            Text(n.title).font(new.contains(n.id) ? .headline : .body)
                            Text(n.text).font(.subheadline)
                            Text(when(n.t) + (Self.said[n.status ?? ""].map { " · " + t($0) } ?? "")).font(.footnote).foregroundStyle(.secondary)
                        }
                        Spacer(minLength: 0)
                        if new.contains(n.id) { Circle().fill(Color.accentColor).frame(width: 10, height: 10).padding(.top, 6).accessibilityLabel(t("New")) }
                    }.contentShape(.rect)
                }.buttonStyle(.plain).disabled(n.case == nil)
                if n.status == "sent" {
                    HStack {
                        Button(t(n.others ?? 0 > 0 ? "I’m going too" : "I’m going")) { Task { await model.reply(n, "accepted") } }.buttonStyle(.borderedProminent)
                        Button(t("I can’t")) { Task { await model.reply(n, "declined") } }.buttonStyle(.bordered)
                    }.buttonBorderShape(.capsule).padding(.leading, 40)
                }
            }.padding(.vertical, 2)
        }
    }
    private static let icons = ["notice": "megaphone", "mine": "person.wave.2", "safety": "exclamationmark.triangle", "tasks": "checklist", "end": "heart", "chat": "bubble.left", "reports": "mappin.and.ellipse", "progress": "figure.walk", "team": "person.2.badge.gearshape", "nearby": "location", "site": "list.bullet.rectangle"]
    private static let said = ["sent": "waiting for an answer", "accepted": "on the way", "declined": "can’t go", "missed": "no answer", "done": "done", "gone": "called off"]
    private func open(_ n: Notice) {
        guard let id = n.case else { return }
        dismiss()
        if model.caseId == id { model.wish = .about(n.target) } else { after { if model.visit(id) { model.wish = .about(n.target) } } }
    }
    /// Another search replaces the page this sheet stands on, so the sheet has to be gone by then.
    private func after(_ go: @escaping @MainActor () -> Void) { Task { @MainActor in try? await Task.sleep(for: .seconds(0.6)); go() } }

    /// The open search with all its rooms, then the private conversations of the others.
    @ViewBuilder private var talks: some View {
        let others = model.talks.filter { $0.case != model.live?.info.id }
        if let live = model.live {
            Section(live.info.name) {
                if live.chats { row(.chat(team: false), "bubble.left.and.bubble.right", t("Everyone"), live.messages.last { !$0.staff }, live.news(staff: false)) }
                if live.staff { row(.chat(team: true), "person.2.badge.gearshape", t("Team"), live.messages.last { $0.staff }, live.news(staff: true)) }
                if !live.staff, live.can.direct == true, live.talks.isEmpty { NavigationLink(value: Room.talk(nil)) { Label(t("Write to the team"), systemImage: "square.and.pencil") } }
                ForEach(live.talks) { x in NavigationLink(value: Room.talk(x.with)) { TalkRow(talk: x, staff: live.staff) } }
            }
        } else if others.isEmpty { ContentUnavailableView(t("No messages yet"), systemImage: "bubble.left").listRowBackground(Color.clear) }
        if !others.isEmpty {
            Section(model.live == nil ? "" : t("Other searches")) {
                ForEach(others) { x in
                    Button { dismiss(); after { if model.visit(x.case) { model.wish = .talk(x.with) } } } label: { TalkRow(talk: x, staff: nil) }.buttonStyle(.plain)
                }
            }
        }
    }
    private func row(_ room: Room, _ icon: String, _ name: String, _ last: Message?, _ new: Bool) -> some View {
        NavigationLink(value: room) {
            HStack(spacing: 12) {
                Image(systemName: icon).font(.title3).foregroundStyle(.tint).frame(width: 40).accessibilityHidden(true)
                VStack(alignment: .leading, spacing: 2) {
                    Text(name).font(new ? .headline : .body)
                    if let last { Text("\(who(last.author)): \(last.text.isEmpty ? t("Photo") : last.text)").font(.subheadline).foregroundStyle(.secondary).lineLimit(1) }
                }
                Spacer(minLength: 0)
                if new { Circle().fill(Color.accentColor).frame(width: 10, height: 10).accessibilityLabel(t("New")) }
            }
        }
    }
}

private struct TalkRow: View {
    let talk: Talk, staff: Bool? // nil: a search that is not open
    var body: some View {
        HStack(spacing: 12) {
            Face(photo: talk.avatar, size: 40)
            VStack(alignment: .leading, spacing: 2) {
                Text(staff == false ? t("Team") : who(talk.name)).font(talk.unread > 0 ? .headline : .body)
                if staff == nil, let c = talk.case_name { Text(c).font(.footnote).foregroundStyle(.secondary) }
                Text(talk.text).font(.subheadline).foregroundStyle(.secondary).lineLimit(1)
            }
            Spacer(minLength: 0)
            VStack(alignment: .trailing, spacing: 4) {
                Text(when(talk.t)).font(.caption).foregroundStyle(.secondary)
                if talk.unread > 0 { Text("\(talk.unread)").font(.caption.bold().monospacedDigit()).foregroundStyle(.white).padding(.horizontal, 7).padding(.vertical, 2).background(Color.accentColor, in: .capsule).accessibilityLabel(t("{n} new", ["n": talk.unread])) }
            }
        }.contentShape(.rect)
    }
}

/// A private conversation. `with` nil: a helper who has not written to the team before.
struct TalkView: View {
    @Environment(Model.self) private var model
    let with: String?
    var name = ""
    @State private var text = ""; @FocusState private var typing: Bool
    var body: some View {
        let live = model.live, staff = live?.staff == true, list = (live?.direct ?? []).filter { with == nil || $0.with == with }, helper = who(list.last?.name ?? name)
        ScrollView {
            LazyVStack(spacing: 10) {
                Text(staff ? t("Only the team and {name} can see this", ["name": helper]) : t("Only you and the team can see this")).font(.footnote).foregroundStyle(.secondary).multilineTextAlignment(.center).padding(.bottom, 8)
                ForEach(list) { m in
                    VStack(alignment: .leading, spacing: 3) {
                        if !m.mine { Text(who(m.author) + (m.team ? " · " + t("Team") : "")).font(.footnote.bold()).foregroundStyle(m.team ? Color.accentColor : .secondary) }
                        Text(m.text)
                        Text(when(m.t)).font(.caption2).foregroundStyle(.secondary)
                    }
                    .padding(12).background(m.mine ? Color.accentColor.opacity(0.18) : Color.gray.opacity(0.15), in: .rect(cornerRadius: 18))
                    .contextMenu {
                        Button(t("Copy text"), systemImage: "doc.on.doc") { UIPasteboard.general.string = m.text }
                        if m.mine || staff { Button(t("Delete message"), systemImage: "trash", role: .destructive) { Task { await model.act("DELETE", "direct/\(m.id)") } } }
                    }
                    .frame(maxWidth: .infinity, alignment: m.team == staff ? .trailing : .leading)
                }
            }.padding()
        }
        .defaultScrollAnchor(.bottom)
        .safeAreaInset(edge: .bottom) {
            HStack {
                TextField(t("Message"), text: $text, axis: .vertical).lineLimit(1...5).padding(12).background(.quaternary, in: .rect(cornerRadius: 22)).contentShape(.rect).onTapGesture { typing = true }.focused($typing)
                Button { let x = text; text = ""; Task { await model.write(x, to: with) } } label: { Image(systemName: "arrow.up.circle.fill").font(.largeTitle) }
                    .disabled(text.trimmingCharacters(in: .whitespaces).isEmpty).accessibilityLabel(t("Send")).keyboardShortcut(.return)
            }.padding(10).background(.bar)
        }
        .navigationTitle(staff ? helper : t("Team")).navigationBarTitleDisplayMode(.inline)
        .task(id: list.last?.id) { if let m = list.last { await model.saw(m.with, until: m.t) } }
        .onAppear { model.talking = with ?? list.last?.with }
        .onDisappear { model.talking = nil }
    }
}
/// A conversation that opens by itself, from a person's row or from a notification.
struct TalkPage: View {
    @Environment(Model.self) private var model
    @Environment(\.dismiss) private var dismiss
    let with: String, name: String
    var body: some View {
        NavigationStack { TalkView(with: with, name: name).toolbar { ToolbarItem(placement: .cancellationAction) { Button(t("Close")) { dismiss() }.keyboardShortcut(.cancelAction) } } }.overlay(alignment: .top) { Toast() }
    }
}
