import CoreImage.CIFilterBuiltins
import CoreLocation
import SearchCore
import SwiftUI

/// The parts of a search that stand beside the map in a wide window, and in a sheet of their own for organisers on a phone.
enum Section_: String, CaseIterable, Identifiable {
    case details, reports, jobs, people
    var id: Self { self }
    var title: String { switch self { case .details: t("Details"); case .reports: t("Reports"); case .jobs: t("Tasks"); case .people: t("Helpers") } }
}

func open(_ phone: String, _ scheme: String = "tel") -> URL? { URL(string: "\(scheme):\(phone.filter { $0.isNumber || $0 == "+" })") }
/// Two buttons at the end of a person's row: a message, in the app or as SMS, and a call.
struct Reach: View {
    @Environment(Model.self) private var model
    let phone: String?
    var with: String?, name = ""
    @State private var writing = false
    var body: some View {
        let phone = phone.flatMap { $0.contains(where: \.isNumber) ? $0 : nil }, sms = phone.flatMap { open($0, "sms") }
        HStack(spacing: 8) {
            if with != nil, with != model.me?.id { // nobody writes to themselves
                if let sms {
                    Menu {
                        Button(t("Message in the app"), systemImage: "bubble.left.and.bubble.right") { writing = true }
                        Link(destination: sms) { Label(t("Text message"), systemImage: "message") }
                    } label: { Image(systemName: "message") }.accessibilityLabel(t("Message"))
                } else { Button { writing = true } label: { Image(systemName: "message") }.accessibilityLabel(t("Message")) }
            } else if let sms { Link(destination: sms) { Image(systemName: "message") }.accessibilityLabel(t("Text message")) }
            if let phone, let call = open(phone) { Link(destination: call) { Image(systemName: "phone") }.accessibilityLabel(t("Call")) }
        }.buttonStyle(.bordered)
            .sheet(isPresented: $writing) { if let with { TalkPage(with: with, name: name).environment(model) } }
    }
}
let roleNames = ["admin": "Admin", "moderator": "Moderator", "family": "Close relative", "trusted": "Approved volunteer", "pending": "Asking to join", "blocked": "Banned"]

struct PinLook {
    static let names = ["sighting": "Sighting", "clue": "Clue, object", "camera": "Camera", "building": "Checked building", "danger": "Danger", "meeting": "Meeting point", "other": "Other", "sos": "Needs help", "found": "Found?"]
    static let icons = ["sighting": "eye", "clue": "magnifyingglass", "camera": "video", "building": "house", "danger": "exclamationmark.triangle", "meeting": "flag", "sos": "light.beacon.max", "found": "heart"]
    static let states = ["open": "To be checked", "verified": "Confirmed", "rejected": "Ruled out", "done": "Settled"]
}

/// A long list shows its beginning first, so that what comes after it stays within reach.
struct Few<T: Identifiable, Row: View>: View {
    let all: [T], first: Int
    @ViewBuilder let row: (T) -> Row
    @State private var open = false
    init(_ all: [T], _ first: Int, @ViewBuilder row: @escaping (T) -> Row) { (self.all, self.first, self.row) = (all, first, row) }
    var body: some View {
        let short = !open && all.count > first + 2
        ForEach(short ? Array(all.prefix(first)) : all) { row($0) }
        if short { Button(t("Show all {n}", ["n": all.count])) { open = true } }
    }
}

/// Reports for the organisers: what waits for a decision comes first.
struct ReportRows: View {
    @Environment(Model.self) private var model
    let live: Live, show: (Pin) -> Void
    /// The reports that are selected, while several can be.
    @State private var picked: Set<String>?
    @State private var merging = false
    private func can(_ p: Pin) -> Bool { p.hidden != true && p.type != "sos" && p.type != "found" }
    var body: some View {
        if live.staff, live.pins.count(where: can) > 1 || picked != nil { picking }
        if picked != nil { Section { ForEach(live.pins.filter(can)) { row($0) } } } else { lists }
    }
    private var picking: some View {
        let chosen = live.pins.filter { picked?.contains($0.id) == true }
        return Section {
            if picked == nil { Button(t("Select several"), systemImage: "checklist") { picked = [] } }
            else {
                HStack { Text(t("{n} selected", ["n": chosen.count])).font(.headline); Spacer(); Button(t("Cancel")) { picked = nil }.buttonStyle(.borderless) }
                if !chosen.isEmpty {
                    Button(t("Confirm"), systemImage: "checkmark") { set("verified") }
                    Button(t("Rule out"), systemImage: "xmark") { set("rejected") }
                    if chosen.count > 1 { Button(t("Merge"), systemImage: "arrow.triangle.merge") { merging = true } }
                }
            }
        }.sheet(isPresented: $merging) { MergeForm(pins: chosen) { picked = nil }.environment(model) }
    }
    private func set(_ status: String) {
        let ids = live.pins.map(\.id).filter { picked?.contains($0) == true }
        Task { if await model.act("PATCH", "pins", ["ids": ids, "status": status]) { picked = nil } }
    }
    @ViewBuilder private var lists: some View {
        let open = live.pins.filter { $0.status == "open" }, first = { (p: Pin) in p.type == "sos" || p.type == "found" }, waiting = open.filter(first) + open.filter { !first($0) }, rest = live.pins.filter { $0.status != "open" }
        if live.pins.isEmpty { ContentUnavailableView(t("No reports yet"), systemImage: "flag") }
        if !waiting.isEmpty { Section("\(t("To be checked")) · \(waiting.count)") { Few(waiting, 10) { row($0) } } }
        if !rest.isEmpty { Section { Few(rest, 10) { row($0) } } }
    }
    private func row(_ p: Pin) -> some View {
        let on = picked?.contains(p.id) == true
        return Button { if picked == nil { show(p) } else if on { picked?.remove(p.id) } else { picked?.insert(p.id) } } label: {
            HStack(spacing: 12) {
                if picked != nil { Image(systemName: on ? "checkmark.circle.fill" : "circle").font(.title3).foregroundStyle(on ? Color.accentColor : .secondary) }
                PinLine(p: p)
            }
        }.buttonStyle(.plain).hoverEffect().accessibilityAddTraits(on ? .isSelected : [])
    }
}

