import CoreLocation
import SearchCore
import SwiftUI

/// Finding somebody for what the team needs, like a courier service of volunteers: the nearest are asked, and accept or not.

/// The kinds of help, as in `public/help.js`.
struct Kind { let label, icon: String
    static let all = [("Dog", "dog"), ("Drone", "fanblades"), ("Search by boat", "sailboat"), ("Plane, helicopter", "airplane"), ("Off-road vehicle", "truck.box"), ("Transport", "car"), ("Accommodation", "bed.double"), ("Camera footage", "video"),
                      ("First aid", "cross.case"), ("Food", "fork.knife"), ("Posters", "printer"), ("Phone calls", "phone"), ("On foot", "figure.walk")].map { Kind(label: $0.0, icon: $0.1) }
    static func icon(_ kind: String) -> String { all.first { $0.label == kind }?.icon ?? "mappin.and.ellipse" }
}

extension Help.Job {
    var color: Color { switch self { case .free: Color(.green); case .asked: Color(.asked); case .moving: Color(.blue) } }
}
extension Help {
    /// The same sign on the map and in the lists: free, asked, on the way, or somebody who may only be called.
    var icon: String { switch job { case .free: "person.fill"; case .asked: "hourglass"; case .moving: "figure.run"; case nil: "phone.fill" } }
}
/// What somebody available is doing, in words.
func doing(_ o: Help) -> String {
    let seen = o.at_t.map { nowMs() - $0 > 5 * 60_000 ? " · " + t("last seen {when}", ["when": when($0)]) : "" } ?? ""
    guard let g = o.order else { return t("available") + seen }
    return switch g.status {
    case "sent": t("asked {when}: {place}", ["when": when(g.t), "place": g.text]) + seen
    case "accepted": t("on the way, {km} left: {place}", ["km": km(Geo.distance(o.lat, o.lng, g.lat, g.lng)), "place": g.text]) + seen
    case "declined": t("can’t go: {place}", ["place": g.text]) + seen
    case "missed": t("no answer: {place}", ["place": g.text]) + seen
    default: t("done: {place}", ["place": g.text]) + seen
    }
}

/// How far the search for somebody has got.
func doing(_ n: Need, _ live: Live) -> String {
    let asked = n.people("sent"), going = n.people("accepted"), did = n.people("done"), name = who((going.first ?? did.first)?.name)
    func left() -> Int { max(1, Int((((asked[0].until ?? 0) - nowMs()) / 60_000).rounded(.up))) }
    if n.status == "done" { return going.isEmpty && did.isEmpty ? t("done") : t("done, {name}", ["name": name]) }
    if n.status == "open", n.count > 1 { return t("{n} of {count} found", ["n": going.count + did.count, "count": n.count]) + " · " + (asked.isEmpty ? t("still looking") : t("{n} asked", ["n": asked.count])) }
    if going.count > 1 { return t("{n} people are on the way", ["n": going.count]) }
    if let p = going.first {
        if p.checking { return t("{name} was asked: still on it?", ["name": name]) }
        return live.place(p).map { t("{name} is on the way, {km} left", ["name": name, "km": km(Geo.distance($0.lat, $0.lng, n.lat, n.lng))]) } ?? t("{name} is on the way", ["name": name])
    }
    if asked.isEmpty { return t("nobody yet, still looking") }
    return asked.count > 1 ? t("asked {n} people, {min} min left", ["n": asked.count, "min": left()]) : t("asked {name}, {min} min left", ["name": who(asked[0].name), "min": left()])
}

