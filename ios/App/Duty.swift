import CoreLocation
import SearchCore
import SwiftUI

/// Sending helpers, like a courier service of volunteers: whoever is available gets a request, and accepts it or not.

extension Help.Job {
    var color: Color { switch self { case .free: Color(.green); case .asked: Color(.asked); case .moving: Color(.blue) } }
}
/// What somebody available is doing, in words.
func doing(_ o: Help) -> String {
    let seen = o.at_t.map { nowMs() - $0 > 5 * 60_000 ? " · " + t("last seen {when}", ["when": when($0)]) : "" } ?? ""
    guard let g = o.order else { return t("available") + seen }
    return switch g.status {
    case "sent": t("asked {when}: {place}", ["when": when(g.t), "place": g.text]) + seen
    case "accepted": t("on the way, {km} left: {place}", ["km": km(Geo.distance(o.lat, o.lng, g.lat, g.lng)), "place": g.text]) + seen
    case "declined": t("can’t go: {place}", ["place": g.text]) + seen
    default: t("done: {place}", ["place": g.text]) + seen
    }
}

/// For the helper, always in sight: that the team sees them, how to stop it, and where they are needed.
struct DutyCard: View {
    @Environment(Model.self) private var model
    let live: Live, goTo: (CLLocationCoordinate2D) -> Void, search: () -> Void
    @State private var giving = false
    @State private var busy = false
    var body: some View {
        if let o = live.duty {
            Group { if let g = o.order, o.job != .free { request(o, g) } else { Available(id: live.info.id, title: t("You are available")) } }
                .padding(14).frame(maxWidth: .infinity, alignment: .leading).background(.quaternary.opacity(0.6), in: .rect(cornerRadius: 22))
        }
    }
    private func request(_ o: Help, _ g: Help.Order) -> some View {
        let here = model.position, away = km(Geo.distance(here?.lat ?? o.lat, here?.lng ?? o.lng, g.lat, g.lng)), asked = o.job == .asked
        return VStack(alignment: .leading, spacing: 10) {
            VStack(alignment: .leading, spacing: 2) {
                HStack(alignment: .firstTextBaseline) {
                    Text("\(asked ? t("The team needs you") : t("On your way")) · \(away)").font(.subheadline.weight(.semibold)).foregroundStyle(asked ? Color(.asked) : Color(.blue))
                    Spacer(minLength: 8)
                    Button { goTo(.init(latitude: g.lat, longitude: g.lng)) } label: { Text(t("On map")).font(.subheadline).padding(.vertical, 12).contentShape(.rect) }.buttonStyle(.borderless).fixedSize().padding(.vertical, -12)
                }
                Text(g.text).font(.title3.bold()).fixedSize(horizontal: false, vertical: true)
            }
            HStack {
                if asked {
                    Button { answer(g, "accepted") } label: { label(t("I’m going")) }.buttonStyle(.borderedProminent)
                    Button { answer(g, "declined") } label: { label(t("I can’t")) }.buttonStyle(.bordered)
                } else {
                    Link(destination: URL(string: "https://maps.apple.com/?daddr=\(g.lat),\(g.lng)")!) { label(t("Directions")) }.buttonStyle(.borderedProminent)
                    Button { answer(g, "done") } label: { label(t("Done")) }.buttonStyle(.bordered)
                }
            }.buttonBorderShape(.capsule).disabled(busy)
            if !asked {
                HStack {
                    if model.walk == nil, live.can.ground { Button(t("Search"), action: search) }
                    Spacer()
                    Button(t("I can’t go after all")) { giving = true }
                }.font(.subheadline).buttonStyle(.borderless).frame(minHeight: 32)
            }
        }
        .confirmationDialog(t("I can’t go after all"), isPresented: $giving, titleVisibility: .visible) {
            Button(t("I can’t"), role: .destructive) { answer(g, "declined") }
            Button(t("Cancel"), role: .cancel) {}
        } message: { Text(t("The team is told, and can send somebody else.")) }
    }
    private func label(_ text: String) -> some View { Text(text).font(.headline).lineLimit(1).minimumScaleFactor(0.7).frame(maxWidth: .infinity).padding(.vertical, 5) }
    private func answer(_ g: Help.Order, _ status: String) {
        busy = true
        Task { if await model.act("PATCH", "orders/\(g.id)", ["status": status]), status == "done" { model.toast = t("Thank you!") }; busy = false }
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
                Text(t("The team sees where you are, also with the screen off.")).font(.footnote).foregroundStyle(.secondary)
            }.fixedSize(horizontal: false, vertical: true)
            Spacer(minLength: 0)
            Button(t("Turn off")) { Task { if await model.available(false, in: id) { model.toast = t("The team no longer sees where you are.") } } }.buttonStyle(.bordered).buttonBorderShape(.capsule).fixedSize()
        }
    }
}