struct ReportCard: View {
    @Environment(Model.self) private var model
    @Environment(\.dismiss) private var dismiss
    let id: String, goTo: (CLLocationCoordinate2D) -> Void, send: (CLLocationCoordinate2D) -> Void
    var body: some View {
        Page(title: model.live?.report(id).map { t(PinLook.names[$0.type] ?? "Other") } ?? "") { List { ReportDetail(id: id, goTo: { goTo($0); dismiss() }, send: send, close: { dismiss() }) } }
    }
}

/// Calls the person who sent something.
struct Call: View {
    let phone: String
    var body: some View {
        if let u = URL(string: "tel:\(phone.filter { $0.isNumber || $0 == "+" })") { Link(destination: u) { Label("\(t("Call")) · \(phone)", systemImage: "phone.fill") } }
    }
}

/// One report with everything that can be decided about it. The decision comes before the picture.
struct ReportDetail: View {
    @Environment(Model.self) private var model
    let id: String, goTo: (CLLocationCoordinate2D) -> Void, send: (CLLocationCoordinate2D) -> Void, close: () -> Void
    @State private var asking: Ask?
    private enum Ask { case delete, tell }
    var body: some View {
        if let live = model.live, let p = live.report(id) {
            Section {
                if let x = p.text, !x.isEmpty { Text(x).font(.title3).textSelection(.enabled) }
                HStack {
                    Text(when(p.t) + (p.author.map { " · \(who($0))" } ?? "") + " · \(t(PinLook.states[p.status] ?? ""))" + (p.lat.flatMap { lat in p.lng.flatMap { model.away(lat, $0) } } ?? "")).foregroundStyle(.secondary)
                    if live.staff, p.mine != true, let user = p.user_id { // whoever sends too much can be dealt with from here
                        let m = live.team.first { $0.id == user }
                        Spacer(); RoleMenu(live: live, id: user, current: m?.role, account: m?.account == 1, name: p.author) { u, r in Task { await model.act("POST", "roles", ["user_id": u, "role": r as (any Sendable)? ?? NSNull()]) } }
                    }
                }
                if let s = Report.states.first(where: { $0.0 == p.state }) { LabeledContent(t("How are they?"), value: t(s.1)).font(.headline) }
                if p.quiet == true { Label(t("Only the organisers and the sender know about this."), systemImage: "lock").font(.subheadline) }
            }
            if live.staff {
                if let n = p.phone, !n.isEmpty { Section { Call(phone: n) } }
                Section {
                    HStack {
                        if p.status != "verified", p.type != "sos" { decide(t("Confirm"), "checkmark", p, "verified").buttonStyle(.borderedProminent) }
                        if p.status != "rejected" { decide(t("Rule out"), "xmark", p, "rejected").buttonStyle(.bordered) }
                    }.buttonBorderShape(.capsule).listRowBackground(Color.clear).listRowInsets(EdgeInsets())
                }
            }
            if !live.staff, p.mine == true, p.type == "sos", p.status != "done" { Button(t("Resolved"), systemImage: "checkmark.circle") { set(p, "done") } }
            way(p)
            if let f = p.photo {
                Section {
                    Link(destination: model.server.url("/photos/\(f)")) { Picture(name: f) { $0.resizable().scaledToFit() } placeholder: { ProgressView().frame(maxWidth: .infinity, minHeight: 160) } }
                        .listRowInsets(EdgeInsets()).accessibilityLabel(t("Large photo"))
                }
            }
            if live.staff {
                Section {
                    if live.info.status == "active", let lat = p.lat, let lng = p.lng { Button(t("New task here"), systemImage: "person.wave.2") { send(.init(latitude: lat, longitude: lng)) } }
                    if p.status != "done", p.status != "rejected" { Button(p.type == "sos" ? t("Resolved") : t("Settled"), systemImage: "checkmark.circle") { set(p, "done") } }
                    if p.type != "sos", p.type != "found", let lat = p.lat, let lng = p.lng, !live.zones.contains(where: { $0.has(lat, lng) }) {
                        Button(t("Make it a zone on the map"), systemImage: "skew") { mark(p, lat, lng) }
                    }
                    if p.quiet == true, p.state == nil || p.state == "alive" { Button(t("Tell everyone"), systemImage: "megaphone") { asking = .tell } }
                }
            }
            if let similar = live.merged[p.id], !similar.isEmpty {
                Section(t("{n} similar", ["n": similar.count])) {
                    ForEach(similar) { x in
                        VStack(alignment: .leading, spacing: 8) {
                            PinLine(p: x)
                            if let f = x.photo { Picture(name: f) { $0.resizable().scaledToFit() } placeholder: { ProgressView() }.frame(maxHeight: 220).clipShape(.rect(cornerRadius: 12)) }
                            HStack {
                                if let a = x.author { Text(who(a)).font(.footnote).foregroundStyle(.secondary) }
                                Spacer()
                                Button(t("Separate")) { Task { await model.act("POST", "pins/merge", ["ids": [x.id], "into": NSNull()]) } }.buttonStyle(.bordered).buttonBorderShape(.capsule)
                            }
                        }
                    }
                }
            }
            Section {
                if live.staff || p.mine == true { Button(t("Delete"), systemImage: "trash", role: .destructive) { asking = .delete } }
            }
            .confirmationDialog(asking == .tell ? t("Tell everyone") : t("Delete"), isPresented: Binding { asking != nil } set: { if !$0 { asking = nil } }, titleVisibility: .visible, presenting: asking) { a in
                Button(a == .tell ? t("Tell everyone") : t("Delete"), role: a == .tell ? nil : .destructive) {
                    Task { if a == .tell { await model.act("POST", "pins/\(id)/tell") } else if await model.act("DELETE", "pins/\(id)") { close() } }
                }
            } message: { Text($0 == .tell ? t("Every searcher sees that somebody was found, but not where. This can’t be undone.") : t("This can’t be undone.")) }
        } else { ContentUnavailableView(t("It is already gone"), systemImage: "flag") }
    }
    @ViewBuilder private func way(_ p: Pin) -> some View {
        if let lat = p.lat, let lng = p.lng {
            Section {
                HStack {
                    Link(destination: directions(lat, lng)) { Label(t("Directions"), systemImage: "arrow.triangle.turn.up.right.diamond").frame(maxWidth: .infinity).padding(.vertical, 6) }
                    Button { goTo(.init(latitude: lat, longitude: lng)) } label: { Label(t("On map"), systemImage: "map").frame(maxWidth: .infinity).padding(.vertical, 6) }
                }.buttonStyle(.bordered).buttonBorderShape(.capsule).listRowBackground(Color.clear).listRowInsets(EdgeInsets())
            }
        }
    }
    private func decide(_ title: String, _ icon: String, _ p: Pin, _ status: String) -> some View {
        Button { set(p, status) } label: { Label { Text(title) } icon: { Image(systemName: icon).foregroundStyle(status == "verified" ? Color.white : .accentColor) }.font(.headline).frame(maxWidth: .infinity).padding(.vertical, 6) }
    }
    /// One tap: a circle around it that everybody sees. Its name and kind can be changed later.
    private func mark(_ p: Pin, _ lat: Double, _ lng: Double) {
        let danger = p.type == "danger", words = p.text?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
        let body: [String: any Sendable] = ["kind": danger ? "danger" : p.type == "meeting" ? "base" : "likely", "name": words.isEmpty ? t(PinLook.names[p.type] ?? "Other") : String(words.prefix(60)), "note": String(words.dropFirst(60).prefix(200)), "polygon": Outline.around(lat, lng, radius: danger ? 100 : 250)]
        Task {
            guard await model.act("POST", "zones", body) else { return }
            if p.status == "open" { await model.change("pins", p.id, "verified") }
            model.toast = t("It is on the map now. Tap it to change it.")
        }
    }
    private func set(_ p: Pin, _ status: String) { Task { await model.change("pins", p.id, status) } }
}

