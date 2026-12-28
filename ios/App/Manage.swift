import CoreLocation
import PhotosUI
import SearchCore
import SwiftUI
import UniformTypeIdentifiers

/// Forms that start, describe, protect and close a search, and what surrounds them.

/// A form in a sheet with cancel and confirm, that stays open when the server says no.
struct FormPage<Content: View>: View {
    @Environment(Model.self) private var model
    @Environment(\.dismiss) private var dismiss
    let title: String, button: String
    var ready = true
    let submit: () async -> Bool
    @ViewBuilder let content: Content
    @State private var busy = false
    var body: some View {
        NavigationStack {
            Form { content }
                .scrollDismissesKeyboard(.interactively)
                .navigationTitle(title).navigationBarTitleDisplayMode(.inline)
                .toolbar {
                    ToolbarItem(placement: .cancellationAction) { Button(t("Cancel")) { dismiss() } }
                    ToolbarItem(placement: .confirmationAction) {
                        Button(button) { busy = true; Task { if await submit() { dismiss() }; busy = false } }.disabled(busy || !ready)
                    }
                }
                .overlay(alignment: .top) { Toast() }
        }.interactiveDismissDisabled(busy)
    }
}

struct PhotoField: View {
    @Environment(Model.self) private var model
    let label: String, old: String?
    @Binding var photo: Data?
    @State private var picked: PhotosPickerItem?
    var body: some View {
        let shown = photo
        PhotosPicker(selection: $picked, matching: .images) {
            HStack(spacing: 14) {
                if let shown, let i = UIImage(data: shown) { Image(uiImage: i).resizable().scaledToFill().frame(width: 60, height: 60).clipShape(.circle) } else { Face(photo: old, size: 60) }
                Text(label)
            }
        }
        .onChange(of: picked) { _, item in Task { if let d = await picture(item, model) { photo = d } } }
    }
}

struct FactDraft: Identifiable { let id = UUID(); var fact = Fact() }
/// As many as they like, about anything, each with a picture if there is one.
struct FactFields: View {
    @Environment(Model.self) private var model
    @Binding var facts: [FactDraft]
    var body: some View {
        ForEach($facts) { $d in
            Section {
                TextField(t("Name, for example licence plate"), text: $d.fact.label)
                TextField(t("Value"), text: $d.fact.value, axis: .vertical)
                FactPhoto(photo: $d.fact.photo)
                Toggle(t("Only the team sees it"), isOn: Binding { d.fact.staff == true } set: { d.fact.staff = $0 })
                Button(t("Delete"), role: .destructive) { facts.removeAll { $0.id == d.id } }
            } header: { if d.id == facts.first?.id { Text(t("Other details")) } }
        }
        Section { Button(t("Add a detail"), systemImage: "plus") { facts.append(FactDraft()) } } footer: { Text(t("Anything that can help, for example a licence plate with a photo of the car.") + " " + t("Shown to those who have joined the search, not on the public page, poster or shared picture.")) }
    }
}
/// The picture goes up as soon as it is chosen, so the form only remembers its name.
private struct FactPhoto: View {
    @Environment(Model.self) private var model
    @Binding var photo: String?
    @State private var picked: PhotosPickerItem?
    @State private var busy = false
    var body: some View {
        if let photo { Picture(name: photo) { $0.resizable().scaledToFit().frame(maxWidth: .infinity, maxHeight: 200) } placeholder: { ProgressView().frame(maxWidth: .infinity, minHeight: 80) } }
        let (label, waiting) = (photo == nil ? t("Add a photo") : t("Another photo"), busy)
        PhotosPicker(selection: $picked, matching: .images) { HStack { Label(label, systemImage: "photo"); if waiting { Spacer(); ProgressView() } } }.disabled(busy)
            .onChange(of: picked) { _, item in
                guard let item else { return }
                picked = nil; busy = true
                Task { if let d = await picture(item, model) { _ = await model.attempt { photo = try await model.upload(d) } }; busy = false }
            }
    }
}

/// It stands in a form that scrolls. A finger that only wants to go on must not move the place, by kilometres and without a word.
struct PlaceField: View {
    @Environment(Model.self) private var model
    @Binding var center: CLLocationCoordinate2D
    var live: Live?
    @State private var moving = false
    @State private var focus: MapView.Focus?
    var body: some View {
        MapView(live: live, me: live == nil ? nil : model.position, focus: focus, center: Binding { center } set: { if moving { center = $0 } })
            .frame(height: 240).listRowInsets(EdgeInsets()).allowsHitTesting(moving)
            .overlay { Image(systemName: "mappin").font(.largeTitle).foregroundStyle(.red).offset(y: -16).allowsHitTesting(false) }
            .overlay(alignment: .bottom) { if !moving { Button(t("Change the place")) { moving = true }.buttonStyle(.borderedProminent).buttonBorderShape(.capsule).padding(12) } }
            .task { try? await Task.sleep(for: .seconds(0.3)); if !moving { focus = .init(at: [center]) } } // the form learns the place a moment later
    }
}