/// For the helper, always in sight: that the team sees them, how to stop it, and where they are needed.
struct DutyCard: View {
    @Environment(Model.self) private var model
    let live: Live, goTo: (CLLocationCoordinate2D) -> Void, search: () -> Void
    @State private var giving = false
    @State private var busy = false
    var body: some View {
        if live.job != nil || live.duty != nil {
            Group { if let n = live.job, let mine = n.mine { request(n, mine) } else { Available(id: live.info.id, title: t("You are available")) } }
                .padding(14).frame(maxWidth: .infinity, alignment: .leading).background(.quaternary.opacity(0.6), in: .rect(cornerRadius: 22))
        }
    }
    private func request(_ n: Need, _ mine: Need.Mine) -> some View {
        let asked = mine.status == "sent", here = model.position.map { ($0.lat, $0.lng) } ?? live.duty.map { ($0.lat, $0.lng) }, away = here.map { " · " + km(Geo.distance($0.0, $0.1, n.lat, n.lng)) } ?? ""
        return VStack(alignment: .leading, spacing: 10) {
            VStack(alignment: .leading, spacing: 2) {
                HStack(alignment: .firstTextBaseline) {
                    Text((asked ? t("The team needs you") : mine.checking ? t("Are you still on it?") : t("On your way")) + away).font(.subheadline.weight(.semibold)).foregroundStyle(asked || mine.checking ? Color(.asked) : Color(.blue))
                    Spacer(minLength: 8)
                    Button { goTo(.init(latitude: n.lat, longitude: n.lng)) } label: { Text(t("On map")).font(.subheadline).padding(.vertical, 12).contentShape(.rect) }.buttonStyle(.borderless).fixedSize().padding(.vertical, -12)
                }
                if !n.kind.isEmpty { Label(t(n.kind), systemImage: Kind.icon(n.kind)).font(.subheadline.weight(.semibold)) }
                Text(n.text).font(.title3.bold()).fixedSize(horizontal: false, vertical: true)
                if let c = company(n, mine, asked) { Text(c).font(.subheadline).foregroundStyle(.secondary).fixedSize(horizontal: false, vertical: true) }
            }
            HStack {
                if asked {
                    Button { answer(mine, n.full ? "also" : "accepted") } label: { label(n.full ? t("I’m going too") : t("I’m going")) }.buttonStyle(.borderedProminent)
                    Button { answer(mine, "declined") } label: { label(t("I can’t")) }.buttonStyle(.bordered)
                } else {
                    if mine.checking { Button { answer(mine, "accepted") } label: { label(t("Still on it")) }.buttonStyle(.borderedProminent) }
                    else { Link(destination: URL(string: "https://maps.apple.com/?daddr=\(n.lat),\(n.lng)")!) { label(t("Directions")) }.buttonStyle(.borderedProminent) }
                    Button { answer(mine, "done") } label: { label(t("Done")) }.buttonStyle(.bordered)
                }
            }.buttonBorderShape(.capsule).disabled(busy)
            if asked, live.duty == nil { Text(t("If you go, the team sees where you are until you are done.")).font(.footnote).foregroundStyle(.secondary).fixedSize(horizontal: false, vertical: true) }
            if !asked {
                HStack {
                    if model.walk == nil, live.can.ground { Button(t("Search"), action: search) }
                    Spacer()
                    Button(t("I can’t go after all")) { giving = true }
                }.font(.subheadline).buttonStyle(.borderless).frame(minHeight: 32)
            }
        }
        .confirmationDialog(t("I can’t go after all"), isPresented: $giving, titleVisibility: .visible) {
            Button(t("I can’t"), role: .destructive) { answer(mine, "declined") }
            Button(t("Cancel"), role: .cancel) {}
        } message: { Text(t("The team is told, and can send somebody else.")) }
    }
    /// Who else goes. Several may, but nobody should set out without knowing it.
    private func company(_ n: Need, _ mine: Need.Mine, _ asked: Bool) -> String? {
        if !asked { return mine.others > 0 ? t("{n} more on the way", ["n": mine.others]) : nil }
        if n.full { return n.count > 1 ? t("Enough people are going already. You can go too, if you like.") : t("Somebody is going already. You can go too, if you like.") }
        return n.count > 1 ? t("{count} people needed, {n} going so far", ["count": n.count, "n": mine.others]) : nil
    }
    private func label(_ text: String) -> some View { Text(text).font(.headline).lineLimit(1).minimumScaleFactor(0.7).frame(maxWidth: .infinity).padding(.vertical, 5) }
    private func answer(_ mine: Need.Mine, _ status: String) {
        busy = true
        if ["declined", "done"].contains(status) { model.ended = mine.id }
        Task { if await model.act("PATCH", "orders/\(mine.id)", ["status": status]), status == "done" { model.toast = t("Thank you!") }; busy = false }
    }
}