struct JobRows: View {
    /// Mine, then what nobody has taken yet.
    private func ahead(_ jobs: [Job]) -> [Job] { let left = jobs.filter { $0.status != "done" }; return left.filter(\.mine) + left.filter { !$0.mine && $0.status == "open" } + left.filter { !$0.mine && $0.status != "open" } }
    @Environment(Model.self) private var model
    let live: Live
    var goTo: ([[Double]]) -> Void = { _ in }
    var draw: ((Bool) -> Void)?
    var clear: (() -> Void)?
    @State private var choosing = false
    var report: (Pin) -> Void = { _ in }, need: (String) -> Void = { _ in }, zone: (String) -> Void = { _ in }
    @State private var taking: Need?
    @State private var shares: [String: Int] = [:]
    var body: some View {
        let runs = live.staff && live.info.status == "active"
        let active = live.info.status == "active"
        let calls = active ? live.pins.filter { $0.type == "sos" && ["open", "verified"].contains($0.status) } : []
        let needs = active ? wantedNow : []
        if !calls.isEmpty || !needs.isEmpty || !live.areas.isEmpty || !live.tasks.isEmpty || runs {
            Section {
                ForEach(calls) { p in
                    Button { report(p) } label: {
                        HStack(spacing: 12) {
                            Image(systemName: PinLook.icons["sos"] ?? "").font(.title3).foregroundStyle(Color(.red)).frame(width: 34).accessibilityHidden(true)
                            VStack(alignment: .leading, spacing: 2) {
                                Text(t("{who} needs help", ["who": p.author.map { who($0) } ?? t("A searcher")])).font(.headline).foregroundStyle(Color(.red))
                                Text([p.text ?? "", when(p.t)].filter { !$0.isEmpty }.joined(separator: " · ")).font(.footnote).foregroundStyle(.secondary)
                            }
                            Spacer(minLength: 0)
                        }.contentShape(.rect)
                    }.buttonStyle(.plain)
                }
                Few(needs, 8) { wanted($0) }
                Few(ahead(live.areas), 8) { JobRow(live: live, kind: "areas", j: $0, share: shares[$0.id] ?? 0, goTo: goTo) }
                Few(ahead(live.tasks), 8) { JobRow(live: live, kind: "tasks", j: $0, share: 0) }
            } footer: { if runs { Text(t("To add one, hold your finger on the map where it is.")) } }
            .task(id: "\(live.cellsVersion / 20) \(live.areas.map(\.id))") { await measure() }
            .confirmationDialog(taking?.text ?? "", isPresented: Binding { taking != nil } set: { if !$0 { taking = nil } }, titleVisibility: .visible, presenting: taking) { n in
                Button(t((n.going ?? 0) > 0 ? "I’m going too" : "I’m going")) { Task { await model.act("POST", "needs/\(n.id)/take") } }
                Button(t("Cancel"), role: .cancel) {}
            } message: { _ in Text(t("If you go, the team sees where you are until you are done.")) }
        }
        if live.areas.isEmpty && live.tasks.isEmpty && !runs && calls.isEmpty && needs.isEmpty { ContentUnavailableView(t("No tasks"), systemImage: "checklist", description: Text(t("When the team posts one, you can take it on here."))) }
        let areas = live.areas.filter { $0.status == "done" }, tasks = live.tasks.filter { $0.status == "done" }, met = live.staff ? live.needs.filter { $0.status == "done" } : []
        if areas.count + tasks.count + met.count > 0 {
            Section {
                DisclosureGroup("\(t("Done")) · \(areas.count + tasks.count + met.count)") {
                    Few(met, 8) { n in Button { need(n.id) } label: { NeedRow(need: n, live: live) }.buttonStyle(.plain) }
                    Few(areas, 8) { JobRow(live: live, kind: "areas", j: $0, share: shares[$0.id] ?? 0, goTo: goTo) }
                    Few(tasks, 8) { JobRow(live: live, kind: "tasks", j: $0, share: 0) }
                }
            }
        }
        if !live.zones.isEmpty {
            Section(t("Marked on the map")) {
                Few(live.zones, 8) { z in
                    let look = ZoneLook.of(z.kind)
                    Button { goTo(z.polygon); zone(z.id) } label: { Entry(z.name, look.icon, Color(look.color), hint: t(look.label)) }.buttonStyle(.plain)
                }
            }
        }
        let shown = live.staff ? live.grounds.filter { $0.status == "open" } + live.grounds.filter { $0.status != "open" } : []
        if !shown.isEmpty || (draw != nil && live.can.ground && live.info.status == "active") {
            Section(t("Searched without the app")) {
                if let draw, live.info.status == "active" { Button(t("Mark it on the map"), systemImage: "skew") { if model.joined { draw(true) } else { model.asking = .join } } }
                Few(shown, 5) { g in
                    HStack {
                        Button { goTo(g.polygon) } label: {
                            VStack(alignment: .leading, spacing: 2) {
                                Text(g.note ?? "")
                                Text("\(t("{n} people", ["n": g.people ?? 1])) · \(when(g.t ?? 0))").font(.footnote).foregroundStyle(.secondary)
                            }.contentShape(.rect)
                        }.buttonStyle(.plain)
                        Spacer()
                        if g.status == "open" { Button(t("Confirm")) { Task { await model.act("PATCH", "grounds/\(g.id)") } }.buttonStyle(.bordered) }
                    }.swipeActions { Button(t("Delete"), systemImage: "trash", role: .destructive) { Task { await model.act("DELETE", "grounds/\(g.id)") } } }
                }
            }
        }
        if live.staff, live.info.status == "active", let clear {
            Section {
                Button(t("Choose a walk"), systemImage: "point.topleft.down.to.point.bottomright.curvepath") { choosing = true }.sheet(isPresented: $choosing) { Walks(user: nil).environment(model) }
                Button(t("Mark an area"), systemImage: "eraser", action: clear)
            } header: { Text(t("Wrongly shown as searched")) } footer: { Text(t("For example when somebody only drove through.")) }
        }
    }
    private var wantedNow: [Need] {
        func rank(_ n: Need) -> Int { n.status == "open" ? 0 : 1 }
        return live.needs.filter { $0.status != "done" }.sorted { (rank($0), -$0.changed_t) < (rank($1), -$1.changed_t) }
    }
    /// Something the team needs at a place. Whoever can may take it on, asked or not.
    private func wanted(_ n: Need) -> some View {
        let going = n.going ?? 0, mine = n.mine?.status == "accepted"
        let away = model.position.map { km(Geo.distance($0.lat, $0.lng, n.lat, n.lng)) }
        let others = live.staff ? doing(n, live) : mine ? t("On your way") : n.count > 1 ? t("{count} people needed, {n} going so far", ["count": n.count, "n": going]) : going > 0 ? t("{n} going already", ["n": going]) : ""
        return VStack(alignment: .leading, spacing: 8) {
            Button { if live.staff { need(n.id) } else { goTo([[n.lat, n.lng]]) } } label: {
                HStack(spacing: 12) {
                    Image(systemName: Kind.icon(n.kind)).font(.title3).foregroundStyle(n.status == "open" ? Color(.asked) : Color(.blue)).frame(width: 34).accessibilityHidden(true)
                    VStack(alignment: .leading, spacing: 2) {
                        Text(n.text).font(.headline)
                        let line = [n.kind.isEmpty ? "" : t(n.kind), away ?? "", others].filter { !$0.isEmpty }.joined(separator: " · ")
                        if !line.isEmpty { Text(line).font(.footnote).foregroundStyle(.secondary) }
                    }
                    Spacer(minLength: 0)
                }.contentShape(.rect)
            }.buttonStyle(.plain)
            if n.going != nil, live.job?.mine?.status != "accepted" { // one at a time
                Button(t(going > 0 ? "I’m going too" : "I’m going")) { if model.joined { taking = n } else { model.asking = .join } }.buttonStyle(.bordered)
            }
        }
    }
    private func measure() async {
        let areas = live.areas, cells = live.cells
        shares = await Task.detached { Dictionary(areas.compactMap { a in a.polygon.map { (a.id, Int((Geo.coverage($0) { cells[$0] != nil } * 100).rounded())) } }, uniquingKeysWith: { a, _ in a }) }.value
    }
}