/// A chosen picture, small and without metadata. Says so when it can't be read.
@MainActor func picture(_ item: PhotosPickerItem?, _ model: Model) async -> Data? {
    guard let item else { return nil }
    if let d = try? await item.loadTransferable(type: Data.self), let i = UIImage(data: d), let x = shrink(i) { return x }
    model.toast = t("This picture can’t be opened")
    return nil
}

/// Starts a new search (`old` is nil) or changes the details of one.
struct CaseForm: View {
    @Environment(Model.self) private var model
    let old: Case?
    @State private var name = ""
    @State private var age = ""
    @State private var seen = Date.now
    @State private var place = ""
    @State private var clothing = ""
    @State private var text = ""
    @State private var health = ""
    @State private var police = ""
    @State private var photo: Data?
    @State private var facts: [FactDraft] = []
    @State private var center = CLLocationCoordinate2D(latitude: 47.4979, longitude: 19.0402)
    @State private var allowed = false
    /// As it was when the form was opened: somebody else may change it in the meantime.
    @State private var first: Case?
    @State private var once = onceKey() // sent again after a lost answer, it is still one search
    var body: some View {
        FormPage(title: old == nil ? t("Someone is missing") : t("Edit details"), button: old == nil ? t("Start the search") : t("Save"), ready: !name.trimmingCharacters(in: .whitespaces).isEmpty && (old != nil || allowed) && facts.allSatisfy(\.fact.ready), submit: save) {
            if old == nil { Section { Emergency().listRowBackground(Color.clear).listRowInsets(EdgeInsets()) } footer: { Text(t("Don’t wait. This site supports the police search, it doesn’t replace it.")) } }
            Section {
                PhotoField(label: t("Picture"), old: old?.photo, photo: $photo)
                TextField(t("Name"), text: $name)
                TextField(t("Age"), text: $age).keyboardType(.numberPad)
            }
            Section(t("Last seen")) {
                DatePicker(t("When"), selection: $seen, in: ...Date.now)
                TextField(t("Town, street, landmark"), text: $place)
                PlaceField(center: $center)
            }
            Section {
                TextField(t("Clothing"), text: $clothing, axis: .vertical)
                TextField(t("Height, hair, distinguishing marks, where they may be heading"), text: $text, axis: .vertical).lineLimit(3...10)
                TextField(t("Police case number"), text: $police)
            }
            Section { TextField(t("Health"), text: $health, axis: .vertical) } footer: { Text(t("Under “Who sees what” you decide who can read this. By default only the team.")) }
            FactFields(facts: $facts)
            if old == nil {
                Section { Toggle(t("I am a relative, or acting at their request"), isOn: $allowed) }
                    footer: { Text(t("I may share these details and the photo, and I know that they become public. We don’t look for people who are fleeing abuse. Misuse gets reported.")) }
            }
        }
        .task {
            if first != nil { return }
            if let c = old {
                first = c
                (name, age, seen, place) = (c.name, c.age.map(String.init) ?? "", Date(timeIntervalSince1970: c.seen_at / 1000), c.seen_place)
                (clothing, text, health, police) = (c.clothing, c.description, c.health, c.police_ref)
                center = .init(latitude: c.seen_lat, longitude: c.seen_lng)
                facts = (c.facts ?? []).map { FactDraft(fact: $0) }
            } else if let p = CLLocationManager().location { center = p.coordinate }
        }
    }
    private func save() async -> Bool {
        struct Made: Decodable { let id: String }
        return await model.attempt {
            var b: [String: any Sendable] = ["name": name, "age": Int(age).map { $0 as any Sendable } ?? NSNull(), "seen_at": (min(seen, .now).timeIntervalSince1970 * 1000).rounded(), "seen_lat": center.latitude, "seen_lng": center.longitude,
                                             "seen_place": place, "clothing": clothing, "description": text, "health": health, "police_ref": police]
            if let c = first { // only what was changed here, so that two people can edit at the same time
                let same: [String: Bool] = ["name": name == c.name, "age": Int(age) == c.age, "seen_at": abs(seen.timeIntervalSince1970 * 1000 - c.seen_at) < 1000, "seen_place": place == c.seen_place, "clothing": clothing == c.clothing,
                                            "description": text == c.description, "health": health == c.health, "police_ref": police == c.police_ref]
                for (k, equal) in same where equal { b[k] = nil }
                if Geo.distance(center.latitude, center.longitude, c.seen_lat, c.seen_lng) < 1 { b["seen_lat"] = nil; b["seen_lng"] = nil }
            } else { b["once"] = once }
            let own = facts.map(\.fact).filter { !$0.empty }
            if own != first?.facts ?? [] { b["facts"] = own.map { ["label": $0.label, "value": $0.value, "photo": $0.photo.map { $0 as any Sendable } ?? NSNull(), "staff": $0.staff == true] as [String: any Sendable] } }
            if let photo { b["photo"] = try await model.upload(photo) }
            if b.isEmpty { return }
            if let old { try await model.server.post("/api/cases/\(old.id)", b, method: "PATCH") }
            else { let m: Made = try model.server.decode(await model.server.post("/api/cases", b)); await model.refresh(); model.open(m.id) }
        }
    }
}