/// Says that the team can see this person, with the way to stop it in one tap.
struct Available: View {
    @Environment(Model.self) private var model
    let id: String, title: String
    var body: some View {
        HStack(spacing: 12) {
            Circle().fill(Color(.live)).frame(width: 12, height: 12).accessibilityHidden(true)
            VStack(alignment: .leading, spacing: 2) {
                Text(title).font(.headline)
                Text(t("The team sees roughly where you are, also with the screen off.")).font(.footnote).foregroundStyle(.secondary)
            }.fixedSize(horizontal: false, vertical: true)
            Spacer(minLength: 0)
            Button(t("Turn off")) { Task { if await model.available(false, in: id) { model.toast = t("The team no longer sees where you are.") } } }.buttonStyle(.bordered).buttonBorderShape(.capsule).fixedSize()
        }
    }
}

// MARK: for the team

/// How it stands: where somebody is missing, where somebody is going, and who is free.
struct Board: View {
    let live: Live
    var body: some View {
        HStack(spacing: 8) {
            ForEach([(live.needs.filter { $0.status == "open" }.count, Help.Job.asked, t("looking for somebody")), (live.needs.filter { $0.status == "taken" }.count, .moving, t("on the way")), (live.offers.filter { $0.job == .free }.count, .free, t("available"))], id: \.2) { n, job, name in
                VStack(spacing: 2) {
                    Text("\(n)").font(.title2.bold().monospacedDigit()).foregroundStyle(job.color)
                    Text(name).font(.footnote).foregroundStyle(.secondary).lineLimit(1).minimumScaleFactor(0.7)
                }.frame(maxWidth: .infinity).padding(.vertical, 8).background(.quaternary.opacity(0.5), in: .rect(cornerRadius: 16)).accessibilityElement(children: .combine)
            }
        }
    }
}

struct NeedRow: View {
    let need: Need, live: Live
    var body: some View {
        HStack(spacing: 12) {
            Image(systemName: Kind.icon(need.kind)).font(.title3).foregroundStyle(need.status == "open" ? Color(.asked) : need.status == "taken" ? Color(.blue) : Color(.green)).frame(width: 32).accessibilityHidden(true)
            VStack(alignment: .leading, spacing: 2) {
                Text(need.text).lineLimit(2).foregroundStyle(need.status == "done" ? .secondary : .primary)
                Text(doing(need, live)).font(.footnote).foregroundStyle(.secondary)
            }
            Spacer(minLength: 0)
        }.contentShape(.rect)
    }
}

/// One thing the team needs: who was asked, what they said, and what can be done about it.
struct NeedCard: View {
    @Environment(Model.self) private var model
    @Environment(\.dismiss) private var dismiss
    let id: String, goTo: (CLLocationCoordinate2D) -> Void
    private static let said = ["sent": "waiting for an answer", "accepted": "on the way", "declined": "can’t go", "missed": "no answer", "done": "done"]
    var body: some View {
        let n = model.live?.needs.first { $0.id == id }
        Page(title: n?.text ?? "") {
            if let live = model.live, let n {
                List {
                    Section { Label { VStack(alignment: .leading, spacing: 2) { Text(n.kind.isEmpty ? t("Anybody") : t(n.kind)).font(.headline); Text(doing(n, live)).foregroundStyle(.secondary) } } icon: { Image(systemName: Kind.icon(n.kind)) } }
                    if n.status != "done", live.info.status == "active" {
                        Section {
                            HStack {
                                if n.status == "taken", n.people("accepted").count == 1 { Button { act("POST", "/next") } label: { label(t("Ask somebody else")) }.buttonStyle(.bordered) }
                                Button { act("PATCH", "", ["status": "done"]) } label: { label(t("Done")) }.buttonStyle(.borderedProminent)
                            }.buttonBorderShape(.capsule).listRowBackground(Color.clear).listRowInsets(EdgeInsets())
                        }
                    }
                    if let people = n.people, !people.isEmpty {
                        let order = ["accepted", "sent", "done"] // who said no comes last
                        Section { Few(people.sorted { (order.firstIndex(of: $0.status) ?? 9, -$0.changed_t) < (order.firstIndex(of: $1.status) ?? 9, -$1.changed_t) }, 6) { p in
                            HStack(spacing: 12) {
                                Face(photo: p.avatar, size: 36)
                                VStack(alignment: .leading, spacing: 2) {
                                    Text(who(p.name))
                                    Text(t(Self.said[p.status] ?? "") + (p.status == "sent" ? "" : " · \(when(p.changed_t))")).font(.footnote).foregroundStyle(.secondary)
                                }
                                Spacer(minLength: 0)
                                Reach(phone: live.offers.first { $0.id == p.offer }?.phone ?? p.phone, with: p.with, name: p.name)
                            }
                        } }
                    }
                    Section {
                        Button(t("On map"), systemImage: "map") { dismiss(); goTo(.init(latitude: n.lat, longitude: n.lng)) }
                        Button(n.status == "done" ? t("Delete") : t("Call off"), systemImage: n.status == "done" ? "trash" : "xmark.circle", role: .destructive) { act("DELETE", "") }
                    }
                }
            } else { ContentUnavailableView(t("It is already gone"), systemImage: "mappin.slash") }
        }
    }
    private func label(_ text: String) -> some View { Text(text).font(.headline).lineLimit(1).minimumScaleFactor(0.7).frame(maxWidth: .infinity).padding(.vertical, 6) }
    private func act(_ method: String, _ path: String, _ body: [String: any Sendable] = [:]) { Task { if await model.act(method, "needs/\(id)\(path)", body) { dismiss() } } }
}