/// One thing to do, with its steps: take it, search, done, give back.
struct JobRow: View {
    @Environment(Model.self) private var model
    let live: Live, kind: String, j: Job, share: Int
    var goTo: ([[Double]]) -> Void = { _ in }
    var start: (() -> Void)?
    @State private var partly = false
    @State private var marking = false
    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            Button { if let p = j.polygon { goTo(p) } } label: {
                HStack(spacing: 12) {
                    if kind == "areas" { Gauge(value: Double(share), in: 0...100) { EmptyView() }.gaugeStyle(.accessoryCircularCapacity).tint(Color(.heat)).scaleEffect(0.55).frame(width: 34, height: 34).accessibilityHidden(true) }
                    else { Image(systemName: j.status == "done" ? "checkmark.circle.fill" : "circle").font(.title3).foregroundStyle(.secondary).frame(width: 34) }
                    VStack(alignment: .leading, spacing: 2) {
                        Text(j.name ?? j.text ?? "").font(.headline)
                        let state = j.status == "done" ? t("Done") : j.status == "taken" ? (j.mine ? t("You took it") : j.who.map { who($0) } ?? t("Taken")) : ""
                        let mid = j.polygon.flatMap { p in p.isEmpty ? nil : (lat: p.map { $0[0] }.reduce(0, +) / Double(p.count), lng: p.map { $0[1] }.reduce(0, +) / Double(p.count)) }
                        let away = mid.flatMap { m in model.position.map { t("{km} away", ["km": km(Geo.distance($0.lat, $0.lng, m.lat, m.lng))]) } } ?? ""
                        let line = [kind == "areas" ? t("{n}% covered", ["n": share]) : "", state, away].filter { !$0.isEmpty }.joined(separator: " · ")
                        if !line.isEmpty { Text(line).font(.footnote).foregroundStyle(.secondary) }
                    }
                    Spacer(minLength: 0)
                }.contentShape(.rect)
            }.buttonStyle(.plain)
            if live.info.status == "active" {
                if j.status == "open" { Button(t("I’ll take it")) { if model.joined { set("taken") } else { model.asking = .join } }.buttonStyle(.bordered) }
                else if j.mine || live.staff {
                    HStack {
                        let first = j.mine && j.status == "taken" && model.walk == nil && live.can.ground ? start : nil // one step stands out: the next one
                        if let first { Button(t("Search"), action: first).buttonStyle(.borderedProminent) }
                        if j.status == "taken" {
                            let done = Button(t("Done")) { set("done"); if kind == "areas", share < 60 { partly = true } }
                            if first == nil { done.buttonStyle(.borderedProminent) } else { done.buttonStyle(.bordered) }
                        }
                        Button(t("Give back")) { set("open") }.buttonStyle(.bordered)
                    }
                }
            }
        }
        .padding(.vertical, 4)
        .swipeActions { if live.staff, j.status != "taken" { Button(t("Delete"), systemImage: "trash", role: .destructive) { Task { await model.act("DELETE", "\(kind)/\(j.id)") } } } }
        .contextMenu { if live.staff, j.status != "taken" { Button(t("Delete"), systemImage: "trash", role: .destructive) { Task { await model.act("DELETE", "\(kind)/\(j.id)") } } } }
        .confirmationDialog(t("Was the rest searched too?"), isPresented: $partly, titleVisibility: .visible) {
            Button(t("Yes, mark it")) { marking = true }
            Button(t("Cancel"), role: .cancel) {}
        } message: { Text(t("Phones recorded only {n}% of this area. If others searched it without the app, mark it as searched.", ["n": share])) }
        .sheet(isPresented: $marking) { GroundForm(polygon: j.polygon ?? []) {}.environment(model) }
    }
    private func set(_ status: String) { Task { await model.change(kind, j.id, status) } }
}