struct Privacy: View {
    @Environment(Model.self) private var model
    @State private var s = Settings.balanced
    @State private var first: Settings?
    /// One of the three as a whole.
    @State private var picked: Settings?
    private let presets: [(String, String, Settings)] = [("Open", "For a well-known, simple search", .open), ("Balanced", "Health and unchecked reports stay with the team", .balanced), ("Protected", "If someone may want to harm them: strangers see neither the place nor the map", .protected)]
    var body: some View {
        FormPage(title: t("Who sees what"), button: t("Save"), submit: {
            // Only what was changed: another admin may have protected the place while this was open.
            func values(_ s: Settings) -> [String: Int] { ["place": s.place, "health": s.health, "people": s.people, "ground": s.ground, "reports": s.reports, "chat": s.chat, "review": s.review ? 1 : 0, "hide_closed": s.hide_closed ? 1 : 0] }
            let old = first.map(values) ?? [:]
            var body: [String: any Sendable] = [:]
            for (k, v) in values(s) where picked == s || old[k] != v { body[k] = ["review", "hide_closed"].contains(k) ? v == 1 : v }
            return body.isEmpty ? true : await model.act("POST", "settings", body)
        }) {
            Section {
                ForEach(presets, id: \.0) { name, hint, preset in
                    Button { (s, picked) = (preset, preset) } label: {
                        HStack {
                            VStack(alignment: .leading, spacing: 2) { Text(t(name)).font(.headline); Text(t(hint)).font(.footnote).foregroundStyle(.secondary) }
                            Spacer()
                            if s == preset { Image(systemName: "checkmark").foregroundStyle(.tint) }
                        }.contentShape(.rect)
                    }.buttonStyle(.plain).accessibilityAddTraits(s == preset ? .isSelected : [])
                }
            } footer: { Text(t("Anyone can join, even anonymously. If someone dangerous may be watching, choose “approved volunteers”.")) }
            Section(t("Fine-tune")) {
                level("Exact place last seen", $s.place); level("Health", $s.health); level("Where searchers are", $s.people)
                level("Searched ground, tasks", $s.ground); level("Reports", $s.reports); level("Chat", $s.chat, from: 1)
            }
            Section { Toggle(t("The team checks reports first"), isOn: $s.review) } footer: { Text(t("Volunteers see a sighting only after it is confirmed.")) }
            Section { Toggle(t("Hide everything once closed"), isOn: $s.hide_closed) } footer: { Text(t("Name, photo and map disappear for everyone but the team.")) }
        }.onAppear { if first == nil { first = model.live?.settings; s = first ?? s } }
    }
    private func level(_ name: String, _ value: Binding<Int>, from: Int = 0) -> some View {
        Picker(t(name), selection: value) { ForEach(from..<4, id: \.self) { Text(t(["Everyone", "Joined volunteers", "Approved volunteers", "Team"][$0])).tag($0) } }
    }
}

struct ContactForm: View {
    @Environment(Model.self) private var model
    @State private var kind = "link"
    @State private var title = ""
    @State private var value = ""
    @State private var staff = false
    var body: some View {
        FormPage(title: t("New contact"), button: t("Add"), ready: !title.isEmpty && !value.isEmpty, submit: { await model.act("POST", "resources", ["kind": kind, "title": title, "value": value, "staff": staff]) }) {
            Picker("", selection: $kind) { Text("Link").tag("link"); Text(t("Phone")).tag("phone"); Text(t("Information")).tag("note") }.pickerStyle(.segmented).labelsHidden()
            TextField(t("Facebook group, detective, shelter…"), text: $title)
            TextField(t("Link, number or text"), text: $value, axis: kind == "note" ? .vertical : .horizontal).keyboardType(kind == "link" ? .URL : kind == "phone" ? .phonePad : .default).textInputAutocapitalization(kind == "link" ? .never : nil)
            Toggle(t("Only visible to the team"), isOn: $staff)
            if (model.live?.settings?.place ?? 0) > 0 { Text(t("Everyone sees a phone number; links and information only those who may see the exact place.")).font(.footnote).foregroundStyle(.secondary) }
        }.halfSheet()
    }
}