/// Somebody who offered help, with everything the team can do about it.
struct HelpCard: View {
    @Environment(Model.self) private var model
    @Environment(\.dismiss) private var dismiss
    let id: String, goTo: (CLLocationCoordinate2D) -> Void, send: (Help) -> Void, show: (String) -> Void
    @State private var writing = false
    var body: some View {
        let o = model.live?.offers.first { $0.id == id }
        Page(title: who(o?.name)) {
            if let live = model.live, let o {
                List {
                    Section {
                        Text(o.text).font(.title3).textSelection(.enabled)
                        Text("\(o.phone) · \(t("{km} away", ["km": km(Geo.distance(live.info.seen_lat, live.info.seen_lng, o.lat, o.lng))])) · \(when(o.t))").foregroundStyle(.secondary)
                        if let job = o.job { Label { Text(doing(o)) } icon: { Image(systemName: "circle.fill").font(.footnote).foregroundStyle(job.color) } }
                    }
                    if o.job == .asked || o.job == .moving {
                        if let need = o.order?.need_id { Section { Button(t("Show the request"), systemImage: "mappin.and.ellipse") { dismiss(); show(need) } } }
                    } else if o.job != nil, live.info.status == "active" {
                        Section {
                            Button { dismiss(); send(o) } label: { Text(t("Send somewhere")).font(.headline).frame(maxWidth: .infinity).padding(.vertical, 6) }
                                .buttonStyle(.borderedProminent).buttonBorderShape(.capsule).listRowBackground(Color.clear).listRowInsets(EdgeInsets())
                        }
                    }
                    if o.job == nil { Section { Text(t("They did not ask to be sent by the app. Call or write to them.")).foregroundStyle(.secondary) } }
                    Section {
                        if o.with != nil, o.with != model.me?.id { Button(t("Message in the app"), systemImage: "bubble.left.and.bubble.right") { writing = true } }
                        if let u = open(o.phone) { Link(destination: u) { Label(t("Call"), systemImage: "phone") } }
                        if let u = open(o.phone, "sms") { Link(destination: u) { Label(t("Text message"), systemImage: "message") } }
                        Button(t("On map"), systemImage: "map") { dismiss(); goTo(.init(latitude: o.lat, longitude: o.lng)) }
                        Button(o.status == "open" ? t("Mark as contacted") : t("Not contacted yet"), systemImage: o.status == "open" ? "checkmark.circle" : "circle") { Task { await model.change("offers", o.id, o.status == "open" ? "contacted" : "open") } }
                    }
                }
            } else { ContentUnavailableView(t("It is already gone"), systemImage: "person.slash") }
        }.sheet(isPresented: $writing) { if let o, let with = o.with { TalkPage(with: with, name: o.name).environment(model) } }
    }
}