/// An area tapped on the map: what it is, how it stands, and the step that comes next.
struct AreaCard: View {
    @Environment(Model.self) private var model
    @Environment(\.dismiss) private var dismiss
    let id: String, goTo: ([[Double]]) -> Void, start: () -> Void
    @State private var share = 0
    var body: some View {
        let j = model.live?.areas.first { $0.id == id }
        Page(title: j?.name ?? t("Area to search")) {
            if let live = model.live, let j {
                List {
                    Section { JobRow(live: live, kind: "areas", j: j, share: share, goTo: { p in dismiss(); goTo(p) }, start: { dismiss(); start() }) } footer: { Text(says(j)) }
                }
                .task(id: live.cellsVersion / 20) {
                    let cells = live.cells, p = j.polygon ?? []
                    share = await Task.detached { Int((Geo.coverage(p) { cells[$0] != nil } * 100).rounded()) }.value
                }
            } else { ContentUnavailableView(t("It is already gone"), systemImage: "skew") }
        }
    }
    private func says(_ j: Job) -> String {
        j.status == "done" ? t("This part has been searched.")
            : j.mine ? t("Walk through it. The app draws where you have been.")
            : j.status == "taken" ? t("Somebody took it already. Choose another part, so that more ground is covered.")
            : t("The team marked this part to be searched. Take it, so that others go elsewhere.")
    }
}