/// Ground that others walked without the app, after its outline was drawn.
struct GroundForm: View {
    @Environment(Model.self) private var model
    let polygon: [[Double]], done: () -> Void
    @State private var note = ""
    @State private var people = 1
    @State private var at = Date.now
    var body: some View {
        FormPage(title: t("Searched without the app"), button: t("Save"), ready: !note.trimmingCharacters(in: .whitespaces).isEmpty, submit: {
            let ok = await model.act("POST", "grounds", ["polygon": polygon, "note": note, "people": people, "late": max(0, (Date.now.timeIntervalSince(at) * 1000).rounded())])
            if ok { done() }
            return ok
        }) {
            Section(t("Who searched here?")) { TextField(t("Village seniors, volunteer firefighters…"), text: $note, axis: .vertical) }
            Section {
                Stepper(value: $people, in: 1...500) { LabeledContent(t("How many?"), value: "\(people)") }
                DatePicker(t("When"), selection: $at, in: ...Date.now)
            } footer: { Text(model.live?.staff == true ? "" : t("It counts as searched once the team has confirmed it.")) }
        }.halfSheet()
    }
}

struct TrackForm: View {
    @Environment(Model.self) private var model
    @State private var mode = Mode.foot
    @State private var points: [Fix] = []
    @State private var file: String?
    @State private var choosing = false
    var body: some View {
        FormPage(title: t("Add a recorded track"), button: t("Add"), ready: points.count > 1, submit: {
            await model.act("POST", "tracks", ["mode": mode.rawValue, "people": 1, "points": points.map { ["lat": $0.lat, "lng": $0.lng, "t": $0.t] }])
        }) {
            Section { ModePicker(mode: $mode) } footer: { Text(t("From a handheld GPS, a sports watch or a dog collar. The ground it covered appears on the map.")) }
            Button(file ?? t("Choose a GPX file"), systemImage: "point.topleft.down.to.point.bottomright.curvepath") { choosing = true }
        }
        .fileImporter(isPresented: $choosing, allowedContentTypes: [UTType(filenameExtension: "gpx") ?? .xml, .xml]) { r in
            guard case .success(let url) = r else { return }
            let open = url.startAccessingSecurityScopedResource()
            defer { if open { url.stopAccessingSecurityScopedResource() } }
            points = (try? Data(contentsOf: url)).map(Gpx.points) ?? []
            file = url.lastPathComponent
            if points.count < 2 { model.toast = t("There is no track with times in this file") }
        }
        .halfSheet()
    }
}

struct ModePicker: View {
    @Binding var mode: Mode
    var body: some View {
        Picker("", selection: $mode) { ForEach(Mode.allCases, id: \.self) { m in HStack { Label(t(modeNames[m]!), systemImage: modeIcons[m]!); Spacer(); Text(t("up to {n} km/h", ["n": m.limit])).font(.subheadline).foregroundStyle(.secondary) }.tag(m) } }.pickerStyle(.inline).labelsHidden()
    }
}
let modeNames: [Mode: String] = [.foot: "On foot", .dog: "With a dog", .bike: "By bike", .car: "By car"]
let modeIcons: [Mode: String] = [.foot: "figure.walk", .dog: "dog", .bike: "bicycle", .car: "car"]