/// A place or an area was chosen for something to do. `who`: the person dropped on it, or the one the crosshair was for, is asked first. Otherwise the nearest are.
struct Sending: Identifiable {
    let who: Help?, at: CLLocationCoordinate2D, area: Job?
    var polygon: [[Double]]?, km2 = 0.0
    /// The area is to be searched, and volunteers take it by themselves.
    var search = false
    var kind = "", text = "", count = 1
    let id = UUID()
}
/// One form for everything there is to do: what, where, and how many people.
struct NeedForm: View {
    @Environment(Model.self) private var model
    @Environment(\.dismiss) private var dismiss
    @State var to: Sending
    /// Marks an area instead of the point. What was written goes along.
    let mark: (Sending) -> Void
    /// The whole area, not something else to do in it.
    @State private var whole = false
    var body: some View {
        FormPage(title: to.who.map { t("Send {name}", ["name": who($0.name)]) } ?? t("New task"), button: to.search ? t("Save") : to.who == nil ? t("Find somebody") : t("Send request"), ready: !to.text.trimmingCharacters(in: .whitespaces).isEmpty, submit: {
            if to.search, let p = to.polygon { return await model.act("POST", "areas", ["name": String(to.text.prefix(60)), "polygon": p]) }
            var body: [String: any Sendable] = ["kind": to.kind, "text": to.text, "count": to.count, "lat": to.at.latitude, "lng": to.at.longitude]
            if let a = to.area, whole { body["area"] = a.id }
            if let o = to.who { body["offer"] = o.id }
            if let p = to.polygon { body["polygon"] = p }
            guard await model.act("POST", "needs", body) else { return false }
            model.toast = t("We are looking for somebody. You can follow it here.")
            return true
        }) {
            Section { TextField(to.search ? "" : t("Look around the old mill"), text: $to.text, axis: .vertical).lineLimit(to.search ? 1...2 : 2...5).accessibilityLabel(to.search ? t("Area name") : t("What should they do there?")) } header: { Text(to.search ? t("Area name") : t("What should they do there?")) }
                footer: { Text(to.who == nil ? "" : t("If they cannot go or do not answer in 10 minutes, somebody else is asked.")) }
            Section {
                if to.polygon != nil {
                    LabeledContent(t("Area"), value: "\(to.km2.formatted(.number.precision(.fractionLength(0...2)))) km²")
                    if to.who == nil { Toggle(isOn: $to.search.animation()) { Text(t("This is ground to search")); Text(t("Volunteers can take it.")) }.disabled(to.km2 > Outline.largest) }
                } else if to.area == nil { Button(t("Mark an area instead of a point"), systemImage: "skew") { dismiss(); mark(to) } }
                if let a = to.area { Toggle(t("Search the whole area “{name}”", ["name": a.name ?? ""]), isOn: $whole) }
            } footer: { if to.area != nil { Text(t("When they are done, the area counts as done.")) } }
            if let o = to.who { Section { Text("\(o.text) · \(t("{km} away", ["km": km(Geo.distance(o.lat, o.lng, to.at.latitude, to.at.longitude))]))").foregroundStyle(.secondary) } }
            else if !to.search {
                Section {
                    Picker(selection: $to.kind) {
                        Label(t("Anybody"), systemImage: "person.2").tag("")
                        ForEach(Kind.all, id: \.label) { Label(t($0.label), systemImage: $0.icon).tag($0.label) }
                    } label: { Text(t("What is needed")) }.pickerStyle(.navigationLink)
                    Stepper(value: $to.count, in: 1...50) { LabeledContent(t("How many people are needed?"), value: "\(to.count)") }
                } footer: { Text(t("Everybody close by is told at once. The 20 nearest are also asked in person, and 20 more every 3 minutes until enough have accepted.")) }
            }
        }.onAppear { if to.text.isEmpty, let a = to.area { (to.text, whole) = (a.name ?? "", true) } }
            // Another text is another errand: "look into the well" doesn't finish the area.
            .onChange(of: to.text) { old, now in if !old.isEmpty { whole = to.area != nil && now.trimmingCharacters(in: .whitespaces) == to.area?.name } }
    }
}