/// Everybody around the search: who asks to join, who is out there, who offered something, and who runs it.
struct PeopleRows: View {
    @Environment(Model.self) private var model
    let live: Live, goTo: (CLLocationCoordinate2D) -> Void, invite: () -> Void, help: (Help) -> Void
    @State private var query = ""
    var body: some View {
        let found = live.team.filter { says(query, $0.name) }, asking = found.filter { $0.role == "pending" }, team = found.filter { $0.role != "pending" }
        let out = live.searchers.filter { query.isEmpty || says(query, $0.name ?? "") }.sorted { ($0.live ? 1 : 0, $0.t) > ($1.live ? 1 : 0, $1.t) }
        if live.staff, live.team.count + live.offers.count + live.searchers.count > 8 { Section { TextField(t("Name, or what they offer"), text: $query, prompt: Text(t("Name, or what they offer"))).autocorrectionDisabled() } }
        if !asking.isEmpty {
            Section("\(t("Asking to join")) · \(asking.count)") {
                Few(asking, 3) { m in
                    HStack {
                        Face(photo: m.avatar, size: 36)
                        VStack(alignment: .leading) { Text(who(m.name)); if let p = m.phone, !p.isEmpty { Text(p).font(.footnote).foregroundStyle(.secondary) } }
                        Spacer()
                        Button(t("Let in")) { role(m.id, "trusted") }.lineLimit(1).fixedSize().buttonStyle(.borderedProminent)
                        Button(t("Refuse"), systemImage: "xmark") { role(m.id, nil) }.labelStyle(.iconOnly).buttonStyle(.bordered)
                    }
                }
            }
        }
        if live.staff { resources }
        Section("\(t("On the ground")) · \(live.searchers.count == model.live?.searchers.count ? live.stats.live : live.searchers.count(where: \.live))") {
            if live.searchers.isEmpty { Text(t("Nobody is searching right now")).foregroundStyle(.secondary) }
            Few(out, 5) { s in
                HStack(spacing: 12) {
                    Button { model.opened = s.found.key; goTo(.init(latitude: s.lat, longitude: s.lng)) } label: {
                        HStack(spacing: 12) {
                            Image(systemName: s.live ? "figure.walk" : "wifi.slash").foregroundStyle(s.live ? Color(.live) : Color(.gone)).frame(width: 24)
                            VStack(alignment: .leading, spacing: 2) {
                                Text(s.name.map { who($0) } ?? t("Volunteer"))
                                HStack(spacing: 6) {
                                    Text(s.live ? [(s.people ?? 1) > 1 ? t("{n} people", ["n": s.people ?? 1]) : "", km(s.meters)].filter { !$0.isEmpty }.joined(separator: " · ") : t("no signal, {when}", ["when": when(s.t)]))
                                    if let b = s.battery, b <= 20 { Label("\(b)%", systemImage: "battery.25percent").foregroundStyle(Color(.red)) }
                                }.font(.footnote).foregroundStyle(.secondary)
                            }
                            Spacer(minLength: 0)
                        }.contentShape(.rect)
                    }.buttonStyle(.plain)
                    Reach(phone: s.phone)
                    if live.staff, let id = s.user_id { RoleMenu(live: live, id: id, current: live.team.first { $0.id == id }?.role, account: live.team.first { $0.id == id }?.account == 1, set: role) }
                }
            }
        }
        if live.staff {
            Section(t("Team")) {
                Few(team, 5) { m in
                    HStack(spacing: 12) {
                        Face(photo: m.avatar, size: 36)
                        VStack(alignment: .leading) { Text(who(m.name)); Text(t(roleNames[m.role ?? ""] ?? "Volunteer")).font(.footnote).foregroundStyle(.secondary) }
                        Spacer()
                        Reach(phone: m.phone)
                        RoleMenu(live: live, id: m.id, current: m.role, account: m.account == 1, set: role)
                    }
                }
                Button(t("Invite"), systemImage: "person.badge.plus", action: invite)
            }
        }
    }
    @ViewBuilder private var resources: some View {
        let ready = live.offers.contains { $0.job != nil }
        if ready || !live.needs.isEmpty {
            Section {
                Board(live: live)
            }.listRowBackground(Color.clear).listRowInsets(EdgeInsets(top: 4, leading: 0, bottom: 4, trailing: 0)).listRowSeparator(.hidden)
        }
        Section {
            if live.offers.isEmpty { Text(t("Offers appear here as people volunteer.")).foregroundStyle(.secondary) }
            else if offers.isEmpty { Text(t("Nobody matches")).foregroundStyle(.secondary) }
            Few(offers, 8) { o in
                HStack(spacing: 12) {
                    Button { help(o) } label: {
                        HStack(spacing: 12) {
                            Image(systemName: o.icon).foregroundStyle(o.job?.color ?? Color(.gone)).opacity(o.job == nil && o.status == "contacted" ? 0.4 : 1).frame(width: 24)
                            VStack(alignment: .leading, spacing: 2) {
                                Text(o.text).lineLimit(2)
                                Text("\(who(o.name)) · " + (o.job != nil ? doing(o) : km(away(o)) + (o.status == "contacted" ? " · \(t("contacted"))" : ""))).font(.footnote).foregroundStyle(.secondary)
                            }.frame(maxWidth: .infinity, alignment: .leading)
                        }.contentShape(.rect)
                    }.buttonStyle(.plain)
                    Reach(phone: o.phone, with: o.with, name: o.name)
                }
            }
        } header: { Text("\(t("Who offered help")) · \(live.offers.count)") } footer: { if ready { Text(t("Drag somebody on the map to where they are needed, or onto an area.")) } }
    }
    private func away(_ o: Help) -> Double { Geo.distance(live.info.seen_lat, live.info.seen_lng, o.lat, o.lng) }
    private func rank(_ o: Help) -> Int { o.job == .free ? 0 : o.job != nil ? 1 : o.status == "contacted" ? 3 : 2 }
    private var offers: [Help] {
        live.offers.filter { says(query, $0.name, $0.text) }.sorted { a, b in (rank(a), away(a)) < (rank(b), away(b)) }
    }
    private func role(_ id: String, _ role: String?) { Task { await model.act("POST", "roles", ["user_id": id, "role": role as (any Sendable)? ?? NSNull()]) } }
}

