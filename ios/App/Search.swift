import CoreLocation
import PhotosUI
import SearchCore
import SwiftUI
import UniformTypeIdentifiers

struct Search: View {
    @Environment(Model.self) private var model
    @State private var satellite = false
    @State private var follow = 0
    @State private var shown: String? // the walk that the map has moved to
    @State private var photo: UIImage?
    /// What lies over the map. There is only one place for it, so that two sheets can never open at once, which crashes UIKit.
    private enum Over: Identifiable {
        case sheet(Sheet), pin(Pin), help(Help), need(String), area(String), zone(String), talk(String), order(Sending), here(Place)
        var id: String {
            switch self {
            case .sheet(let x): "sheet \(x.rawValue)"
            case .pin(let x): "pin \(x.id)"
            case .help(let x): "help \(x.id)"
            case .need(let x): "need \(x)"
            case .area(let x): "area \(x)"
            case .zone(let x): "zone \(x)"
            case .talk(let x): "talk \(x)"
            case .order(let x): "order \(x.id)"
            case .here(let x): "here \(x.id)"
            }
        }
    }
    @State private var lying: Over?
    /// Beside the map a report is part of the panel, otherwise it lies over the map like the rest.
    private var top: Over? {
        get { lying ?? (wide ? nil : pin.map(Over.pin)) }
        nonmutating set { lying = newValue; if newValue == nil, !wide { pin = nil } }
    }
    /// Nothing is opening, closing or changing its place. Whatever comes by itself waits for that.
    @State private var calm = false
    /// The panel has come or gone, and this is how it is now. Until then nothing may be opened from either place.
    @State private var settled: Bool?
    private var sheet: Sheet? { get { if case .sheet(let x) = lying { x } else { nil } } nonmutating set { if let newValue { lying = .sheet(newValue) } else if sheet != nil { top = nil } } }
    private var card: Bool {
        switch top {
        case .pin, .help, .need, .area, .zone, .here, .sheet(.chat), .sheet(.center), .sheet(.start), .sheet(.guide): true
        default: false
        }
    }
    /// The spot under the menu of a long press.
    private var held: CLLocationCoordinate2D? { if case .here(let p) = lying { p.at } else { nil } }
    /// The sign on the map that what is open belongs to.
    private var marked: String? {
        if let pin { return "pins \(pin.id)" }
        return switch lying {
        case .need(let id): "needs \(id)"
        case .help(let o): "offers \(o.id)"
        case .area(let id): "jobs \(id)"
        case .zone(let id): "zones \(id)"
        default: nil
        }
    }
    private func open(_ x: Over) { lying = x }
    /// The page that is on the screen. It follows `top`, but one page is always gone before the next one comes:
    /// UIKit crashes when a sheet opens while another one, with its keyboard, is still closing.
    @State private var out: Over?
    @State private var leaving = false
    private func shown(_ now: Over?) -> Over? { now?.id == out?.id ? now : out } // the same page with news in it
    private func turn() {
        if let out {
            guard out.id != top?.id else { return }
            UIApplication.shared.sendAction(#selector(UIResponder.resignFirstResponder), to: nil, from: nil, for: nil)
            (leaving, self.out) = (true, nil)
            Task { try? await Task.sleep(for: .seconds(1.5)); if leaving, self.out == nil { leaving = false; turn() } } // the window changed meanwhile, and nobody said that it was gone
        } else if !leaving { out = top }
    }
    /// What somebody wanted before the app asked who they are. It opens by itself once they have joined.
    @State private var later: Sheet?
    private func joined(_ x: Sheet) { if model.joined { sheet = x } else { later = x; model.asking = .join } }
    @State private var finishing = false
    @State private var size = CGSize.zero
    /// The panel of a narrow window is a sheet that stays: only the name, low over the map, half way, or the whole page.
    private enum Stop { case small, low, middle, full }
    @State private var stop = Stop.low
    @State private var low = 200.0 // height of what one can do now
    @State private var head = 52.0 // height of the name
    @State private var slim = false
    @State private var raised = false

    /// Enough room for the panel beside the map: iPad, Mac, an unfolded Duo, a phone on its side. Decided by the window, not the device.
    private var wide: Bool { size.width >= 600 }
    /// A half-open Duo stands like a book: the panel ends at the fold.
    /// Beside the map, for as long as the person wants it there. Whatever needs an answer brings it back.
    @AppStorage("panel") private var paneled = true
    private var side: Double { !paneled ? 0 : halfOpen && size.width > size.height ? size.width / 2 - 20 : min(400, max(340, size.width * 0.32)) }

    @State private var section = Section_.details
    @State private var chat = false
    @State private var focus: MapView.Focus?
    @State private var pin: Pin?
    @State private var sketch = Sketch()
    private var draft: Outline? { get { sketch.outline } nonmutating set { sketch.outline = newValue } }
    @State private var sight = MapView.Aim()
    @State private var aiming: Aiming? // the crosshair is on the map, to show where this person should go, or without one where help is needed
    private struct Aiming { let who: Help? }
    @State private var aim = MapView.Aim()
    private struct Place: Identifiable { let id = UUID(), at: CLLocationCoordinate2D }
    /// Where the report that is open belongs, if a place was chosen first.
    @State private var place: CLLocationCoordinate2D?
    /// The outline is where something is needed, and this is who is asked first.
    @State private var needing: Sending?
    @State private var filtering = false // the outline is what the map and the lists are narrowed to
    @State private var clearing = false // the outline is ground that wrongly counts as searched
    @State private var sure = false
    @State private var walkedBefore = false // the outline is ground searched without the app, not a new task
    @State private var noticing = false
    @State private var text = ""
    @State private var halfOpen = false

    enum Sheet: String, Identifiable { case start, report, sos, found, chat, offer, invite, manage, what, edit, privacy, contact, close, layers, ground, center, guide, thanks, find, rules; var id: Self { self } }

    var body: some View {
        pages(page, settled == false && !narrow)
            .sheet(isPresented: Binding { narrow } set: { _ in }) { if let live = model.live { bottom(live).environment(model) } }
            .onChange(of: narrow, initial: true) { model.panel = narrow }
            .task(id: model.live == nil || model.asking != nil ? nil : model.wish) { await grant() }
            // Whoever sets off sees where they are, wherever that is. After that the map is theirs.
            .onChange(of: model.live != nil && model.position != nil && model.walk?.caseId == model.caseId ? model.walk?.once : nil, initial: true) { _, off in if let off, off != shown { shown = off; follow += 1 } }
            .task(id: model.live?.info.thanks == true ? model.caseId : nil) { // once by itself, later from the panel
                guard let id = model.caseId, model.live?.info.thanks == true, !UserDefaults.standard.bool(forKey: "thanks \(id)") else { return }
                try? await Task.sleep(for: .seconds(1))
                guard !Task.isCancelled, sheet == nil, model.wish == nil else { return }
                UserDefaults.standard.set(true, forKey: "thanks \(id)")
                sheet = .thanks
            }
            .task(id: "\(model.live?.role ?? "") \(quiet)") { await welcome() }
            .task(id: model.asking?.id) {
                guard model.asking == nil, let next = later else { return }
                later = nil
                try? await Task.sleep(for: .seconds(0.7)) // the question has to be off the screen first
                if !Task.isCancelled, model.joined, top == nil { sheet = next }
            }
            .onDisappear { (model.panel, model.covered) = (false, false) }
            .onChange(of: sheet) { _, now in if now == nil { (early, place) = (false, nil) } }
            .task(id: "\(narrow) \(top?.id ?? "")") {
                calm = false
                try? await Task.sleep(for: .seconds(0.7))
                if !Task.isCancelled { (settled, calm) = (narrow, true) }
            }
            .onChange(of: top?.id) { turn() }
            // Taken on: the panel shows the task, and the map the way from here to there.
            .onChange(of: model.live?.taken) { _, now in
                guard now != nil, model.focus != nil, let live = model.live else { return }
                pin = nil; stop = .low
                let me = model.position.map { [CLLocationCoordinate2D(latitude: $0.lat, longitude: $0.lng)] } ?? []
                Task { try? await Task.sleep(for: .seconds(0.7)); focus = .init(at: me + (live.job.map { [.init(latitude: $0.lat, longitude: $0.lng)] } ?? live.own?.job.polygon?.filter { $0.count == 2 }.map { .init(latitude: $0[0], longitude: $0[1]) } ?? [])) } // the panel has its new height by then
            }
            .onChange(of: !calm || top != nil, initial: true) { _, now in model.covered = now }
            // A question can't open while something else lies over the map. A card makes room for it, a form with something typed in stays.
            .onChange(of: model.asking?.id) { _, now in if now != nil, card { top = nil } }
    }
    /// Opens what a notification or the centre was about, once nothing else is in the way.
    private func grant() async {
        guard let wish = model.wish, let live = model.live, model.asking == nil else { return }
        top = nil
        try? await Task.sleep(for: .seconds(0.6)) // the panel, or what was open, is still moving
        guard !Task.isCancelled else { return }
        model.wish = nil
        switch wish {
        case .talk(let with): open(.talk(with))
        case .about(let x): point(x, live)
        }
    }
    /// Shows it on the map and opens it. What is gone, or has no place, leads to the list it belongs to.
    private func point(_ x: About, _ live: Live) {
        func at(_ lat: Double, _ lng: Double) { show([.init(latitude: lat, longitude: lng)]) }
        func list(_ s: Section_) { pin = nil; section = s; paneled = true; if !wide { stop = .full } }
        switch x.kind {
        case "pin":
            guard let p = live.report(x.id) else { return list(.reports) }
            if let lat = p.lat, let lng = p.lng { at(lat, lng) }
            pin = p
        case "need", "order":
            guard let n = live.needs.first(where: { $0.id == x.id || x.id != nil && $0.mine?.id == x.id }) else { return list(live.staff ? .people : .details) }
            if let p = n.polygon, p.count > 2 { show(p.filter { $0.count == 2 }.map { .init(latitude: $0[0], longitude: $0[1]) }) } else { at(n.lat, n.lng) }
            if live.staff { open(.need(n.id)) }
            else if n.mine == nil { list(.jobs) } // not asked in person, but there they may say that they go
            else { stop = .low } // the panel asks, or tells the way
        case "offer":
            guard let o = live.offers.first(where: { $0.id == x.id }) else { return list(.people) }
            at(o.lat, o.lng); open(.help(o))
        case "area":
            guard let a = live.areas.first(where: { $0.id == x.id }) else { return list(.jobs) }
            if let p = a.polygon, p.count > 2 { show(p.filter { $0.count == 2 }.map { .init(latitude: $0[0], longitude: $0[1]) }) }
            open(.area(a.id))
        case "zone":
            guard let z = live.zones.first(where: { $0.id == x.id }) else { return list(.jobs) }
            show(z.polygon.filter { $0.count == 2 }.map { .init(latitude: $0[0], longitude: $0[1]) }); open(.zone(z.id))
        case "walk":
            guard let s = live.searchers.first(where: { $0.id == x.id }) else { return list(.people) }
            at(s.lat, s.lng)
        case "team_chat": sheet = .center
        case "chat": sheet = live.chats ? .chat : .center
        case "task", "ground": list(.jobs)
        case "join": list(.people)
        default: list(.details)
        }
    }
    private var staff: Bool { model.live?.staff == true }
    /// Nothing is open or being asked.
    private var quiet: Bool { model.live?.info.status == "active" && model.walk == nil && model.wish == nil && model.asking == nil && model.offer == nil && lying == nil && pin == nil }
    /// The guide opens by itself once, and once more for who becomes part of the team.
    private func welcome() async {
        let key = staff ? "guideTeam" : "guide"
        guard quiet, !UserDefaults.standard.bool(forKey: key) else { return }
        try? await Task.sleep(for: .seconds(1))
        guard !Task.isCancelled, quiet else { return }
        UserDefaults.standard.set(true, forKey: key)
        sheet = .guide
    }
    /// Opens what a line of the guide is about.
    private func lead(_ what: Guide.Try) {
        sheet = nil
        Task {
            try? await Task.sleep(for: .seconds(0.6)) // the guide is still closing
            switch what {
            case .reports: section = .reports; paneled = true; if !wide { stop = .full }
            case .people: section = .people; paneled = true; if !wide { stop = .full }
            case .area: mark(false)
            case .call: aiming = Aiming(who: nil)
            case .notice: text = model.live?.info.notice ?? ""; noticing = true
            case .messages: sheet = .center
            case .layers: sheet = .layers
            case .privacy: sheet = .privacy
            }
        }
    }
    private var narrow: Bool { size != .zero && !wide && model.live != nil && !early }
    /// A call for help that was opened before the search had loaded. It must not close with what was typed when the panel comes.
    @State private var early = false

    private var calls: some View {
        HStack(alignment: .top) { action("heart", t("I found them"), .green, .found); action("light.beacon.max", t("SOS"), .red, .sos) }
    }
    private var page: some View {
        NavigationStack {
            Group {
                if let live = model.live { map(live) }
                else if let walk = model.walk { // restarted without signal: the walk goes on and can be finished
                    ScrollView {
                        VStack(alignment: .leading, spacing: 20) { if model.unheard { Unheard() }; gpsWarning; recording(walk); if !model.online { offline }; calls; if !model.unheard { Emergency() } }.padding(20).frame(maxWidth: 560).frame(maxWidth: .infinity)
                    }
                }
                else if model.online { ProgressView() }
                else { // somebody can be in trouble, or stand beside the missing person, even if their way isn't recorded
                    ScrollView {
                        VStack(alignment: .leading, spacing: 20) { if model.unheard { Unheard() }; offline; calls; if !model.unheard { Emergency() } }.padding(20).frame(maxWidth: 560).frame(maxWidth: .infinity)
                    }
                }
            }
            .toolbar { tools }
            .toolbarBackground(.hidden, for: .navigationBar)
        }
        .inspector(isPresented: Binding { chat && roomy && model.live?.chats == true } set: { chat = $0 }) { ChatView(goTo: { focus = .init(at: [$0]) }).inspectorColumnWidth(min: 280, ideal: 340, max: 420) }
        .onGeometryChange(for: CGSize.self) { $0.size } action: { size = $0 }
        .modifier(Hinge(halfOpen: $halfOpen))
    }

    /// The other pages and questions. They have to come from the topmost view, which is the panel's sheet in a narrow window.
    private func pages(_ view: some View, _ on: Bool) -> some View {
        view.sheet(item: Binding { on ? shown(top) : nil } set: { if $0 == nil, let old = out { if top?.id == old.id { top = nil }; turn() } }, onDismiss: { leaving = false; turn() }) { x in
            switch x {
            case .sheet(let s): form(s).environment(model).above { if s != .sos, s != .found { over { sheet = nil } } }
            case .pin(let p): ReportCard(id: p.id, goTo: { show([$0]) }, send: { if let live = model.live { send(nil, $0, live) } }).environment(model).halfSheet()
            case .help(let o): HelpCard(id: o.id, goTo: { show([$0]) }, send: { o in show([.init(latitude: o.lat, longitude: o.lng)]); aiming = Aiming(who: o) }, show: { open(.need($0)) }).environment(model).halfSheet()
            case .area(let id): AreaCard(id: id, goTo: { p in show(p.filter { $0.count == 2 }.map { .init(latitude: $0[0], longitude: $0[1]) }) }, start: { sheet = .start }).environment(model).halfSheet()
            case .zone(let id): ZoneCard(id: id).environment(model).halfSheet()
            case .need(let id): NeedCard(id: id) { show([$0]) }.environment(model).halfSheet()
            case .talk(let with): TalkPage(with: with, name: "").environment(model).above { over { top = nil } }
            case .order(let o): NeedForm(to: o) { mark(false, at: $0.at, need: $0) }.environment(model).above { over { top = nil } }.presentationDetents([.medium, .large])
            case .here(let p): HereMenu(at: p.at, send: { o in if let live = model.live { send(o, p.at, live) } }, mark: { mark($0, at: p.at) }, report: { place = p.at; sheet = .report }).environment(model).halfSheet()
            }
        }
        .alert(t("Do you offer other help too?"), isPresented: Binding { on && calm && model.volunteer && top == nil } set: { if !$0 { model.volunteer = false } }) {
            Button(t("Yes, I offer help")) { sheet = .offer }
            Button(t("Now I only search"), role: .cancel) {}
        } message: { Text(t("Your search is being recorded already. If you have a dog, a drone or a car, or would go where you are needed, tell the team.")) }
        .alert(t("Announcement"), isPresented: Binding { on && calm && top == nil && noticing } set: { noticing = $0 }) {
            TextField(t("Announcement"), text: $text, axis: .vertical)
            Button(t("Save")) { let x = text; Task { await model.act("PATCH", "", ["notice": x]) } }
            Button(t("Cancel"), role: .cancel) {}
        } message: { Text((model.live?.settings?.place ?? 0) > 0 ? t("Only those who may see the exact place see it, and get it as a notification too.") : t("Everyone sees it highlighted at the top of the details.")) }
    }

    @ViewBuilder private func form(_ s: Sheet) -> some View {
        switch s {
        case .start: Start().halfSheet()
        case .report: Report(type: nil, place: place)
        case .sos: Report(type: "sos")
        case .found: Report(type: "found")
        case .chat: Page(title: t("Chat")) { ChatView(goTo: { sheet = nil; show([$0]) }) }.halfSheet()
        case .offer: Offer()
        case .invite: Invite().halfSheet()
        case .what: if let draft { What(o: draft, task: { search in
            let p = draft.polygon, k = Double(p.count)
            sheet = nil; self.draft = nil
            let next = Sending(who: nil, at: .init(latitude: p.map { $0[0] }.reduce(0, +) / k, longitude: p.map { $0[1] }.reduce(0, +) / k), area: nil, polygon: p, km2: draft.km2, search: search)
            Task { try? await Task.sleep(for: .seconds(0.6)); open(.order(next)) } // one sheet has to close before the next opens
        }, done: { sheet = nil; self.draft = nil }) }
        case .manage: Manage(open: { sheet = $0 })
        case .edit: CaseForm(old: model.live?.info)
        case .center: Center()
        case .thanks: Together()
        case .guide: Guide(team: staff, both: staff, start: staff ? { lead($0) } : nil, admin: model.live?.role == "admin")
        case .privacy: Privacy()
        case .rules: RulesForm()
        case .contact: ContactForm()
        case .close: CloseForm()
        case .layers: LayerForm { sheet = nil; mark(false, filter: true) }
        case .find: Find { x in
            (model.quick, model.only) = (nil, Set(x.map(\.key))); pin = nil
            show(x.compactMap { p in p.lat.flatMap { lat in p.lng.map { .init(latitude: lat, longitude: $0) } } })
        }
        case .ground: GroundForm(polygon: outline) { draft = nil }
        }
    }

    private func bottom(_ live: Live) -> some View {
        pages(stack(live), settled == true && narrow)
            .modifier(Asks(on: settled == true && narrow && calm && top == nil))
            .overlay(alignment: .top) { if stop == .full { Toast() } }
            .presentationDetents(detents, selection: detent)
            .onChange(of: [live.job?.mine?.status, model.gpsProblem]) { if stop == .small { stop = .low } } // somebody needs an answer, or something is wrong
            .presentationBackgroundInteraction(busy ? .enabled : .enabled(upThrough: half ? .medium : .height(low)))
            .presentationDragIndicator(.visible)
            .interactiveDismissDisabled()
            .sheetGlass()
    }
    private var detents: Set<PresentationDetent> { busy ? [.height(low)] : half ? [.height(small), .height(low), .medium, .large] : [.height(small), .height(low), .large] }
    /// With something to do the panel takes most of the screen, so it can be pushed down until only the name is left.
    private var small: Double { head + 44 }
    /// Only useful if it shows more than what always shows.
    private var half: Bool { low < size.height * 0.45 }
    /// Pulled all the way up, the lists get the room, and only the name stays over them.
    private var short: Bool { !wide && !busy && stop == .full }
    /// Pushed down, only the name and the main buttons are left under the map.
    private var tiny: Bool { !wide && !busy && stop == .small }
    private func round(_ name: String, _ icon: String, _ color: Color, _ ink: Color = .white, _ tap: @escaping () -> Void) -> some View {
        Button(action: tap) { Image(systemName: icon).font(.title3.weight(.semibold)).foregroundStyle(ink).frame(width: 50, height: 50).background(color, in: .circle) }.buttonStyle(.plain).accessibilityLabel(t(name))
    }
    /// The map is waiting for a place, so the panel only holds the buttons for that.
    private var busy: Bool { sketch.on || aiming != nil }
    private var detent: Binding<PresentationDetent> {
        Binding {
            if !busy, stop == .small { return .height(small) }
            if busy || stop == .low || stop == .middle && !half { return .height(low) }
            return stop == .middle ? .medium : .large
        } set: { stop = $0 == .large ? .full : $0 == .medium ? .middle : !busy && $0 == .height(small) ? .small : .low }
    }
    private func stack(_ live: Live) -> some View {
        VStack(spacing: 0) {
            Group { if sketch.on { Own { if let o = sketch.outline { drawing(o) } } } else if let aiming { targeting(aiming, live) } else { panel(live) } }.padding(.horizontal, 20).padding(.top, 24).padding(.bottom, 10)
                .fixedSize(horizontal: false, vertical: true).onGeometryChange(for: Double.self) { $0.size.height } action: { if !short { low = $0 } }
            if !busy {
                VStack(spacing: 0) {
                    if model.focus == nil { picker.padding(.horizontal, 20).padding(.vertical, 8) }
                    List { rows(live) }.scrollContentBackground(.hidden)
                }.opacity(raised ? 1 : 0).animation(.easeOut(duration: 0.15), value: raised).accessibilityHidden(!raised)
            }
        }
        .frame(minWidth: 0, maxWidth: .infinity, minHeight: 0, maxHeight: .infinity, alignment: .top) // in the low position the list does not fit, and must not push the rest up
        .solid(stop == .full)
        .onGeometryChange(for: Double.self) { $0.size.height } action: { (raised, slim) = ($0 > low + 30, !busy && $0 < small + 30) }
    }
    /// Shows a place on the map, which must not be hidden by the panel.
    private func show(_ at: [CLLocationCoordinate2D]) { focus = .init(at: at); if stop == .full || stop == .low && !half { stop = half ? .middle : .small } }

    private var outline: [[Double]] { draft?.polygon ?? [] }
    /// A rectangle is there at once, in the middle of the map.
    private func mark(_ before: Bool, _ kind: Outline.Kind = .box, at: CLLocationCoordinate2D? = nil, need: Sending? = nil, clear: Bool = false, filter: Bool = false) {
        guard let c = at ?? sight.at() else { return }
        walkedBefore = before; needing = need; clearing = clear; filtering = filter; draft = Outline(kind, lat: c.latitude, lng: c.longitude, size: (sight.across() ?? 600) * 0.5)
        if at != nil { focus = .init(at: outline.map { .init(latitude: $0[0], longitude: $0[1]) }) } // marked near the edge, half of it would be out of sight
    }
    /// Room for the chat as a third column.
    private var roomy: Bool { size.width >= 1000 }
    /// Room for the filter beside the map, also with the chat open.
    private var airy: Bool { size.width >= (chat && model.live?.chats == true ? 1300 : 1000) }
    @AppStorage("filterPanel") private var filters = false
    /// The legend needs a screen that is tall too: not a phone on its side.
    private var legend: Bool { wide && size.height > 600 && !sketch.on && aiming == nil }
    /// What the filter takes from the map.
    private var beside: Double { airy && filters ? Filters.width + 10 : 0 }

    private func map(_ live: Live) -> some View {
        MapView(live: live, me: model.position, path: model.walk?.caseId == live.info.id ? model.recorder?.path ?? [] : [], photo: photo, satellite: satellite, grouped: model.grouped, follow: follow, tracks: model.walk?.caseId == live.info.id && !sketch.on && aiming == nil, showJobs: wide || (stop != .low && section == .jobs) || model.walk != nil || sketch.on || live.staff || model.only != nil || model.focus != nil, layers: model.layers,
                covered: wide ? UIEdgeInsets(top: 0, left: side + 10, bottom: legend ? 64 : 0, right: beside) : UIEdgeInsets(top: 0, left: 0, bottom: stop == .small && !busy ? small : stop == .low || busy || !half ? low : size.height / 2, right: 0),
                focus: focus, sketch: sketch, onGrab: { draft?.move($0, lat: $1.latitude, lng: $1.longitude) }, sight: sight, onTap: sketch.kind != .free ? nil : { draft?.add(lat: $0.latitude, lng: $0.longitude) }, onPin: { id in pin = live.pins.first { $0.id == id } },
                aim: aiming == nil ? nil : aim, onHelp: { id in if let o = live.offers.first(where: { $0.id == id }) { open(.help(o)) } }, onNeed: !live.staff ? nil : { open(.need($0)) }, onArea: busy ? nil : { open(.area($0)) }, onZone: busy ? nil : { open(.zone($0)) }, onHold: busy || live.info.status != "active" ? nil : { open(.here(Place(at: $0))) }, held: held, onDrop: { id, at in if let o = live.offers.first(where: { $0.id == id }) { send(o, at, live) } })
            .ignoresSafeArea()
            .ignoresSafeArea(.keyboard)
            .accessibilityLabel(t("Map"))
            .task(id: live.info.photo) { await loadPhoto(live.info.photo) }
            .overlay(alignment: .bottom) {
                if wide, sketch.on { Own { if let o = sketch.outline { drawing(o) } }.padding(18).glass(32).frame(maxWidth: 560).padding(.trailing, 10 + beside).padding(.leading, side + 20).padding(.bottom, 10) }
            }
            .overlay(alignment: .bottom) {
                if wide, let aiming { targeting(aiming, live).padding(18).glass(32).frame(maxWidth: 560).padding(.trailing, 10 + beside).padding(.leading, side + 20).padding(.bottom, 10) }
            }
            .overlay(alignment: .bottom) { if legend { Legend().padding(.trailing, 10 + beside).padding(.leading, side + 20).padding(.bottom, 10) } }
            .overlay(alignment: .leading) { if wide, paneled { sidePanel(live).transition(.move(edge: .leading).combined(with: .opacity)) } }
            .onChange(of: [marked]) { old, new in
                if let key = zip(old, new).first(where: { $1 != nil && $0 != $1 })?.1 { model.opened = key }
            }
            .onChange(of: [pin?.id, live.job?.mine?.id, model.walk.map { _ in "walk" }]) { old, new in if zip(old, new).contains(where: { $1 != nil && $0 != $1 }) { paneled = true } }
            .overlay(alignment: .topTrailing) { if beside > 0 { Filters(draw: { mark(false, filter: true) }) { withAnimation { filters = false } }.padding(.trailing, 10).padding(.vertical, 6) } }
            .overlay(alignment: .top) { VStack(spacing: 8) { alarm(live); OnlyThese() }.padding(.horizontal, 10).padding(.leading, wide ? side + 10 : 0).padding(.trailing, beside).padding(.top, 6) }
            .task(id: "\(live.info.id) \(live.info.card ?? "")") { await model.drawCard() }
    }

    @ToolbarContentBuilder private var tools: some ToolbarContent {
        if model.walk == nil {
            ToolbarItem(placement: .topBarLeading) { Button(t("Back"), systemImage: "chevron.backward") { model.leave() } }
        }
        if wide, model.live != nil {
            ToolbarItem(placement: .topBarLeading) { Button(paneled ? t("Hide") : t("Details"), systemImage: "sidebar.left") { withAnimation { paneled.toggle() } }.keyboardShortcut("s", modifiers: [.command, .control]) }
        }
        if let live = model.live, findable(live) { ToolbarItem(placement: .principal) { finder } }
        ToolbarItemGroup(placement: .topBarTrailing) {
            Menu(t("Map layers"), systemImage: model.layers.less ? "line.3.horizontal.decrease.circle.fill" : "square.3.layers.3d") {
                if let live = model.live {
                    Section(t("Show only")) { ForEach(Quick.of(staff: live.staff), id: \.self) { q in let n = model.found(q).count; if n > 0 || model.quick == q { Toggle(isOn: Binding { model.quick == q } set: { narrow($0 ? q : nil) }) { Text("\(t(q.name)) · \(n)") } } } }
                }
                Button(satellite ? t("Map") : t("Satellite"), systemImage: satellite ? "map" : "globe.europe.africa") { satellite.toggle() }.keyboardShortcut("k")
                Button(t("Map layers"), systemImage: "square.3.layers.3d") { if airy { withAnimation { filters.toggle() } } else { sheet = .layers } }
            }
            Bell { sheet = .center }
            if model.position != nil { Button(t("On map"), systemImage: "location") { follow += 1 }.keyboardShortcut("l") }
            if roomy, model.live?.chats == true { Button(t("Chat"), systemImage: chat ? "bubble.right.fill" : "bubble.right") { chat.toggle() }.keyboardShortcut("j") }
            if let live = model.live, live.staff {
                Menu(t("Coordination"), systemImage: "person.2.badge.gearshape") {
                    Button(t("Announcement"), systemImage: "megaphone") { text = live.info.notice ?? ""; noticing = true }
                    Button(t("Invite"), systemImage: "person.badge.plus") { sheet = .invite }.keyboardShortcut("i")
                    Button(t("Settings"), systemImage: "gearshape") { sheet = .manage }.keyboardShortcut("e")
                    Section {
                        if live.info.status == "active" { Button(t("Close the search"), systemImage: "checkmark.circle") { sheet = .close } }
                        else if live.role == "admin" { Button(t("Reopen"), systemImage: "arrow.counterclockwise") { Task { await model.act("POST", "status", ["status": "active"]) } } }
                    }
                }
            }
        }
    }

    /// One of the ready-made filters: only that is on the map, and all of it is in sight.
    private func narrow(_ q: Quick?) {
        guard let q else { model.only = nil; return }
        let x = model.found(q)
        (model.quick, model.only) = (q, Set(x.map(\.key))); pin = nil
        show(x.flatMap(\.at).map { .init(latitude: $0[0], longitude: $0[1]) })
    }
    /// The alarm on a page that covers the map. `close`: the page has to go before the report can come.
    @ViewBuilder private func over(_ close: @escaping () -> Void) -> some View { if let live = model.live { alarm(live, close).padding(.horizontal, 12).padding(.bottom, 8) } }
    /// Somebody needs help, or somebody was found: nobody may miss it, whatever else is open.
    @ViewBuilder private func alarm(_ live: Live, _ close: (() -> Void)? = nil) -> some View {
        let all = live.pins.filter { ($0.status == "open" && ($0.type == "sos" || $0.type == "found") || $0.status == "verified" && $0.type == "sos") && $0.mine != true && !model.muted.contains($0.id) && nowMs() - $0.t < 12 * 3_600_000 }
        if let p = all.first(where: { $0.type == "sos" }) ?? all.first { // whoever needs help comes first
            HStack(spacing: 10) {
                Image(systemName: PinLook.icons[p.type]!).font(.title3).accessibilityHidden(true)
                Text((p.type == "sos" ? t("{who} needs help", ["who": p.author.map { who($0) } ?? t("A searcher")]) : p.quiet == true ? t("Found? Only the organisers know") : t("Someone reported finding them")) + (all.count > 1 ? " (+\(all.count - 1))" : "")).font(.headline)
                Spacer(minLength: 0)
                if let n = p.phone, !n.isEmpty { Call(phone: n).labelStyle(.iconOnly).buttonStyle(.bordered).buttonBorderShape(.circle) }
                if p.hidden != true { Button(t("Show")) { if let lat = p.lat, let lng = p.lng { focus = .init(at: [.init(latitude: lat, longitude: lng)]) }; if let close { close(); Task { try? await Task.sleep(for: .seconds(0.6)); pin = p } } else { pin = p } }.buttonStyle(.bordered).buttonBorderShape(.capsule) }
                Button(t("Hide"), systemImage: "xmark") { model.muted.insert(p.id) }.labelStyle(.iconOnly).frame(width: 36, height: 44).contentShape(.rect)
            }
            .foregroundStyle(.white).tint(.white).padding(.leading, 16).padding(.trailing, 8).padding(.vertical, 6)
            .background(p.type == "sos" ? Color(red: 0.75, green: 0.05, blue: 0.1) : Color(red: 0.1, green: 0.45, blue: 0.2), in: .rect(cornerRadius: 26)).frame(maxWidth: 560)
        }
    }

    private func drawing(_ o: Outline) -> some View {
        let most = filtering ? .infinity : walkedBefore ? Outline.largest : Outline.widest
        return VStack(spacing: 12) {
            Picker(t("Shape"), selection: Binding { o.kind } set: { if let same = o.becoming($0) { draft = same } else { mark(walkedBefore, $0, need: needing, clear: clearing, filter: filtering) } }) {
                Text(t("Rectangle")).tag(Outline.Kind.box); Text(t("Circle")).tag(Outline.Kind.circle); Text(t("Draw")).tag(Outline.Kind.free)
            }.pickerStyle(.segmented)
            Text(o.kind == .box ? "\(km(o.width)) × \(km(o.height))" : o.kind == .circle ? t("Radius {km}", ["km": km(o.radius)])
                 : o.count < 3 ? t("Tap the corners of the area on the map.") : t("{n} corners. Save when the outline is complete.", ["n": o.count])).font(.headline).monospacedDigit().multilineTextAlignment(.center)
            if o.km2 > most { Text(t("The area is too large (max. {max} km²).", ["max": Int(most)])).font(.footnote).foregroundStyle(Color(.red)).multilineTextAlignment(.center) }
            else if o.kind != .free { Text(t(o.kind == .box ? "Pull the corners, turn it with the arrow, move it by the middle." : "Pull the edge, move it by the middle.")).font(.footnote).foregroundStyle(.secondary).multilineTextAlignment(.center) }
            HStack {
                Button(t("Cancel")) { draft = nil }.keyboardShortcut(.cancelAction)
                if o.kind == .free { Button(t("Undo"), systemImage: "arrow.uturn.backward") { draft?.undo() }.disabled(o.count == 0).keyboardShortcut("z") }
                Spacer()
                Button(t(filtering ? "Only this area" : walkedBefore ? "Save" : "Next")) {
                    if filtering { (model.only, model.area, draft) = (nil, o.polygon, nil); return }
                    if let n = needing {
                        let p = o.polygon, k = Double(p.count)
                        open(.order(Sending(who: n.who, at: .init(latitude: p.map { $0[0] }.reduce(0, +) / k, longitude: p.map { $0[1] }.reduce(0, +) / k), area: nil, polygon: p, km2: o.km2, kind: n.kind, text: n.text, count: n.count)))
                        (draft, needing) = (nil, nil)
                    } else if clearing { sure = true } else if walkedBefore { sheet = .ground } else { sheet = .what } }.buttonStyle(.borderedProminent).disabled(!o.fits(most))
            }.buttonStyle(.bordered).buttonBorderShape(.capsule)
        }
        .alert(t("Remove the searched ground here?"), isPresented: $sure) {
            Button(t("Delete"), role: .destructive) { Task { if await model.act("POST", "clear", ["polygon": o.polygon]) { draft = nil; if !wide { stop = half ? .middle : .small }; model.toast = t("Removed from the map") } } }
            Button(t("Cancel"), role: .cancel) {}
        } message: { Text(t("Everything walked in this area until now stops counting, and this can’t be undone. What somebody walks here from now on counts again. Ground marked by hand stays; delete it in the list.")) }
    }

    private func targeting(_ a: Aiming, _ live: Live) -> some View {
        VStack(spacing: 12) {
            Text(a.who.map { t("Send {name}", ["name": who($0.name)]) } ?? t("New task")).font(.headline)
            Text(a.who == nil ? t("Drag the map to where help is needed.") : t("Drag the map to where they should go.")).foregroundStyle(.secondary).multilineTextAlignment(.center)
            HStack {
                Button(t("Cancel")) { aiming = nil }.buttonStyle(.bordered).keyboardShortcut(.cancelAction)
                Spacer()
                Button(t("Here")) { if let at = aim.at() { aiming = nil; send(a.who, at, live) } }.buttonStyle(.borderedProminent).keyboardShortcut(.defaultAction)
            }.buttonBorderShape(.capsule)
        }
    }
    /// Dropped on an open area, it is about that area.
    private func send(_ o: Help?, _ at: CLLocationCoordinate2D, _ live: Live) {
        open(.order(Sending(who: o, at: at, area: live.areas.first { a in a.status == "open" && a.polygon.map { p in p.allSatisfy { $0.count == 2 } && Geo.inside(at.latitude, at.longitude, p) } == true })))
    }

    private var tabs: [Section_] { model.live?.staff == true ? Section_.allCases : [.details, .jobs] }
    private var picker: some View { Picker("", selection: $section) { ForEach(tabs) { Text($0.title).tag($0) } }.pickerStyle(.segmented).labelsHidden() }
    @ViewBuilder private func rows(_ all: Live) -> some View { if model.focus != nil { WhoRows(info: all.info) } else { everything(all) } }
    @ViewBuilder private func everything(_ all: Live) -> some View {
        let live = all.seen(model.layers), tab = tabs.contains(section) ? section : .details
        let less = tab == .jobs ? all.areas.count + all.tasks.count + all.zones.count + all.needs.count - live.areas.count - live.tasks.count - live.zones.count - live.needs.count
            : tab == .people ? all.searchers.count + all.offers.count - live.searchers.count - live.offers.count : tab == .reports || !all.staff ? all.pins.count - live.pins.count : 0
        if less > 0 {
            Section {
                Label(t("The filter hides {n} here.", ["n": less]), systemImage: "line.3.horizontal.decrease")
                Button(t("Show everything"), systemImage: "arrow.counterclockwise") { model.showAll() }
            }
        }
        switch tabs.contains(section) ? section : .details {
        case .details: DetailRows(live: live, reports: !live.staff, open: { sheet = $0 })
        case .reports: ReportRows(live: live) { p in
            if let lat = p.lat, let lng = p.lng { show([.init(latitude: lat, longitude: lng)]) }
            pin = p
        }
        case .jobs: JobRows(live: live, goTo: { p in show(p.filter { $0.count == 2 }.map { .init(latitude: $0[0], longitude: $0[1]) }) }, draw: { mark($0) }, clear: { mark(false, clear: true) }, report: { p in
            if let lat = p.lat, let lng = p.lng { show([.init(latitude: lat, longitude: lng)]) }
            pin = p
        }, need: { open(.need($0)) }, zone: { open(.zone($0)) })
        case .people: PeopleRows(live: live, goTo: { show([$0]) }, invite: { sheet = .invite }, help: { open(.help($0)) })
        }
    }
    private func loadPhoto(_ name: String?) async {
        guard let name, let d = await model.photo(name) else { photo = nil; return }
        photo = UIImage(data: d)
    }

    /// A phone on its side is too low for a panel that stays: there it scrolls away with the list.
    private var tall: Bool { size.height >= 700 }
    private func sidePanel(_ live: Live) -> some View {
        VStack(spacing: 0) {
            if tall { panel(live).padding(.horizontal, 18).padding(.top, 18).padding(.bottom, 12) }
            if let pin { // a report opens in place, so the map and the list stay in sight
                HStack {
                    Button(t("Back"), systemImage: "chevron.backward") { self.pin = nil }.labelStyle(.iconOnly).buttonStyle(.bordered).buttonBorderShape(.circle).keyboardShortcut(.cancelAction)
                    Text(t(PinLook.names[pin.type] ?? "Other")).font(.headline)
                    Spacer()
                }.padding(.horizontal, 14)
            } else if tall, model.focus == nil { picker.padding(.horizontal, 14) }
            List {
                if !tall, pin == nil { Section { panel(live).buttonStyle(.borderless); if model.focus == nil { picker } }.listRowBackground(Color.clear).listRowInsets(EdgeInsets(top: 8, leading: 4, bottom: 8, trailing: 4)).listRowSeparator(.hidden) }
                if let pin { ReportDetail(id: pin.id, goTo: { focus = .init(at: [$0]) }, send: { send(nil, $0, live) }, close: { self.pin = nil }) } else { rows(live) }
            }
                .listStyle(.insetGrouped).scrollContentBackground(.hidden).contentMargins(.horizontal, 14, for: .scrollContent).contentMargins(.top, 12, for: .scrollContent)
        }
        .clipShape(.rect(cornerRadius: 32)).frame(width: side).glass(32).padding(.leading, 10).padding(.bottom, 10)
    }

    private func panel(_ live: Live) -> some View {
        VStack(spacing: 14) {
          VStack(spacing: 14) {
            HStack(spacing: 12) {
                Button { stop = stop != .low ? .low : half ? .middle : .small } label: {
                    HStack(spacing: 12) {
                        Face(photo: live.info.photo, size: 52)
                        VStack(alignment: .leading, spacing: 2) {
                            Text(live.info.name.isEmpty ? t("Closed search") : live.info.name).font(.title3.bold()).lineLimit(tiny ? 1 : 2).minimumScaleFactor(tiny ? 0.7 : 1) // the name may not be public any more
                            Text(live.info.status == "active" ? t("{n} searching now", ["n": live.stats.live]) : live.info.status == "found" ? t("Found") : t("Closed")).font(.subheadline).lineLimit(tiny ? 1 : nil).minimumScaleFactor(tiny ? 0.7 : 1).foregroundStyle(.secondary)
                        }
                        Spacer(minLength: 0)
                        if !wide, !tiny { Image(systemName: stop == .low && half ? "chevron.up" : "chevron.down").foregroundStyle(.tertiary).accessibilityHidden(true) }
                    }.contentShape(.rect)
                }.buttonStyle(.plain).allowsHitTesting(!wide).accessibilityHint(wide ? "" : t("Details"))
                if tiny, live.info.status == "active" {
                    if model.walk == nil, !live.held, live.can.ground || !model.joined, live.role != "pending" { round("Search", "figure.walk", .accentColor) { joined(.start) } }
                    round("Report", "plus", Color(.tertiarySystemFill), .primary) { sheet = .report }
                    round("SOS", "light.beacon.max", .red) { sheet = .sos }
                }
                if short, live.info.status == "active" { Button { sheet = .sos } label: { Text(t("SOS")).font(.headline) }.buttonStyle(.borderedProminent).buttonBorderShape(.capsule).tint(.red) }
            }
            if model.unheard { Unheard().padding(14).background(Color(.red).opacity(0.12), in: .rect(cornerRadius: 22)) }
          }.onGeometryChange(for: Double.self) { $0.size.height.rounded() } action: { head = $0 }
            if !short { VStack(spacing: 14) { rest(live) }.opacity(slim ? 0 : 1).accessibilityHidden(slim) }
        }
    }
    @ViewBuilder private func rest(_ live: Live) -> some View {
            if model.left { Left() }
            if live.info.status != "active" { Text(live.info.status == "found" ? t("Thank you to everyone who helped.") : t("The organisers have ended this search. Nobody needs to go out any more. Thank you for your help.")).fixedSize(horizontal: false, vertical: true) }
            if live.info.thanks == true { big(t("What we did together"), "heart.fill", Color(.green)) { sheet = .thanks } }
            if live.settings?.outcome == "dead" { Label(t("Not found alive. Only the team sees this."), systemImage: "lock").font(.subheadline).foregroundStyle(.secondary) }
            gpsWarning
            DangerCard(live: live, short: true)
            DutyCard(live: live, goTo: { show([$0]) }, search: { sheet = .start })
            if let own = live.own {
                JobRow(live: live, kind: own.kind, j: own.job, share: own.job.polygon.map { Int((Geo.coverage($0) { live.cells[$0] != nil } * 100).rounded()) } ?? 0, goTo: { p in show(p.filter { $0.count == 2 }.map { .init(latitude: $0[0], longitude: $0[1]) }) }, start: { sheet = .start })
                    .padding(.horizontal, 14).padding(.vertical, 8).background(.quaternary.opacity(0.6), in: .rect(cornerRadius: 22))
            }
            if model.briefs { Brief(about: live.info) } else if let w = model.walk, let n = live.info.notice, !n.isEmpty, (live.info.notice_t ?? 0) > w.started { Brief(about: live.info, only: true) }
            let focus = model.focus != nil
            if live.staff, live.info.status == "active", model.walk == nil, !focus { waiting(live) }
            // One question at a time: a request waits for yes or no, and on the way searching is only a link on the card.
            let asked = model.walk == nil ? live.job?.mine?.status : nil
            if let walk = model.walk { recording(walk) }
            else if live.held || focus {} // what to do is on the card
            else if live.info.status == "active", asked == nil, live.can.ground, live.duty == nil {
                // One thing stands out. Whoever is available already needs only this.
                big(t("Search"), "figure.walk", .accentColor) { joined(.start) }
            }
            else if live.info.status == "active", asked == nil {
                Button { if !model.joined { model.asking = .join } else if live.can.ground { sheet = .start } else { ask() } } label: {
                    Text(live.role == "pending" ? t("Waiting for approval") : live.can.ground ? t("Start searching") : t("Ask to join")).font(.headline).frame(maxWidth: .infinity).padding(.vertical, 8)
                }.buttonStyle(.borderedProminent).buttonBorderShape(.capsule).disabled(live.role == "pending")
            }
            // Somebody in trouble, or beside the missing person, must not have to answer a request first.
            if live.info.status == "active" {
                HStack(alignment: .top) {
                    if live.staff, asked == nil, model.walk == nil, !focus { action("person.wave.2", t("New task"), nil) { aiming = Aiming(who: nil) } }
                    action("plus", t("Report"), nil, .report)
                    if model.walk == nil, !live.staff, !live.held, !focus, asked == nil, live.can.ground, live.duty == nil { action("hands.sparkles", t("Help in another way"), nil) { joined(.offer) } }
                    if live.chats, !(chat && roomy && model.live?.chats == true), asked != "sent" { action("bubble.left", t("Chat"), nil, .chat) }
                    action("light.beacon.max", t("SOS"), .red, .sos)
                }
            }
            if focus { Button(t("Show everything")) { model.showAll() }.font(.subheadline).buttonStyle(.borderless).frame(minHeight: 32) }
            if !model.online { offline }
            else if model.waiting + model.unsent > 0, model.walk == nil { Text(t("Waiting to be sent: {n}", ["n": model.waiting + model.unsent])).font(.footnote).foregroundStyle(.secondary) }
    }
    /// Those who only search get the field when there is much to find. It gives way while something is drawn or placed.
    private func findable(_ live: Live) -> Bool { model.joined && !sketch.on && aiming == nil && model.focus == nil && (live.staff || live.pins.count + live.needs.count + live.areas.count + live.tasks.count > 8) }
    /// Looks like a field in the navigation bar, and opens the search over everything. A phone has room for one word.
    private var finder: some View {
        Button { sheet = .find } label: {
            HStack(spacing: 10) { Image(systemName: "magnifyingglass").accessibilityHidden(true); Text(wide ? t("Find a person, request, report…") : t("Find")).lineLimit(1); if wide { Spacer(minLength: 0) } }
                .foregroundStyle(.secondary).padding(.horizontal, 16).frame(minWidth: wide ? 260 : 0, maxWidth: wide ? 460 : nil, minHeight: 44).contentShape(.capsule)
        }.buttonStyle(.plain).glass(22).accessibilityLabel(t("Find a person, request, report…")).keyboardShortcut("f")
    }
    private func quietly(_ text: String, _ icon: String, _ go: @escaping () -> Void) -> some View {
        Button(action: go) { Label(t(text), systemImage: icon).font(.headline).frame(maxWidth: .infinity).padding(.vertical, 6) }.buttonStyle(.bordered).buttonBorderShape(.capsule)
    }
    /// The first screen of the team: only what somebody has to decide.
    @ViewBuilder private func waiting(_ live: Live) -> some View {
        let helpers = live.offers.count { $0.status != "contacted" }
        VStack(spacing: 8) {
            Decisions(all: live.decisions) { p in open(.pin(p)) } need: { open(.need($0)) }
            if helpers > 0 { decide("person.fill", Color(.green), t("Who offered help"), helpers, .people) }
        }
    }
    private func decide(_ icon: String, _ tint: Color, _ text: String, _ n: Int, _ to: Section_) -> some View {
        Button { pin = nil; section = to; if !wide { stop = .full } } label: {
            HStack(spacing: 12) {
                Image(systemName: icon).foregroundStyle(tint).frame(width: 28).accessibilityHidden(true)
                Text(text).font(.subheadline.weight(.semibold))
                Spacer(minLength: 0)
                Text("\(n)").font(.subheadline.bold().monospacedDigit())
                Image(systemName: "chevron.right").font(.footnote).foregroundStyle(.tertiary).accessibilityHidden(true)
            }.padding(.horizontal, 14).frame(minHeight: 48).background(.quaternary, in: .rect(cornerRadius: 16)).contentShape(.rect)
        }.buttonStyle(.plain)
    }
    private func big(_ text: String, _ icon: String, _ tint: Color, _ go: @escaping () -> Void) -> some View {
        Button(action: go) { Label(text, systemImage: icon).font(.headline).lineLimit(1).minimumScaleFactor(0.7).foregroundStyle(tint == .accentColor ? Color.white : Color(.solid)).frame(maxWidth: .infinity).padding(.vertical, 8) }
            .buttonStyle(.borderedProminent).buttonBorderShape(.capsule).tint(tint)
    }
    @ViewBuilder private var gpsWarning: some View {
        if let text = model.gpsProblem {
            VStack(spacing: 8) {
                Label(text, systemImage: "location.slash").font(.subheadline)
                if text != t("No GPS signal. Move out under the open sky.") { Button(t("Open Settings")) { UIApplication.shared.open(URL(string: UIApplication.openSettingsURLString)!) } }
            }.foregroundStyle(.red)
        }
    }
    private var offline: some View {
        VStack(alignment: .leading, spacing: 2) {
            contact
            if model.live != nil, let at = model.savedAt { Text(t("Last updated: {when}", ["when": when(at)])).font(.footnote).foregroundStyle(.secondary) }
        }
    }
    private var contact: some View { Label(model.walk == nil ? t("Can’t reach the server") : model.waiting > 0 ? t("No signal · {n} points waiting on your phone", ["n": model.waiting]) : t("No signal, your phone is recording"), systemImage: "wifi.slash").font(.footnote).foregroundStyle(.secondary) }
    private func ask() { Task { if let id = model.caseId { await model.attempt { try await model.server.post("/api/cases/\(id)/join"); model.toast = t("Sent. The team will let you in.") } } } }

    private func recording(_ w: Walk) -> some View {
        VStack(alignment: .leading, spacing: 8) {
            HStack(spacing: 16) {
                VStack(alignment: .leading) {
                    Text(Date(timeIntervalSince1970: w.started / 1000), style: .timer).font(.title.bold().monospacedDigit()).lineLimit(1).minimumScaleFactor(0.5)
                    Text(t("time")).font(.footnote).foregroundStyle(.secondary)
                }
                VStack(alignment: .leading) {
                    Text(km(model.meters)).font(.title.bold().monospacedDigit()).lineLimit(1).minimumScaleFactor(0.5)
                    Text(t("searched")).font(.footnote).foregroundStyle(.secondary)
                }
                Spacer(minLength: 0)
                Button { finishing = true } label: { Text(t("Finish")).font(.headline).fixedSize().padding(.horizontal, 8).padding(.vertical, 8) }
                    .buttonStyle(.borderedProminent).buttonBorderShape(.capsule).tint(.red)
                    .confirmationDialog(t("Finish searching?"), isPresented: $finishing, titleVisibility: .visible) {
                        Button(t("Finish"), role: .destructive) { Task { await model.finish() } }
                        Button(t("Cancel"), role: .cancel) {}
                    } message: { Text(t("Your location disappears from the map, the covered strip stays.")) }
            }
            if model.gpsProblem == nil { TimelineView(.periodic(from: .now, by: 5)) { _ in signal } }
            Toggle(isOn: Binding { model.saving } set: { model.save($0) }) {
                VStack(alignment: .leading, spacing: 2) {
                    Label(t("Save battery"), systemImage: "battery.25percent").font(.subheadline)
                    if model.saving { Text(t("The position is measured and sent less often. It helps most to turn the screen off: recording goes on.")).font(.footnote).foregroundStyle(.secondary).fixedSize(horizontal: false, vertical: true) }
                }
            }
            if model.gap > 1 { Text(t("Recording was interrupted for {n} min. That part is not on the map.", ["n": model.gap])).font(.footnote).foregroundStyle(.orange).fixedSize(horizontal: false, vertical: true) }
        }
    }
    /// Nobody may believe that ground was searched when nothing was recorded.
    @ViewBuilder private var signal: some View {
        if let at = model.position {
            if nowMs() - at.t > (model.saving ? 45_000 : 25_000) { Text(t("No GPS signal. Move out under the open sky.")).font(.footnote).foregroundStyle(.red) }
            else if at.acc > 40 { Text(t("Weak GPS (±{acc} m), this doesn’t count as searched", ["acc": Int(at.acc)])).font(.footnote).foregroundStyle(.red) }
            else if let r = model.recorder, r.fast {
                HStack(spacing: 12) {
                    Image(systemName: "gauge.with.dots.needle.100percent").font(.title2).accessibilityHidden(true)
                    VStack(alignment: .leading, spacing: 2) {
                        Text(t("Too fast: {n} km/h", ["n": r.speed])).font(.headline.monospacedDigit())
                        Text(t("Above {n} km/h the ground does not count as searched.", ["n": r.mode.limit])).font(.subheadline)
                    }.fixedSize(horizontal: false, vertical: true)
                    Spacer(minLength: 0)
                }.foregroundStyle(.black).padding(12).background(.orange, in: .rect(cornerRadius: 16)).accessibilityElement(children: .combine)
            }
            else { Text(t("Your walk is recorded even when the screen is off.") + " " + t("It counts as searched up to {n} km/h.", ["n": model.walk?.mode.limit ?? 0])).font(.footnote).foregroundStyle(.secondary) }
        } else { Text(t("Looking for GPS signal…")).font(.footnote).foregroundStyle(.secondary) }
    }
    private func action(_ icon: String, _ label: String, _ tint: Color?, _ to: Sheet) -> some View {
        action(icon, label, tint) {
            guard model.joined || to == .sos || to == .found || to == .report else { joined(to); return }
            early = model.live == nil
            sheet = to
        }
    }
    private func action(_ icon: String, _ label: String, _ tint: Color?, go: @escaping () -> Void) -> some View {
        VStack(spacing: 6) {
            let picture = Image(systemName: icon).font(.title3).frame(width: 32, height: 32)
            Group {
                if let tint { Button(action: go) { picture }.buttonStyle(.borderedProminent).tint(tint) }
                else { Button(action: go) { picture }.buttonStyle(.bordered).tint(.primary) }
            }.buttonBorderShape(.circle).controlSize(.large).accessibilityLabel(label)
            Text(label).font(.footnote).lineLimit(1).minimumScaleFactor(0.7).accessibilityHidden(true)
        }.frame(maxWidth: .infinity)
    }
}

/// A sheet with a title and a close button.
struct Page<Content: View>: View {
    let title: String
    @ViewBuilder let content: Content
    @Environment(\.dismiss) private var dismiss
    var body: some View {
        NavigationStack {
            content.navigationTitle(title).navigationBarTitleDisplayMode(.inline)
                .toolbar { ToolbarItem(placement: .cancellationAction) { Button(t("Close")) { dismiss() }.keyboardShortcut(.cancelAction) } }
        }
    }
}

struct Start: View {
    @Environment(Model.self) private var model
    @Environment(\.dismiss) private var dismiss
    @State private var mode = Mode.foot
    @State private var people = 1
    var body: some View {
        Page(title: t("Start searching")) {
            Form {
                if let live = model.live, live.info.danger == true { Section { DangerCard(live: live).listRowInsets(EdgeInsets()).listRowBackground(Color.clear) } }
                if let tell = model.live?.info.tell, !tell.isEmpty { Section { TellList(tell: tell) } }
                Section { ModePicker(mode: $mode) } footer: { Text(t("If you go faster, only your route is recorded. The ground does not count as searched, because nobody sees enough at that speed.")) }
                Section { Stepper(value: $people, in: 1...500) { LabeledContent(t("How many of you are there?"), value: "\(people)") } } footer: { Text(t("One phone is enough for a group.")) }
                Section {} footer: { Text(t("Your position is recorded only while you are searching, also with the screen off. Others see on the map where you have looked.")) }
            }
            .listSectionSpacing(.compact).contentMargins(.top, 8, for: .scrollContent)
            .bottomBar { // in sight at half height too
                Button { Task { dismiss(); await model.start(mode, people: people) } } label: { Text(t("Start searching")).font(.headline).frame(maxWidth: .infinity).padding(.vertical, 6) }
                    .buttonStyle(.borderedProminent).buttonBorderShape(.capsule).disabled(model.live?.held == true).padding(.horizontal, 20).padding(.vertical, 8)
            }
        }
    }
}

struct Report: View {
    @Environment(Model.self) private var model
    @Environment(\.dismiss) private var dismiss
    @State var type: String?
    var place: CLLocationCoordinate2D?
    @State private var text = ""
    @State private var staffOnly = false
    @State private var tell = false
    /// Where the map stands, once the person moves it. Until then the pin is where `mine` or the search is.
    @State private var center = CLLocationCoordinate2D()
    @State private var moving = false
    @State private var mine: CLLocationCoordinate2D?
    /// How old and how rough `mine` is, if whoever goes there has to know.
    @State private var rough: String?
    @State private var looking = false
    @State private var tries = 0
    @State private var joining = false
    @State private var files: [Enclosed] = []
    @State private var working = 0
    @State private var busy = false
    @State private var focus: MapView.Focus?
    private static let types = [("found", "I found them", "heart.fill", Color.green), ("sighting", "I saw them", "eye.fill", .blue), ("clue", "I found something", "magnifyingglass", .purple), ("danger", "Danger", "exclamationmark.triangle.fill", .orange)]
    private var needsText: Bool { ["sighting", "clue"].contains(type) && files.isEmpty && text.trimmingCharacters(in: .whitespaces).isEmpty }