struct CloseForm: View {
    @Environment(Model.self) private var model
    @Environment(\.dismiss) private var dismiss
    @State private var backup = true
    @State private var busy = false
    @State private var chosen: End?
    var body: some View {
        Page(title: t("Close the search")) {
            Form {
                Section { Text(t("GPS tracking stops for everyone, and the tracks are deleted from the live site. Only the anonymous coverage map remains.")) }
                let out = model.live?.searchers.reduce(0) { $0 + ($1.people ?? 1) } ?? 0
                if out > 0 { Section { Text(t("Still out there: {n}. Tell them first that it is over.", ["n": out])).font(.headline).foregroundStyle(.red) } }
                // Closing deletes the tracks. Only an admin may do that without a backup, and only an admin can download it.
                let admin = model.live?.role == "admin"
                Section { Toggle(t("Save everything first"), isOn: $backup).disabled(!admin) } footer: { Text(admin ? t("Reports, photos, chat, tracks and the log in one file, as evidence. You can download it in the next step.") : t("Everything is saved first. Only an admin can open the saved file or reopen the search.")) }
                Section {
                    Button(t("Found alive"), systemImage: "heart") { chosen = .alive }.tint(Color(.green))
                    Button(t("Not found alive"), systemImage: "moon") { chosen = .dead }
                    Button(t("Close without a reason"), systemImage: "xmark.circle") { chosen = .open }
                } footer: { Text(t("“Found alive” thanks everybody who helped and shows what they did together. In the other two cases everyone reads the same: the search has ended.")) }
            }.disabled(busy).overlay(alignment: .top) { Toast() }
                .alert(chosen == .dead ? t("Has the family been told in person?") : t("Close the search?"), isPresented: Binding { chosen != nil } set: { if !$0 { chosen = nil } }, presenting: chosen) { end in
                    Button(end == .dead ? t("Yes, close the search") : t("Close the search"), role: .destructive) { close(end) }
                    Button(t("Cancel"), role: .cancel) {}
                } message: { end in
                    Text(end == .dead ? t("Everyone else only learns that the search has ended. Only the team sees the reason.")
                         : t("Everyone will see: {what}", ["what": end == .alive ? t("Found") : t("Closed")]) + ". " + t("It ends for everyone at once, and everybody who helped is told."))
                }
        }
    }
    private enum End { case alive, dead, open }
    private func close(_ end: End) {
        busy = true
        var body: [String: any Sendable] = ["status": end == .alive ? "found" : "closed", "backup": backup]
        if end != .open { body["outcome"] = end == .alive ? "alive" : "dead" }
        Task { if await model.act("POST", "status", body) { dismiss() }; busy = false }
    }
}

/// After somebody was found alive: a thank-you with what everybody did.
struct Together: View {
    @Environment(Model.self) private var model
    @State private var all: Thanks?
    @State private var failed = false
    var body: some View {
        Page(title: t("Thank you!")) {
            List {
                if let all {
                    Section {
                        VStack(spacing: 10) {
                            Image(systemName: "heart.fill").font(.system(size: 44)).foregroundStyle(Color(.green)).accessibilityHidden(true)
                            Text(t("{name} has been found alive.", ["name": model.live?.info.name ?? ""])).font(.title2.bold())
                            if all.mine.meters > 0 { Text(t("You walked {distance} for this.", ["distance": km(all.mine.meters)])).font(.headline) }
                        }.multilineTextAlignment(.center).frame(maxWidth: .infinity).padding(.vertical, 8)
                    }
                    Section(t("What we did together")) {
                        row("figure.walk", t("Distance"), km(all.total.meters))
                        row("clock", t("Time spent searching"), t("{n} hours", ["n": number(all.total.ms / 3_600_000)]))
                        row("map", t("Searched ground"), "\(number(all.total.km2)) km²")
                        row("person.2", t("Helpers"), "\(all.total.helpers)")
                        row("mappin.and.ellipse", t("Reports"), "\(all.total.reports)")
                    }
                    if !all.people.isEmpty {
                        Section {
                            ForEach(Array(all.people.enumerated()), id: \.offset) { _, p in
                                HStack(spacing: 12) { Face(photo: p.avatar, size: 36); Text(p.name).fontWeight(p.mine == true ? .bold : .regular); Spacer(); Text(km(p.meters)).monospacedDigit().foregroundStyle(.secondary) }.accessibilityElement(children: .combine)
                            }
                        } header: { Text(t("Who walked how much")) } footer: { Text(t("Anonymous helpers are only in the total.")) }
                    }
                } else if failed { Text(t("Can’t reach the server")).foregroundStyle(.secondary) } else { ProgressView().frame(maxWidth: .infinity).listRowBackground(Color.clear) }
            }
        }.task(id: model.online) {
            guard let id = model.caseId else { return }
            do { all = try await model.read("/api/cases/\(id)/thanks") } catch { failed = true }
        }
    }
    private func number(_ x: Double) -> String { x.formatted(.number.precision(.fractionLength(0...(x < 10 ? 1 : 0))).locale(Texts.locale)) }
    private func row(_ icon: String, _ what: String, _ much: String) -> some View { LabeledContent { Text(much).font(.headline).foregroundStyle(.primary) } label: { Label(what, systemImage: icon) } }
}