/// What somebody walked, or everybody: the team decides what counts as searched.
struct Walks: View {
    @Environment(Model.self) private var model
    let user: String?
    @State private var all: [Walked]?
    private struct Walked: Decodable, Identifiable { let id: String, user_id, name, mode: String?, started, meters: Double, track: Bool?, counts: Bool }
    var body: some View {
        Page(title: t("Walks")) {
            List {
                if let all {
                    if all.isEmpty { Text(t("Nobody has walked here yet.")).foregroundStyle(.secondary) }
                    else { Section { Few(all, 50) { w in
                        HStack(spacing: 12) {
                            VStack(alignment: .leading, spacing: 2) {
                                Text(w.track == true ? t("Recorded track") : who(w.name))
                                Text([when(w.started), Mode(rawValue: w.mode ?? "").flatMap { modeNames[$0] }.map { t($0) } ?? "", km(w.meters), w.counts ? "" : t("does not count")].filter { !$0.isEmpty }.joined(separator: " · ")).font(.footnote).foregroundStyle(.secondary)
                            }.opacity(w.counts ? 1 : 0.6)
                            Spacer()
                            Button(w.counts ? t("Don’t count") : t("Count again")) { Task { if await model.act("PATCH", "walks/\(w.id)", ["counts": !w.counts]) { await load() } } }.buttonStyle(.bordered).buttonBorderShape(.capsule).fixedSize()
                        }
                    } } footer: { Text(t("A walk that does not count disappears from the searched ground. Its route is kept, so you can take this back.")) } }
                } else { ProgressView().frame(maxWidth: .infinity) }
            }.refreshable { await load() }
        }.task { await load() }
    }
    private func load() async {
        guard let id = model.caseId else { return }
        await model.attempt { let list: [Walked] = try await model.read("/api/cases/\(id)/walks"); all = list.filter { user == nil || $0.user_id == user } }
    }
}

/// Gives somebody who is already here another role in this search. Moderators also make moderators; admins and relatives belong to the admins.
struct RoleMenu: View {
    let live: Live, id: String, current: String?, account: Bool
    var name: String?
    let set: (String, String?) -> Void
    @State private var banning = false
    @State private var muting = false
    @State private var deleting = false
    private struct Deleted: Decodable { let messages, pins, grounds: Int }
    private var called: String { name ?? live.team.first { $0.id == id }?.name ?? live.searchers.first { $0.user_id == id }?.name ?? "" }
    @State private var walks = false
    @Environment(Model.self) private var model
    var body: some View {
        let admin = live.role == "admin", team = current == "admin" || current == "moderator"
        if admin || !(current == "admin" || current == "family") {
            Menu {
                Section(account ? "" : t("They can only join the team once they have registered.")) {
                    if admin, current != "admin" { Button(t("Make admin"), systemImage: "key") { set(id, "admin") }.disabled(!account) }
                    if current != "moderator" { Button(t("Make moderator"), systemImage: "person.badge.shield.checkmark") { set(id, "moderator") }.disabled(!account) }
                }
                if admin, current != "family" { Button(t("Mark as close relative"), systemImage: "heart") { set(id, "family") } }
                if current != "trusted", !team { Button(t("Approve as volunteer"), systemImage: "checkmark") { set(id, "trusted") } }
                if current != nil { Button(current == "blocked" ? t("Lift the ban") : t("Make regular volunteer"), systemImage: "person") { set(id, nil) } }
                if live.info.status == "active" { Button(t("Walks"), systemImage: "point.topleft.down.to.point.bottomright.curvepath") { walks = true } }
                if !team {
                    Button(live.muted(id, \.chat) != nil || live.muted(id, \.pins) != nil ? t("Muted, change") : t("Mute"), systemImage: "speaker.slash") { muting = true }
                    Button(t("Delete all they wrote"), systemImage: "trash", role: .destructive) { deleting = true }
                }
                if current != "blocked" { Button(t("Ban from this search"), systemImage: "nosign", role: .destructive) { banning = true } }
            } label: { Image(systemName: "ellipsis.circle").font(.title3) }
                .accessibilityLabel(t("Change role"))
                .sheet(isPresented: $walks) { Walks(user: id).environment(model) }
                .sheet(isPresented: $muting) { MuteForm(user: id, name: called).environment(model) }
                .alert(t("Delete all they wrote?"), isPresented: $deleting) {
                    Button(t("Delete"), role: .destructive) { Task { await model.attempt {
                        let d: Deleted = try model.server.decode(await model.server.post("/api/cases/\(live.info.id)/people/\(id)/posts", method: "DELETE"))
                        model.toast = t("Deleted: {n}", ["n": d.messages + d.pins + d.grounds])
                    } } }
                    Button(t("Cancel"), role: .cancel) {}
                } message: { Text(t("Every message of {name} in the common chat, and every report the team has not confirmed. Calls for help and “found” stay. This can’t be undone.", ["name": who(called)])) }
                .confirmationDialog(t("Ban from this search"), isPresented: $banning, titleVisibility: .visible) { Button(t("Ban from this search"), role: .destructive) { set(id, "blocked") } } message: {
                    let name = live.team.first { $0.id == id }?.name ?? live.searchers.first { $0.user_id == id }?.name
                    Text([name.map { who($0) }, current == "trusted" ? t("A ban also ends the invitation link of the approved volunteers. Make a new one for the others.") : nil].compactMap { $0 }.joined(separator: "\n"))
                }
        }
    }
}