    var body: some View {
        Page(title: type == "sos" ? t("Are you in trouble?") : type == "found" ? t("I found them") : t("What are you reporting?")) {
            if let type { form(type) } else {
                List(Self.types, id: \.0) { item in
                    Button { if model.known || item.0 == "found" { type = item.0 } else { dismiss(); model.asking = .join } } label: { HStack { Entry(t(item.1), item.2, item.3); Spacer(); Image(systemName: "chevron.right").font(.footnote.weight(.semibold)).foregroundStyle(.tertiary).accessibilityHidden(true) }.padding(.vertical, 5).contentShape(.rect) }.foregroundStyle(.primary)
                }
            }
        }
    }
    private var urgent: Bool { type == "sos" || type == "found" }
    static let states = [("alive", "Alive"), ("dead", "Not alive"), ("unsure", "Not sure")]
    @State private var state = ""
    private var seen: CLLocationCoordinate2D { CLLocationCoordinate2D(latitude: model.live?.info.seen_lat ?? 47.4979, longitude: model.live?.info.seen_lng ?? 19.0402) }
    private var at: CLLocationCoordinate2D { moving ? center : mine ?? seen }
    private func form(_ type: String) -> some View {
        Form {
            if urgent { Section { Emergency().listRowBackground(Color.clear).listRowInsets(EdgeInsets()) } footer: { Text(type == "sos" ? t("Call 112 first. If you also report it here, other searchers can see where you are.") : t("Call 112 first and stay with them. Only the organisers see the exact place.")) } }
            if urgent, !model.known {
                Section { Button { joining = true } label: { Text(t("Join")).font(.headline).frame(maxWidth: .infinity).padding(.vertical, 6) }.buttonStyle(.bordered).buttonBorderShape(.capsule).listRowBackground(Color.clear) } header: { Text(t("Join with your name or anonymously to report.")).textCase(nil) }
            } else { fields(type) }
        }
        .bottomBar { // always in sight: nobody in trouble should have to look for it
            if !urgent || model.known {
                Button { send(type) } label: { Text(t("Send")).font(.headline).frame(maxWidth: .infinity).padding(.vertical, 6) }
                    .buttonStyle(.borderedProminent).buttonBorderShape(.capsule).tint(type == "sos" ? .red : .blue).disabled(busy || working > 0 || needsText || (urgent && mine == nil && !moving)).padding(.horizontal, 20).padding(.vertical, 8)
            }
        }
        .scrollDismissesKeyboard(.interactively)
        .sheet(isPresented: $joining) { Join().environment(model) }
        .task(id: tries) { await locate() }
        .onDisappear { model.stopLooking() }
    }
    @ViewBuilder private func fields(_ type: String) -> some View {
        Section {
            if urgent, !moving {
                if mine == nil { Text(looking ? t("Looking for GPS signal…") : t("No GPS signal. Show on the map where you are.")).font(.headline).foregroundStyle(.red) }
                if mine == nil, !looking { Button(t("Where am I?"), systemImage: "location") { tries += 1 } }
                if let rough { Text(rough).font(.headline).foregroundStyle(.red) }
            }
            // It stands in a form that scrolls. A finger that only wants to go on must not move the place, by kilometres and without a word.
            map.frame(height: 220).listRowInsets(EdgeInsets()).allowsHitTesting(moving)
                .overlay { Image(systemName: "mappin").font(.largeTitle).foregroundStyle(.red).offset(y: -16).allowsHitTesting(false) }
                .overlay(alignment: .bottom) { if !moving { Button(t("Change the place")) { (center, focus) = (at, .init(at: [at])); moving = true }.buttonStyle(.borderedProminent).buttonBorderShape(.capsule).padding(12) } }
        } footer: { if moving { Text(t("Drag the map to the exact place.")) } }
        if type == "found" {
            Section {
                Picker(t("How are they?"), selection: $state) { ForEach(Self.states, id: \.0) { Text(t($0.1)).tag($0.0) } }.pickerStyle(.segmented)
            } header: { Text(t("How are they?")).textCase(nil) } footer: {
                if state == "dead" { Text(t("Don’t touch anything and wait there for the police. Don’t write about it anywhere: the family must not learn it from a message.")).font(.subheadline.bold()).foregroundStyle(.red) }
                else if state != "alive" { Text(t("Only the organisers learn this. No notification tells it.")) }
            }
        }
        if type != "sos" {
            Section { Enclosing(files: $files, working: $working, videos: type != "found") }
        }
        Section { TextField(t(urgent ? "What happened?" : type == "danger" ? "What should others watch out for?" : type == "clue" ? "What did you find?" : "When, which way were they going, what were they wearing?"), text: $text, axis: .vertical).lineLimit(3...8) } footer: { if ["sighting", "clue"].contains(type) { Text(t("A few words or a photo is enough.")) } }
        if type == "found", state == "alive" { Section { Toggle(t("Tell everyone"), isOn: $tell) } footer: { Text(tell ? t("Only if they are well. Searchers see that somebody was found, but not where.") : t("Only the organisers and the sender know about this.")) } }
        else if !urgent { Section { Toggle(t("Only visible to the team"), isOn: $staffOnly) } }
    }
    /// The search may not have loaded: the app was started again without signal, in the middle of a walk.
    private var map: some View {
        MapView(live: model.live, me: model.position, focus: focus, center: Binding { at } set: { if moving { center = $0 } })
            .task { try? await Task.sleep(for: .seconds(0.3)); if mine == nil { focus = .init(at: [at]) } }
    }
    private func put(_ p: Fix, _ how: String?) {
        let x = CLLocationCoordinate2D(latitude: p.lat, longitude: p.lng)
        (mine, rough) = (x, how)
        focus = .init(at: [x])
    }
    /// Help has to come to where this person is, not to where the missing person was last seen.
    private func locate() async {
        if let place { mine = place; focus = .init(at: [place]); return }
        if let p = model.place, !urgent || p.acc <= 100 { put(p, nil); return }
        guard urgent else { if let p = await model.measure(), !moving { put(p, nil) }; return }
        // An old or a rough place is better than none, but whoever goes there must know.
        func guess() { if mine == nil, !moving, let p = model.lastPlace { put(p, t("Position: {time}, ±{acc} m", ["time": when(p.t), "acc": Int(p.acc)])) } }
        guard await model.startLooking(ask: tries > 0 || model.known) else { guess(); return }
        looking = true
        let begin = nowMs()
        while !Task.isCancelled, !moving { // the first fix can take minutes, so it goes on looking behind the guess
            if let p = model.place, p.acc <= 100 { put(p, nil); break }
            if looking, nowMs() - begin > 15_000 { looking = false; guess() }
            try? await Task.sleep(for: .seconds(0.3))
        }
        looking = false
        model.stopLooking()
    }
    private func send(_ type: String) {
        busy = true
        let words = urgent && !moving ? [text, rough ?? ""].filter { !$0.isEmpty }.joined(separator: "\n") : text
        var body: [String: any Sendable] = ["type": type, "lat": at.latitude, "lng": at.longitude, "text": words]
        if type == "found" { body["tell"] = tell && state == "alive"; if !state.isEmpty { body["state"] = state } } else if staffOnly { body["staff"] = true }
        Task { await model.send("pins", body, files: files.map(\.data)); dismiss() }
    }
}

/// Drawing it again leaves out the metadata, which can contain the place where the picture was taken.
func shrink(_ image: UIImage) -> Data? {
    let k = min(1, 1600 / max(image.size.width, image.size.height)), size = CGSize(width: image.size.width * k, height: image.size.height * k)
    let f = UIGraphicsImageRendererFormat()
    f.scale = 1
    return UIGraphicsImageRenderer(size: size, format: f).image { _ in image.draw(in: CGRect(origin: .zero, size: size)) }.jpegData(compressionQuality: 0.82)
}

struct Camera: UIViewControllerRepresentable {
    var film: ((URL) -> Void)? // videos too, up to a minute
    let done: (UIImage) -> Void
    @Environment(\.dismiss) private var dismiss
    func makeCoordinator() -> Delegate { Delegate(self) }
    func makeUIViewController(context: Context) -> UIImagePickerController { let c = UIImagePickerController(); c.sourceType = .camera; if film != nil { c.mediaTypes = [UTType.image.identifier, UTType.movie.identifier]; c.videoMaximumDuration = 60 }; c.delegate = context.coordinator; return c }
    func updateUIViewController(_ c: UIImagePickerController, context: Context) {}
    @MainActor final class Delegate: NSObject, UIImagePickerControllerDelegate, UINavigationControllerDelegate {
        let camera: Camera
        init(_ c: Camera) { camera = c }
        func imagePickerController(_ p: UIImagePickerController, didFinishPickingMediaWithInfo info: [UIImagePickerController.InfoKey: Any]) {
            if let i = info[.originalImage] as? UIImage { camera.done(i) } else if let u = info[.mediaURL] as? URL { camera.film?(u) }
            camera.dismiss()
        }
        func imagePickerControllerDidCancel(_ p: UIImagePickerController) { camera.dismiss() }
    }
}

/// All that somebody on their way has to know about the missing person: how to recognise them, and what to do.
struct WhoRows: View {
    let info: Case
    var body: some View {
        Section { HStack { Spacer(); Face(photo: info.photo, size: 150); Spacer() }.listRowBackground(Color.clear) }
        Section {
            if !info.clothing.isEmpty { VStack(alignment: .leading, spacing: 2) { Text(t("Clothing")).font(.footnote).foregroundStyle(.secondary); Text(info.clothing) } }
            if let tell = info.tell, !tell.isEmpty { TellList(tell: tell) }
            if !info.description.isEmpty { Text(info.description) }
        }
    }
}
/// Who is missing and what the team has announced, before anything to press. A tap shows all of it.
struct Brief: View {
    let about: Case
    /// Only the announcement: on a walk the rest is known.
    var only = false
    @State private var all = false
    var body: some View {
        Button { withAnimation { all.toggle() } } label: {
            VStack(alignment: .leading, spacing: 8) {
                if let n = about.notice, !n.isEmpty { line("megaphone.fill", n, 3).font(.subheadline.bold()) }
                if !only {
                    line("clock", t("Last seen") + ": " + when(about.seen_at) + (about.seen_place.isEmpty ? "" : ", \(about.seen_place)"), 2)
                    if !about.clothing.isEmpty { line("tshirt", about.clothing, 2) }
                }
            }.font(.subheadline).frame(maxWidth: .infinity, alignment: .leading).contentShape(.rect)
        }.buttonStyle(.plain)
    }
    private func line(_ icon: String, _ text: String, _ most: Int) -> some View {
        HStack(alignment: .firstTextBaseline, spacing: 10) {
            Image(systemName: icon).foregroundStyle(.secondary).frame(width: 22).accessibilityHidden(true)
            Text(text).lineLimit(all ? nil : most).multilineTextAlignment(.leading).fixedSize(horizontal: false, vertical: true)
        }
    }
}

struct DetailRows: View {
    @Environment(Model.self) private var model
    let live: Live
    var reports = true
    let open: (Search.Sheet) -> Void
    @State private var weather: Weather?
    struct Weather: Decodable { let temp, min: Double; let sunset: String }
    var body: some View {
        let c = live.info
        if c.risk != nil { Section { DangerCard(live: live).listRowInsets(EdgeInsets()).listRowBackground(Color.clear) } }
        if !model.briefs, let n = c.notice, !n.isEmpty { Section { Label(n, systemImage: "megaphone.fill").font(.headline) } }
        if live.can.join == true, model.me == nil, c.status == "active" {
            Section {
                VStack(alignment: .leading, spacing: 4) { Text(t("Join to see the searchers and reports")).font(.headline); Text(t("Until then the map shows only the place and the searched ground. A name is enough, or stay anonymous.")).font(.subheadline) }
                Button(t("Join"), systemImage: "person.badge.plus") { model.asking = .join }
            }
        }
        if c.vague == true, c.status == "active" {
            Section { VStack(alignment: .leading, spacing: 4) { Label(t("Some details are protected"), systemImage: "lock.fill").font(.headline); Text(t("For the safety of {name}, only approved volunteers see the exact place and the live map. You can still send a report.", ["name": c.name])).font(.subheadline) } }
        }
        if c.listed == false {
            Section { VStack(alignment: .leading, spacing: 4) { Text(t("Only reachable by link")).font(.headline); Text(t("It appears on the public list once the site operator approves it. You can share the link in the meantime.")).font(.subheadline) } }
        }
        Section { HStack { Spacer(); Face(photo: c.photo, size: 150); Spacer() }.listRowBackground(Color.clear) }
        Section {
            if !model.briefs { // or it stands right above
                row(t("Last seen"), when(c.seen_at) + (c.seen_place.isEmpty ? "" : "\n\(c.seen_place)"))
                row(t("Clothing"), c.clothing)
            }
            if c.status == "active", let tell = c.tell, !tell.isEmpty { TellList(tell: tell) }
            if let x = c.traits, !x.isEmpty { VStack(alignment: .leading, spacing: 6) { Label(t("What one has to know about them"), systemImage: "lock.fill").font(.footnote).foregroundStyle(.secondary); Chips { ForEach(x, id: \.self) { Bubble(text: model.traitName($0)) } } } }
            row(t("Health"), c.health)
            if !c.description.isEmpty { Text(c.description) }
            row(t("Police case number"), c.police_ref)
            ForEach(Array((c.facts ?? []).enumerated()), id: \.offset) { _, f in
                VStack(alignment: .leading, spacing: 6) {
                    HStack(spacing: 4) { Text(f.label); if f.staff == true { Image(systemName: "lock.fill").accessibilityLabel(t("Only the team sees it")) } }.font(.footnote).foregroundStyle(.secondary)
                    if !f.value.isEmpty { Text(f.value).textSelection(.enabled) }
                    if let p = f.photo { Link(destination: model.server.url("/photos/\(p)")) { Picture(name: p) { $0.resizable().scaledToFit().clipShape(.rect(cornerRadius: 12)) } placeholder: { ProgressView().frame(maxWidth: .infinity, minHeight: 80) } }.accessibilityLabel(t("Large photo")) }
                }
            }
            if let w = weather { row(t("Weather on site"), t("{temp}°, {min}° at night · dark from {sunset}", ["temp": Int(w.temp.rounded()), "min": Int(w.min.rounded()), "sunset": w.sunset])) }
        }.task(id: c.id) {
            struct Answer: Decodable { let weather: Weather? }
            weather = (try? await model.read("/api/cases/\(c.id)/weather", hours: 6) as Answer)?.weather
        }
        Section {
            if !c.name.isEmpty { // the name may not be public any more
                ShareLink(item: model.server.url("/s/\(c.id)"), subject: Text(t("Help find {name}", ["name": c.name])), message: Text(t("Help find {name}", ["name": c.name]))) { Label(t("Share"), systemImage: "square.and.arrow.up") }
                Link(destination: model.server.url("/poster/\(c.id)")) { Label(t("Poster"), systemImage: "printer") }
            }
        }
        Section {
            Emergency().listRowBackground(Color.clear).listRowInsets(EdgeInsets())
            ForEach(live.resources) { r in
                if r.kind == "phone", let u = URL(string: "tel:\(r.value.filter { $0.isNumber || $0 == "+" })") { Link(destination: u) { Label(r.title, systemImage: "phone") } }
                else if let u = URL(string: r.value), ["http", "https"].contains(u.scheme) { Link(destination: u) { Label(r.title, systemImage: "link") } }
                else { row(r.title, r.value) }
            }.onDelete(perform: !live.staff ? nil : { set in for i in set { let id = live.resources[i].id; Task { await model.act("DELETE", "resources/\(id)") } } })
        }
        if c.status == "active" {
            Section {
                let mine = live.offers.first { $0.mine }
                if live.staff || mine != nil || !live.can.ground { Button { if model.joined { open(.offer) } else { model.asking = .join } } label: { Label(mine == nil ? t("Offer other help") : t("Your offer of help"), systemImage: "hands.sparkles") } }
                if let mine {
                    Toggle(isOn: Binding { mine.ready == true } set: { on in Task { if await model.available(on, in: c.id), on, !model.pushOn, model.canPush { _ = await model.turnPush(true) } } }) {
                        Text(t("The team may send me where I am needed"))
                        Text(t(AVAILABLE))
                    }
                }
                if let mine { Button(t("Withdraw my offer"), systemImage: "xmark", role: .destructive) { Task { await model.act("DELETE", "offers/\(mine.id)") } } }
            }
        }
        if reports, live.can.reports || live.pins.contains(where: { $0.mine == true }) {
            Section(t("Reports")) {
                if live.pins.isEmpty { Text(t("No reports yet")).foregroundStyle(.secondary) }
                ForEach(live.pins) { p in
                    VStack(alignment: .leading, spacing: 4) {
                        HStack { Text(t(PinLook.names[p.type] ?? "Other")).font(.headline); Spacer(); Text(t(PinLook.states[p.status] ?? "")).font(.footnote).foregroundStyle(.secondary) }
                        if let x = p.text, !x.isEmpty { Text(x) }
                        Enclosures(names: p.media).frame(maxHeight: 220).clipShape(.rect(cornerRadius: 12)).buttonStyle(.plain)
                        Text(when(p.t) + (p.author.map { " · \(who($0))" } ?? "")).font(.footnote).foregroundStyle(.secondary)
                        if p.type == "sos", p.mine == true, ["open", "verified"].contains(p.status) { Button(t("Done")) { Task { await model.change("pins", p.id, "done") } }.buttonStyle(.bordered) }
                    }
                }
            }
        }
        Section {
            DisclosureGroup(t("How to search safely")) {
                ForEach(["Don’t go alone, and tell someone where you are heading.", "Take a charged phone, a torch, water and a high-visibility vest.", "Look into thickets, ditches, sheds and under cars. Stop now and then, call their name, and listen.",
                         "If you find an object, don’t touch it. Photograph it, report it, and call 112.", "Only enter private land with permission.", "If you find them: call 112, stay with them, keep them warm. Don’t post photos of them."], id: \.self) { Text(t($0)).font(.subheadline) }
            }
        }
    }
    @ViewBuilder private func row(_ title: String, _ value: String) -> some View {
        if !value.isEmpty { VStack(alignment: .leading, spacing: 2) { Text(title).font(.footnote).foregroundStyle(.secondary); Text(value) } }
    }
}

struct ChatView: View {
    @Environment(Model.self) private var model
    @State private var text = ""; @FocusState private var typing: Bool
    @State private var team: Bool
    @State private var picking = false
    @State private var picked: PhotosPickerItem?
    @State private var camera = false
    @State private var muting: Message?
    /// Counts the mutes that have ended while this was open.
    @State private var ended = 0
    let goTo: (CLLocationCoordinate2D) -> Void
    init(team: Bool = false, goTo: @escaping (CLLocationCoordinate2D) -> Void) { (_team, self.goTo) = (State(initialValue: team), goTo) }
    private func say(_ body: [String: any Sendable], photo: Data? = nil) {
        var body = body
        if team && model.live?.staff == true { body["staff"] = true }
        Task { await model.send("messages", body, photo: photo) }
    }
    var body: some View {
        if let live = model.live, team ? live.staff : live.chats {
            let list = live.messages.filter { $0.staff == (team && live.staff) }
            let common = live.chats && !(team && live.staff), until = live.staff ? nil : live.muted(model.me?.id, \.chat), silent = !live.staff && (live.rules?.team == true || until != nil)
            ScrollView {
                LazyVStack(spacing: 10) {
                    ForEach(list) { m in
                        VStack(alignment: .leading, spacing: 3) {
                            if !m.mine { Text(who(m.author)).font(.footnote.bold()).foregroundStyle(m.role == nil ? Color.secondary : .accentColor) }
                            if let f = m.photo { Picture(name: f) { $0.resizable().scaledToFit() } placeholder: { ProgressView() }.frame(maxHeight: 240).clipShape(.rect(cornerRadius: 12)) }
                            if !m.text.isEmpty { Text(m.text) }
                            if let lat = m.lat, let lng = m.lng { Button(t("I am here"), systemImage: "mappin.and.ellipse") { goTo(.init(latitude: lat, longitude: lng)) }.buttonStyle(.bordered) }
                            Text(when(m.t)).font(.caption2).foregroundStyle(.secondary)
                        }
                        .padding(12).background(m.mine ? Color.accentColor.opacity(0.18) : Color.gray.opacity(0.15), in: .rect(cornerRadius: 18))
                        .contextMenu {
                            if !m.text.isEmpty { Button(t("Copy text"), systemImage: "doc.on.doc") { UIPasteboard.general.string = m.text } }
                            if common, live.staff {
                                if live.rules?.pinned?.id != m.id { Button(t("Pin"), systemImage: "pin") { Task { await model.act("POST", "rules", ["pinned": m.id]) } } }
                                if !m.mine, m.role == nil, m.user_id != nil { Button(t("Mute"), systemImage: "speaker.slash") { muting = m } }
                            }
                            if m.mine || live.staff { Button(t("Delete message"), systemImage: "trash", role: .destructive) { Task { await model.act("DELETE", "messages/\(m.id)") } } }
                        }
                        .frame(maxWidth: .infinity, alignment: m.mine ? .trailing : .leading)
                    }
                }.padding()
            }
            .defaultScrollAnchor(.bottom)
            .task(id: list.last?.id) { if let m = list.last { await model.saw(m.staff ? "staff" : "chat", until: m.t) } }
            .overlay { if list.isEmpty { Text(team ? t("Only the team can see this") : t("No messages yet")).foregroundStyle(.secondary) } }
            .safeAreaInset(edge: .top) {
                VStack(spacing: 0) {
                    if live.staff, live.chats { Picker("", selection: $team) { Text(t("Everyone")).tag(false); Text(t("Team")).tag(true) }.pickerStyle(.segmented).labelsHidden().padding(10) }
                    if common, let m = live.rules?.pinned { PinnedMessage(m: m, staff: live.staff, goTo: goTo).id(m.id) }
                }.background(.bar)
            }
            .sheet(item: $muting) { m in MuteForm(user: m.user_id ?? "", name: m.author ?? "").environment(model) }
            .task(id: until) { if let until { try? await Task.sleep(for: .milliseconds(max(0, until - nowMs()) + 500)); ended += 1 } }
            .id(ended)
            .safeAreaInset(edge: .bottom) {
                if silent { Silenced(live: live, until: until) } else { HStack {
                    Menu {
                        Button(t("Add a photo"), systemImage: "photo") { picking = true }
                        if UIImagePickerController.isSourceTypeAvailable(.camera) { Button(t("Camera"), systemImage: "camera") { camera = true } }
                        // the position is only known while the person is searching
                        if let p = model.place { Button(t("Send my location"), systemImage: "mappin.and.ellipse") { say(["lat": p.lat, "lng": p.lng]) } }
                    } label: { Image(systemName: "plus.circle").font(.title).frame(width: 40, height: 44) }.accessibilityLabel(t("Add"))
                    TextField(t("Message"), text: $text, axis: .vertical).lineLimit(1...5).padding(12).background(.quaternary, in: .rect(cornerRadius: 22)).contentShape(.rect).onTapGesture { typing = true }.focused($typing)
                    Button {
                        say(["text": text])
                        text = ""
                    } label: { Image(systemName: "arrow.up.circle.fill").font(.largeTitle) }
                        .disabled(text.trimmingCharacters(in: .whitespaces).isEmpty).accessibilityLabel(t("Send")).keyboardShortcut(.return)
                }.padding(10).background(.bar) }
            }
            .photosPicker(isPresented: $picking, selection: $picked, matching: .images)
            .onChange(of: picked) { _, item in Task { if let d = await picture(item, model) { say([:], photo: d) }; picked = nil } }
            .fullScreenCover(isPresented: $camera) { Camera { i in say([:], photo: shrink(i)) }.ignoresSafeArea() }
        } else { ContentUnavailableView(t("The team has to approve you first"), systemImage: "bubble.left") }
    }
}

/// Tells whether a folding phone is half open.
struct Hinge: ViewModifier {
    @Binding var halfOpen: Bool
    func body(content: Content) -> some View {
        if #available(iOS 27.1, *) { content.onHingeChange { _, now in halfOpen = now.hinge?.status == .partiallyOpen } } else { content }
    }
}

private let AVAILABLE = "You get a request each time, and you decide. Until you turn it off, the team sees roughly where you are, and exactly only while you are on the way. You can still search on your own."

struct Offer: View {
    @Environment(Model.self) private var model
    @Environment(\.dismiss) private var dismiss
    @State private var text = ""
    @State private var phone = ""
    @State private var ready = false
    @State private var km = 25 // 0: anywhere
    @State private var center = CLLocationCoordinate2D()
    var body: some View {
        Page(title: model.live?.offers.contains { $0.mine } == true ? t("Your offer of help") : t("Offer something")) {
            Form {
                Section { ScrollView(.horizontal, showsIndicators: false) {
                    HStack { ForEach(Kind.all.map(\.label), id: \.self) { w in
                        Button(t(w)) { if !text.contains(t(w)) { text = [text, t(w)].filter { !$0.isEmpty }.joined(separator: ", ") } }.buttonStyle(.bordered).buttonBorderShape(.capsule)
                    } }
                }.listRowBackground(Color.clear).listRowInsets(EdgeInsets()) }
                TextField(t("Dog, boat, transport, camera footage, anything"), text: $text, axis: .vertical).lineLimit(2...6)
                Section { TextField(t("Phone number"), text: $phone).keyboardType(.phonePad).textContentType(.telephoneNumber) }
                    footer: { Text(t("Only the team sees it, so they can call you. Deleted when the search ends.")) }
                Section {
                    Toggle(t("The team may send me where I am needed"), isOn: $ready.animation())
                    if ready { Picker(t("How far can you go?"), selection: $km) { ForEach([5, 10, 25, 50, 100], id: \.self) { Text(t("Within {km} km", ["km": $0])).tag($0) }; Text(t("Anywhere")).tag(0) } }
                } footer: { Text(t(AVAILABLE)) }
                if let live = model.live {
                    Section {
                        PlaceField(center: $center, live: live)
                    } footer: { Text(t("Show roughly where you are or can help.")) }
                }
                Button(t("Send")) {
                    Task {
                        var body: [String: any Sendable] = ["text": text, "phone": phone, "lat": center.latitude, "lng": center.longitude, "ready": ready]
                        if ready, km > 0 { body["km"] = km }
                        await model.send("offers", body)
                        if model.unsent == 0 { model.toast = ready ? t("Thank you! You will be asked when you are needed.") : t("Thank you! The team will contact you.") }
                        dismiss()
                        if ready, !model.pushOn, model.canPush { _ = await model.turnPush(true) } // a request has to be heard
                    }
                }.disabled(text.isEmpty || phone.isEmpty)
            }
            .onAppear {
                let old = model.live?.offers.first { $0.mine }
                ready = old?.ready == true
                if ready { km = old?.km ?? 0 }
                (text, phone) = (old?.text ?? text, old?.phone ?? model.me?.phone ?? "")
                if let c = model.live?.info { center = CLLocationCoordinate2D(latitude: old?.base_lat ?? old?.lat ?? model.position?.lat ?? c.seen_lat, longitude: old?.base_lng ?? old?.lng ?? model.position?.lng ?? c.seen_lng) }
            }
        }
    }
}

private extension View {
    /// An inset around a page does not reach the button at the bottom of that page, so this takes room of its own.
    func above(@ViewBuilder _ bar: () -> some View) -> some View { VStack(spacing: 0) { self; bar() }.background(Color(.systemGroupedBackground), ignoresSafeAreaEdges: .bottom) }
}

/// What waits for the team, decided on the spot. A tap on a line tells more.
struct Decisions: View {
    @Environment(Model.self) private var model
    let all: [Decision], report: (Pin) -> Void, need: (String) -> Void
    @State private var most = 3
    var body: some View {
        if all.isEmpty { Label(t("Nothing is waiting for you right now."), systemImage: "checkmark.circle").font(.subheadline).foregroundStyle(.secondary).frame(maxWidth: .infinity, alignment: .leading) }
        else {
            VStack(spacing: 0) {
                ForEach(all.prefix(most)) { d in
                    if d.id != all.first?.id { Divider().padding(.leading, 52) }
                    switch d {
                    case .report(let p):
                        let name = p.text.flatMap { $0.isEmpty ? nil : $0 } ?? t(PinLook.names[p.type] ?? "Other"), urgent = p.type == "sos" || p.type == "found"
                        line(PinLook.icons[p.type] ?? "mappin", urgent ? .red : Color(.violet), name, t(PinLook.names[p.type] ?? "Other") + " · " + when(p.t)) { report(p) } buttons: {
                            if !urgent {
                                small("checkmark", t("Confirm") + ": " + name) { await model.change("pins", p.id, "verified") }
                                small("xmark", t("Rule out") + ": " + name) { await model.change("pins", p.id, "rejected") }
                            }
                        }
                    case .request(let n): line("person.wave.2.fill", Color(.asked), n.text, t("Nobody has taken it yet")) { need(n.id) } buttons: {}
                    case .join(let m):
                        line("person.fill.questionmark", .accentColor, who(m.name), t("Asking to join")) {} buttons: {
                            small("checkmark", t("Let in") + ": " + who(m.name)) { await role(m, "trusted") }
                            small("xmark", t("Refuse") + ": " + who(m.name)) { await role(m, nil) }
                        }
                    }
                }
                if all.count > most { Button(t("Show all {n}", ["n": all.count])) { most += 10 }.font(.subheadline).frame(maxWidth: .infinity, minHeight: 40) }
            }.background(.quaternary, in: .rect(cornerRadius: 16))
        }
    }
    private func role(_ m: Member, _ role: String?) async { await model.act("POST", "roles", ["user_id": m.id, "role": role as (any Sendable)? ?? NSNull()]) }
    private func small(_ icon: String, _ name: String, _ go: @escaping () async -> Void) -> some View {
        Button { Task { await go() } } label: { Image(systemName: icon).font(.body.weight(.semibold)).frame(width: 44, height: 44).contentShape(.rect) }.buttonStyle(.borderless).accessibilityLabel(name)
    }
    private func line<B: View>(_ icon: String, _ tint: Color, _ title: String, _ sub: String, _ go: @escaping () -> Void, @ViewBuilder buttons: () -> B) -> some View {
        HStack(spacing: 0) {
            Button(action: go) {
                HStack(spacing: 12) {
                    Image(systemName: icon).foregroundStyle(tint).frame(width: 28).accessibilityHidden(true)
                    VStack(alignment: .leading, spacing: 1) { Text(title).font(.subheadline.weight(.semibold)).lineLimit(1); Text(sub).font(.footnote).foregroundStyle(.secondary).lineLimit(1) }
                    Spacer(minLength: 0)
                }.frame(minHeight: 52).contentShape(.rect)
            }.buttonStyle(.plain)
            buttons()
        }.padding(.leading, 12).padding(.trailing, 4)
    }
}