/// Backups of a closed search. Deleting is only offered once the saved file has been checked.
struct Backups: View {
    @Environment(Model.self) private var model
    @Environment(\.dismiss) private var dismiss
    private struct Archive: Decodable, Identifiable { let id, sha256: String; let t: Double, size: Int, checked, current: Bool }
    @State private var list: [Archive] = []
    @State private var loaded = false
    @State private var busy = false
    @State private var saving: Zip?
    @State private var choosing = false
    @State private var deleting = false
    var body: some View {
        Page(title: t("Backup and deletion")) {
            List {
                if loaded, list.isEmpty { Text(t("There is no backup of this search yet.")) }
                ForEach(list) { a in
                    Section {
                        Button { Task { await download(a) } } label: {
                            Label { VStack(alignment: .leading) { Text(when(a.t)); Text("\(ByteCountFormatter.string(fromByteCount: Int64(a.size), countStyle: .file))\(a.checked ? " · \(t("saved copy checked"))" : "")").font(.footnote).foregroundStyle(.secondary) } } icon: { Image(systemName: "square.and.arrow.down") }
                        }
                        VStack(alignment: .leading) { Text(t("Fingerprint (SHA-256)")).font(.footnote).foregroundStyle(.secondary); Text(a.sha256).font(.caption.monospaced()).textSelection(.enabled) }
                    }
                }
                Section {
                    if let last = list.first, !last.current { Text(t("Something changed since the last backup.")).foregroundStyle(.orange) }
                    if loaded, list.first?.current != true { Button(t("Make a backup"), systemImage: "archivebox") { run { list = try model.server.decode(await model.server.post("\(url)/archives")) } } }
                    if !list.isEmpty, !ready { Button(t("Check the saved file"), systemImage: "checkmark.shield") { choosing = true } }
                    if ready { Button(t("Delete from the server"), systemImage: "trash", role: .destructive) { deleting = true } }
                } footer: { Text(ready ? t("The file contains personal data. Keep it safe, and only give it to the authorities.") : list.isEmpty ? "" : t("Download the backup and pick the saved file here. Once it is complete, the search can be deleted from the server.")) }
            }
            .disabled(busy).overlay { if busy { ProgressView() } }.overlay(alignment: .top) { Toast() }
            .task { run { list = try await model.server.get("\(url)/archives"); loaded = true } }
            .fileExporter(isPresented: Binding { saving != nil } set: { if !$0 { saving = nil } }, document: saving, contentType: .zip, defaultFilename: "search-together") { _ in }
            .fileImporter(isPresented: $choosing, allowedContentTypes: [.zip]) { r in if case .success(let u) = r { check(u) } }
            .confirmationDialog(t("Delete from the server"), isPresented: $deleting, titleVisibility: .visible) {
                Button(t("Delete for good"), role: .destructive) { run { try await model.server.post(url, method: "DELETE"); dismiss(); model.leave() } }
            } message: { Text(t("Everything about this search disappears for everyone. For 30 days the site operator can still restore it, then only your saved file remains.")) }
        }
    }
    private var url: String { "/api/cases/\(model.caseId ?? "")" }
    private var ready: Bool { list.first?.current == true && list.allSatisfy(\.checked) }
    private func run(_ work: @escaping () async throws -> Void) { busy = true; Task { await model.attempt(work); busy = false } }
    private func download(_ a: Archive) async { busy = true; await model.attempt { saving = Zip(data: try await model.server.send("GET", "\(url)/archives/\(a.id)", nil)) }; busy = false }
    private func check(_ file: URL) {
        let open = file.startAccessingSecurityScopedResource()
        defer { if open { file.stopAccessingSecurityScopedResource() } }
        guard let d = try? Data(contentsOf: file, options: .mappedIfSafe), let id = receipt(of: d), list.contains(where: { $0.id == id }) else { model.toast = t("This is not the complete backup. Download it again."); return }
        let size = d.count
        run { list = try model.server.decode(await model.server.post("\(url)/archives/\(id)/check", ["receipt": id, "size": size])) }
    }
    struct Zip: FileDocument {
        static let readableContentTypes = [UTType.zip]
        let data: Data
        init(data: Data) { self.data = data }
        init(configuration: ReadConfiguration) throws { data = configuration.file.regularFileContents ?? Data() }
        func fileWrapper(configuration: WriteConfiguration) throws -> FileWrapper { FileWrapper(regularFileWithContents: data) }
    }
}

struct Layers: Codable, Equatable {
    var heat = true, recent = false, people = true, pins = true, jobs = true, rings = false, offers = true, needs = true
    init() {}
    /// What was saved before a layer existed must stay readable.
    init(from decoder: any Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        func get(_ k: CodingKeys, _ usual: Bool) throws -> Bool { try c.decodeIfPresent(Bool.self, forKey: k) ?? usual }
        (heat, recent, people, pins) = (try get(.heat, true), try get(.recent, false), try get(.people, true), try get(.pins, true))
        (jobs, rings, offers, needs) = (try get(.jobs, true), try get(.rings, false), try get(.offers, true), try get(.needs, true))
    }
}