/// Access by link, for people with or without an account. The server ties the role to the link.
struct Invite: View {
    @Environment(Model.self) private var model
    @State private var role = "volunteer"
    @State private var links: [String: URL] = [:]
    @State private var open: [Pending] = []
    @State private var mailing = false
    @State private var email = ""
    private struct Pending: Decodable, Identifiable { let id, role, name: String; let expires: Double }
    private struct Made: Decodable { let code: String? }
    private static let hints = ["volunteer": "Anyone can use it, as often as needed.", "trusted": "Sees protected details too. A whole group can use it for 7 days, so only send it to people you trust.",
                                "family": "Always sees the exact place and the health details, also after the search is closed. For one person, within 7 days.",
                                "moderator": "Edits details and checks reports. For one person, within 7 days.", "admin": "Manages everything, including the team. For one person, within 7 days."]
    var body: some View {
        Page(title: t("Invite")) {
            Form {
                Section {
                    Picker(t("As"), selection: $role) {
                        ForEach(model.live?.role == "admin" ? ["volunteer", "trusted", "family", "moderator", "admin"] : ["volunteer", "trusted", "moderator"], id: \.self) { Text(t(roleNames[$0] ?? "Volunteer")).tag($0) }
                    }
                } footer: { Text(t(Self.hints[role]!)) }
                Section {
                    if let url = links[role] {
                        QR(text: url.absoluteString)
                        ShareLink(item: url, subject: Text(t("Help find {name}", ["name": model.live?.info.name ?? ""])), message: Text(t("Help find {name}", ["name": model.live?.info.name ?? ""]))) { Label(t("Share"), systemImage: "square.and.arrow.up") }
                        Button(t("Copy link"), systemImage: "doc.on.doc") { UIPasteboard.general.url = url; model.toast = t("Link copied") }
                    } else { Button(t("Create a link"), systemImage: "link") { Task { await make() } } }
                    if model.mail { Button(t("E-mail"), systemImage: "envelope") { email = ""; mailing = true } }
                }
                .alert(t("E-mail"), isPresented: $mailing) {
                    TextField(t("E-mail"), text: $email).keyboardType(.emailAddress).textInputAutocapitalization(.never).autocorrectionDisabled()
                    Button(t("Send")) { let (r, to) = (role, email.trimmingCharacters(in: .whitespaces)); Task { if await model.act("POST", "invites", ["role": r, "email": to]) { model.toast = t("Invitation sent"); await load() } } }
                    Button(t("Cancel"), role: .cancel) {}
                }
                if !open.isEmpty {
                    Section(t("Open invitations")) {
                        ForEach(open) { l in
                            HStack {
                                VStack(alignment: .leading) { Text(t(roleNames[l.role] ?? "Volunteer")); Text("\(who(l.name)) · \(t("until {when}", ["when": when(l.expires)]))").font(.footnote).foregroundStyle(.secondary) }
                                Spacer()
                                Button(t("Withdraw")) { Task { if await model.act("DELETE", "invites/\(l.id)") { links = links.filter { $0.key == "volunteer" }; await load() } } }.buttonStyle(.bordered)
                            }
                        }
                    }
                }
            }
            .task { await load() }
            .task(id: role) { if role == "volunteer" { await make() } } // the address of the search: nothing is created for it
            .overlay(alignment: .top) { Toast() }
        }
    }
    private func load() async { if let id = model.caseId { open = (try? await model.server.get("/api/cases/\(id)/invites")) ?? [] } }
    private func make() async {
        guard let id = model.caseId else { return }
        if role == "volunteer" { links[role] = model.server.url("/s/\(id)"); return }
        let wanted = role
        await model.attempt {
            let m: Made = try model.server.decode(await model.server.post("/api/cases/\(id)/invites", ["role": wanted]))
            if let c = m.code { links[wanted] = model.server.url("/join/\(c)") }
        }
        await load()
    }
}

struct QR: View {
    let text: String
    private var picture: UIImage? {
        let f = CIFilter.qrCodeGenerator()
        f.message = Data(text.utf8)
        return f.outputImage.flatMap { CIContext().createCGImage($0, from: $0.extent) }.map { UIImage(cgImage: $0) }
    }
    var body: some View {
        if let picture { Image(uiImage: picture).interpolation(.none).resizable().scaledToFit().frame(maxWidth: 220).padding(12).background(.white, in: .rect(cornerRadius: 16)).frame(maxWidth: .infinity).accessibilityLabel(t("QR code")) }
    }
}

func directions(_ lat: Double, _ lng: Double) -> URL { URL(string: "https://maps.apple.com/?daddr=\(lat),\(lng)")! }
extension Model {
    /// " · 1.2 km away", when the phone knows where it is.
    func away(_ lat: Double, _ lng: Double) -> String? { position.map { " · " + t("{km} away", ["km": km(Geo.distance($0.lat, $0.lng, lat, lng))]) } }
}