// MARK: for the team

/// How many are free, asked and on the way.
struct Board: View {
    let offers: [Help]
    var body: some View {
        HStack(spacing: 8) {
            ForEach([(Help.Job.free, t("available")), (.asked, t("asked")), (.moving, t("on the way"))], id: \.1) { job, name in
                VStack(spacing: 2) {
                    Text("\(offers.filter { $0.job == job }.count)").font(.title2.bold().monospacedDigit()).foregroundStyle(job.color)
                    Text(name).font(.footnote).foregroundStyle(.secondary).lineLimit(1).minimumScaleFactor(0.7)
                }.frame(maxWidth: .infinity).padding(.vertical, 8).background(.quaternary.opacity(0.5), in: .rect(cornerRadius: 16)).accessibilityElement(children: .combine)
            }
        }
    }
}

/// Somebody who offered help, with everything the team can do about it.
struct HelpCard: View {
    @Environment(Model.self) private var model
    @Environment(\.dismiss) private var dismiss
    let id: String, goTo: (CLLocationCoordinate2D) -> Void, send: (Help) -> Void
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
                    if o.job != nil, live.info.status == "active" {
                        Section {
                            Button { dismiss(); send(o) } label: { Text(t("Send somewhere")).font(.headline).frame(maxWidth: .infinity).padding(.vertical, 6) }
                                .buttonStyle(.borderedProminent).buttonBorderShape(.capsule).listRowBackground(Color.clear).listRowInsets(EdgeInsets())
                        }
                    }
                    Section {
                        if let g = o.order, o.job != .free, o.job != nil { Button(t("Call off"), systemImage: "xmark.circle", role: .destructive) { Task { await model.act("DELETE", "orders/\(g.id)") } } }
                        if let u = open(o.phone) { Link(destination: u) { Label(t("Call"), systemImage: "phone") } }
                        if let u = URL(string: "sms:\(o.phone.filter { $0.isNumber || $0 == "+" })") { Link(destination: u) { Label(t("Text message"), systemImage: "message") } }
                        Button(t("On map"), systemImage: "map") { dismiss(); goTo(.init(latitude: o.lat, longitude: o.lng)) }
                        Button(o.status == "open" ? t("Mark as contacted") : t("Not contacted yet"), systemImage: o.status == "open" ? "checkmark.circle" : "circle") { Task { await model.change("offers", o.id, o.status == "open" ? "contacted" : "open") } }
                    }
                }
            } else { ContentUnavailableView(t("It is already gone"), systemImage: "person.slash") }
        }
    }
}

/// Somebody was dropped on a place, or the crosshair was put there: what should they do?
struct Sending: Identifiable {
    let who: Help, at: CLLocationCoordinate2D, area: Job?
    var id: String { "\(who.id) \(at.latitude) \(at.longitude)" }
}
struct OrderForm: View {
    @Environment(Model.self) private var model
    let to: Sending
    @State private var text = ""
    var body: some View {
        FormPage(title: who(to.who.name), button: t("Send"), ready: !text.trimmingCharacters(in: .whitespaces).isEmpty, submit: {
            var body: [String: any Sendable] = ["offer": to.who.id, "text": text, "lat": to.at.latitude, "lng": to.at.longitude]
            if let a = to.area { body["area"] = a.id }
            guard await model.act("POST", "orders", body) else { return false }
            model.toast = t("Asked. You will see the answer here.")
            return true
        }) {
            Section { TextField(t("Look around the old mill"), text: $text, axis: .vertical).lineLimit(2...5) } header: { Text(t("What should they do there?")) } footer: { Text(t("They get a notification, and accept it or not.")) }
            Section { Text("\(to.who.text) · \(t("{km} away", ["km": km(Geo.distance(to.who.lat, to.who.lng, to.at.latitude, to.at.longitude))]))").foregroundStyle(.secondary) }
        }.onAppear { if text.isEmpty { text = to.area?.name ?? "" } }
    }
}