struct LayerForm: View {
    @Environment(Model.self) private var model
    var body: some View {
        @Bindable var model = model
        Page(title: t("Map layers")) {
            Form {
                Section {
                    Toggle(t("Searched ground"), isOn: $model.layers.heat)
                    Toggle(t("Only the last 24 hours"), isOn: $model.layers.recent)
                } footer: { Text(t("Searched only means that somebody walked there. The missing person can still be there.")) }
                Toggle(t("Searchers"), isOn: $model.layers.people)
                Toggle(t("Reports"), isOn: $model.layers.pins)
                Toggle(t("Areas"), isOn: $model.layers.jobs)
                Toggle(t("Distance circles"), isOn: $model.layers.rings)
                if model.live?.staff == true { Toggle(t("Offers of help"), isOn: $model.layers.offers) }
                Section { Toggle(t("Requests and who goes where"), isOn: $model.layers.needs) } footer: { if model.live?.staff == true { Text(t("The places where help is needed, and the lines to those who were asked or are on the way.")) } }
            }
        }.halfSheet()
    }
}

struct Devices: View {
    @Environment(Model.self) private var model
    private struct Device: Decodable, Identifiable { let id: Int, device: String?, last_t: Double?, current: Bool }
    @State private var list: [Device] = []
    var body: some View {
        List(list) { d in
            HStack {
                VStack(alignment: .leading) {
                    Text(d.device.flatMap { $0.isEmpty ? nil : $0 } ?? t("Unknown device"))
                    Text(d.current ? t("this device") : t("last used {when}", ["when": when(d.last_t ?? 0)])).font(.footnote).foregroundStyle(.secondary)
                }
                Spacer()
                if !d.current { Button(t("Sign out")) { Task { await model.attempt { try await model.server.post("/api/me/devices/\(d.id)", method: "DELETE") }; await load() } }.buttonStyle(.bordered) }
            }
        }.navigationTitle(t("Signed-in devices")).task { await load() }
    }
    private func load() async { await model.attempt { list = try await model.server.get("/api/me/devices") } }
}

struct DeviceLink: View {
    @Environment(Model.self) private var model
    @State private var url: URL?
    private struct Made: Decodable { let code: String }
    var body: some View {
        Form {
            Text(t("Scan it with the other phone, or open the link there. Works once, for 15 minutes. Don’t give it to anyone: they could act in your name."))
            if let url { QR(text: url.absoluteString); Button(t("Copy link"), systemImage: "doc.on.doc") { UIPasteboard.general.url = url; model.toast = t("Link copied") } }
        }.navigationTitle(t("Use on another device"))
            .task { if url == nil { await model.attempt { let m: Made = try model.server.decode(await model.server.post("/api/me/link")); url = model.server.url("/join/\(m.code)") } } }
    }
}

/// Who runs the whole site.
struct Operators: View {
    @Environment(Model.self) private var model
    private struct Operator: Decodable, Identifiable { let id, name: String, avatar: String?, mine: Bool }
    private struct Made: Decodable { let code: String }
    @State private var list: [Operator] = []
    @State private var url: URL?
    @State private var removing: Operator?
    var body: some View {
        Form {
            Section {
                ForEach(list) { o in
                    HStack(spacing: 12) { Face(photo: o.avatar, size: 36); Text(who(o.name)); Spacer(); if !o.mine { Button(t("Remove")) { removing = o }.buttonStyle(.bordered) } }
                }
            } footer: { Text(t("They can see and change every search, including phone numbers. Only invite people you trust completely.")) }
            Section {
                if let url { QR(text: url.absoluteString); ShareLink(item: url) { Label(t("Share"), systemImage: "square.and.arrow.up") }; Button(t("Copy link"), systemImage: "doc.on.doc") { UIPasteboard.general.url = url; model.toast = t("Link copied") } }
                else { Button(t("Invite an operator"), systemImage: "person.badge.plus") { Task { await model.attempt { let m: Made = try model.server.decode(await model.server.post("/api/operators")); url = model.server.url("/join/\(m.code)") } } } }
            } footer: { Text(t("Send it only to the person you mean. Works once, for 24 hours. They will need an account.")) }
        }
        .navigationTitle(t("Operators")).task { await load() }
        .confirmationDialog(t("Remove this operator?"), isPresented: Binding { removing != nil } set: { if !$0 { removing = nil } }, titleVisibility: .visible, presenting: removing) { o in
            Button(t("Remove"), role: .destructive) { Task { await model.attempt { try await model.server.post("/api/operators/\(o.id)", method: "DELETE") }; await load() } }
        } message: { _ in Text(t("They keep their account and their role in single searches.")) }
    }
    private func load() async { await model.attempt { list = try await model.server.get("/api/operators") } }
}