/// The kinds of zones, as on the website.
struct ZoneLook { let kind, label, hint, icon: String, color: UIColor
    static let all = [ZoneLook(kind: "danger", label: "Danger", hint: "Phones warn whoever walks in.", icon: "exclamationmark.triangle.fill", color: UIColor(resource: .red)),
                      ZoneLook(kind: "closed", label: "No entry", hint: "Private ground, police at work. Phones warn here too.", icon: "nosign", color: UIColor(resource: .violet)),
                      ZoneLook(kind: "likely", label: "Probably here", hint: "Last phone signal, or where they might have gone.", icon: "scope", color: UIColor(resource: .go)),
                      ZoneLook(kind: "base", label: "Meeting point", hint: "Parking, food, first aid.", icon: "flag.fill", color: UIColor(resource: .teal))]
    /// A newer kind is at least shown.
    static func of(_ kind: String) -> ZoneLook { all.first { $0.kind == kind } ?? ZoneLook(kind: kind, label: "Other", hint: "", icon: "mappin.circle", color: UIColor(resource: .ink)) }
}
/// The one question after an outline was drawn.
struct What: View {
    let o: Outline, task: (Bool) -> Void, done: () -> Void
    var body: some View {
        Page(title: t("What is this?")) {
            List {
                Section {
                    row("Area to search", o.fits(Outline.largest) ? t("Volunteers can take it.") : t("The area is too large (max. {max} km²).", ["max": Int(Outline.largest)]), "figure.walk", Color(.go)) { task(true) }.disabled(!o.fits(Outline.largest))
                    row("Something else to do here", t("The nearest helpers are asked."), "person.wave.2.fill", Color(.asked)) { task(false) }
                }
                Section { ForEach(ZoneLook.all, id: \.kind) { z in NavigationLink { ZoneForm(kind: z.kind, polygon: o.polygon, done: done) } label: { Entry(t(z.label), z.icon, Color(z.color), hint: t(z.hint)) } } }
            }
        }
    }
    private func row(_ name: String, _ hint: String, _ icon: String, _ color: Color, _ go: @escaping () -> Void) -> some View { Button(action: go) { Entry(t(name), icon, color, hint: hint) }.buttonStyle(.plain) }
}
/// Name and description of a zone, new or old.
struct ZoneForm: View {
    @Environment(Model.self) private var model
    @State var kind: String
    var polygon: [[Double]] = [], old: Zone?
    let done: () -> Void
    @State private var name = ""
    @State private var note = ""
    @State private var busy = false
    var body: some View {
        Form {
            if old != nil { Picker(t("What is this?"), selection: $kind) { ForEach(ZoneLook.all, id: \.kind) { Text(t($0.label)).tag($0.kind) } } }
            Section { TextField(t("Name"), text: $name); TextField(t("Description"), text: $note, axis: .vertical).lineLimit(2...5) } footer: { Text(t(ZoneLook.of(kind).hint)) }
            Section {
                Button {
                    busy = true
                    Task {
                        var body: [String: any Sendable] = ["kind": kind, "name": String(name.prefix(60)), "note": String(note.prefix(200))]
                        if old == nil { body["polygon"] = polygon }
                        if await model.act(old == nil ? "POST" : "PATCH", old.map { "zones/\($0.id)" } ?? "zones", body) { done() }
                        busy = false
                    }
                } label: { Text(t("Save")).font(.headline).frame(maxWidth: .infinity).padding(.vertical, 6) }
                    .buttonStyle(.borderedProminent).buttonBorderShape(.capsule).disabled(busy || name.trimmingCharacters(in: .whitespaces).isEmpty)
                    .listRowBackground(Color.clear).listRowInsets(EdgeInsets())
            }
        }.navigationTitle(t(ZoneLook.of(kind).label)).navigationBarTitleDisplayMode(.inline).onAppear { if let old, name.isEmpty { (name, note) = (old.name, old.note ?? "") } }
    }
}
/// A zone tapped on the map or in the list.
struct ZoneCard: View {
    @Environment(Model.self) private var model
    @Environment(\.dismiss) private var dismiss
    let id: String
    @State private var deleting = false
    var body: some View {
        let z = model.live?.zones.first { $0.id == id }
        Page(title: z?.name ?? t("Zones")) {
            if let z {
                let look = ZoneLook.of(z.kind), n = Double(max(z.polygon.count, 1)), lat = z.polygon.reduce(0) { $0 + $1[0] } / n, lng = z.polygon.reduce(0) { $0 + $1[1] } / n
                List {
                    Section { Entry(t(look.label), look.icon, Color(look.color), hint: t(look.hint)); if let n = z.note, !n.isEmpty { Text(n) }
                        if let far = model.away(lat, lng) { Text(far.dropFirst(3)).foregroundStyle(.secondary) }
                        if z.kind == "base" { Link(destination: directions(lat, lng)) { Label(t("Directions"), systemImage: "arrow.triangle.turn.up.right.diamond") } } }
                    if model.live?.staff == true {
                        Section {
                            NavigationLink { ZoneForm(kind: z.kind, old: z) { dismiss() } } label: { Label(t("Edit"), systemImage: "pencil") }
                            Button(t("Delete"), systemImage: "trash", role: .destructive) { deleting = true }
                        }
                    }
                }.confirmationDialog(t("Delete it?"), isPresented: $deleting, titleVisibility: .visible) { Button(t("Delete"), role: .destructive) { Task { if await model.act("DELETE", "zones/\(id)") { dismiss() } } } }
            } else { ContentUnavailableView(t("It is already gone"), systemImage: "skew") }
        }
    }
}