/// Changing the password, the e-mail address, or choosing a new password from a link.
struct Secret: View {
    enum Kind { case password, email, reset(String), key }
    @Environment(Model.self) private var model
    @Environment(\.dismiss) private var dismiss
    let kind: Kind
    var done: () -> Void = {}
    @State private var email = ""
    @State private var old = ""
    @State private var new = ""
    var body: some View {
        Form {
            Section { Hero(icon: icon, title: title, text: hint) }
            switch kind {
            case .password: Section { Password(label: t("Current password"), text: $old) }; fresh
            case .reset: fresh
            case .email:
                Section {
                    Row(icon: "envelope") { TextField(t("New e-mail address"), text: $email).textContentType(.emailAddress).keyboardType(.emailAddress).textInputAutocapitalization(.never).autocorrectionDisabled() }
                    Password(label: t("Password"), text: $old)
                }
            case .key: Section { Row(icon: "key") { SecureField(t("Key"), text: $old) } }
            }
            Section { Big(label: t("Save")) { if await save() { dismiss(); done() } } }
        }.scrollDismissesKeyboard(.interactively).navigationBarTitleDisplayMode(.inline)
    }
    private var fresh: some View { Section { Password(label: t("New password"), text: $new, new: true) } footer: { Text(t("At least 10 characters. A few random words are easy to remember.")) } }
    private var icon: String { switch kind { case .password, .reset: "lock.rotation"; case .email: "envelope"; case .key: "key" } }
    private var hint: String { switch kind { case .password, .reset: t("All your other devices will be signed out."); case .email: t("You will sign in with the new address."); case .key: t("The site operator can edit every search and approves new ones.") } }
    private var title: String { switch kind { case .password: t("Change password"); case .reset: t("New password"); case .email: t("Change e-mail address"); case .key: t("Operator key") } }
    private func save() async -> Bool {
        await model.attempt {
            switch kind {
            case .password: try await model.server.post("/api/me/password", ["old": old, "password": new])
            case .reset(let code): try await model.server.post("/api/links/\(code)", ["password": new]); await model.refresh()
            case .email: model.me = try model.server.decode(await model.server.post("/api/me/email", ["email": email, "password": old]))
            case .key: model.me = try model.server.decode(await model.server.post("/api/admin", ["key": old.trimmingCharacters(in: .whitespaces)])); await model.refresh()
            }
        }
    }
}

struct EditMe: View {
    @Environment(Model.self) private var model
    @Environment(\.dismiss) private var dismiss
    @State private var name = ""
    @State private var phone = ""
    @State private var anon = false
    @State private var photo: Data?
    var body: some View {
        Form {
            Section {
                Toggle(t("Anonymously"), isOn: $anon.animation())
                if !anon { PhotoField(label: model.me?.avatar == nil ? t("Profile picture") : t("Change picture"), old: model.me?.avatar, photo: $photo); TextField(t("Your name"), text: $name).textContentType(.name) }
            } footer: { Text(t("Nobody can see your name, not even the team. Your location is still on the map while you search. You can switch any time, and it applies to your earlier posts too.")) }
            Section { TextField(t("Phone number"), text: $phone).textContentType(.telephoneNumber).keyboardType(.phonePad) } footer: { Text(t("Only the team of this search can see it, to reach you in an emergency.")) }
            Button(t("Save")) {
                Task {
                    if await model.attempt({
                        let avatar: any Sendable = if let photo, !anon { try await model.upload(photo) } else { model.me?.avatar.map { $0 as any Sendable } ?? NSNull() }
                        model.me = try model.server.decode(await model.server.post("/api/me", ["name": name, "anon": anon, "phone": phone, "avatar": avatar]))
                    }) { dismiss() }
                }
            }.disabled(!anon && name.trimmingCharacters(in: .whitespaces).isEmpty)
        }.navigationTitle(t("Profile")).onAppear { (name, phone, anon) = (model.me?.name ?? "", model.me?.phone ?? "", model.me?.anon == true) }
    }
}

/// A file from the server, handed to the share sheet.
struct FileButton: View {
    @Environment(Model.self) private var model
    let title: String, icon: String, path: String, name: String
    @State private var file: URL?
    var body: some View {
        if let file { ShareLink(item: file) { Label(t("Share"), systemImage: "square.and.arrow.up") } }
        else {
            Button(title, systemImage: icon) {
                Task {
                    await model.attempt {
                        let u = URL.temporaryDirectory.appending(path: name)
                        try await model.server.send("GET", path, nil).write(to: u, options: .completeFileProtection)
                        file = u
                    }
                }
            }
        }
    }
}