/// Everything that can be done at a place of the map. Everybody sees only what they may do.
/// Who should go to this place: the nearest first, and with many people by name or by what they offer.
struct Whom: View {
    @Environment(Model.self) private var model
    let at: CLLocationCoordinate2D, pick: (Help) -> Void
    @State private var words = ""
    var body: some View {
        let free = model.live?.free(near: at.latitude, at.longitude, words) ?? []
        List(free) { o in
            Button { pick(o) } label: {
                HStack {
                    VStack(alignment: .leading, spacing: 2) { Text(who(o.name)); Text(o.text).font(.footnote).foregroundStyle(.secondary).lineLimit(2) }
                    Spacer()
                    Text(km(Geo.distance(at.latitude, at.longitude, o.lat, o.lng))).font(.footnote.monospacedDigit()).foregroundStyle(.secondary)
                }.contentShape(.rect)
            }.buttonStyle(.plain)
        }
        .overlay { if free.isEmpty { ContentUnavailableView(t("Nobody matches"), systemImage: "person.slash") } }
        .searchable(text: $words, placement: .navigationBarDrawer(displayMode: .always), prompt: Text(t("Name, or what they offer")))
        .navigationTitle(t("Send somebody here"))
    }
}
struct HereMenu: View {
    @Environment(Model.self) private var model
    @Environment(\.dismiss) private var dismiss
    let at: CLLocationCoordinate2D, send: (Help?) -> Void, mark: (Bool) -> Void, report: () -> Void
    var body: some View {
        Page(title: t("What do you want to do here?")) {
            if let live = model.live {
                List {
                    if live.staff {
                        row("New task here", "person.wave.2") { send(nil) }
                        if live.offers.contains(where: { $0.job == .free }) {
                            NavigationLink { Whom(at: at) { dismiss(); send($0) } } label: { Label(t("Send somebody here"), systemImage: "figure.walk.motion").frame(maxWidth: .infinity, alignment: .leading) }
                        }
                        row("Mark an area", "skew") { mark(false) }
                    }
                    row("Report something here", "plus.bubble") { if model.joined { report() } else { model.asking = .join } }
                    if live.can.ground { row("Searched without the app", "checkmark.square") { if model.joined { mark(true) } else { model.asking = .join } } }
                    Link(destination: URL(string: "https://maps.apple.com/?daddr=\(at.latitude),\(at.longitude)")!) { Label(t("Directions"), systemImage: "arrow.triangle.turn.up.right.diamond") }
                }.contentMargins(.top, 8, for: .scrollContent)
            }
        }
    }
    private func row(_ name: String, _ icon: String, _ go: @escaping () -> Void) -> some View { Button { dismiss(); go() } label: { Label(t(name), systemImage: icon) } }
}
