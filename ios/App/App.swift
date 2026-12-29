import SearchCore
import SwiftUI

@main struct SearchTogetherApp: App {
    @UIApplicationDelegateAdaptor(Push.self) private var push
    @State private var model = Model()
    @Environment(\.scenePhase) private var phase

    var body: some Scene {
        WindowGroup {
            Group { if model.caseId == nil { Home() } else { Search().id(model.caseId) } } // nothing that was open belongs to the next search
                .environment(\.locale, Texts.locale)
                .onOpenURL { model.opened($0) }
                .onAppear { Telemetry.start(); Push.opened = { [model] in model.opened($0) } }
                .modifier(Asks(on: !model.panel && !model.covered))
                .overlay(alignment: .top) { Toast() }
                .environment(model)
        }
        .onChange(of: phase, initial: true) { _, now in
            if now == .active { model.active(true) }
            if now == .background { model.active(false) }
        }
    }
}

/// Questions that can come at any time. Asked by the view on top: the page itself, or the panel of a search.
struct Asks: ViewModifier {
    @Environment(Model.self) private var model
    let on: Bool
    private var cancel: some ToolbarContent { ToolbarItem(placement: .cancellationAction) { Button(t("Cancel")) { model.asking = nil } } }
    func body(content: Content) -> some View {
        content
            .sheet(item: Binding { on ? model.asking : nil } set: { model.asking = $0 }) { ask in Group { switch ask { case .join: Join(); case .terms: Terms()
                case .reset(let code): NavigationStack { Secret(kind: .reset(code)) { model.asking = nil } }
                case .start: NavigationStack { Account(register: true, note: t("Whoever starts a search is responsible for it, so it needs an account."), police: true) { model.asking = nil; model.starting = true }.toolbar { cancel } }
                case .signIn: NavigationStack { Account(register: false) { model.asking = nil }.toolbar { cancel } }
                case .register: NavigationStack { Account(register: true, note: t("Create an account first, then the invitation is used by itself.")) { model.asking = nil }.toolbar { cancel } } } }.environment(model) }
            .alert(model.offer?.title ?? "", isPresented: Binding { on && model.offer != nil } set: { if !$0 { model.offer = nil } }, presenting: model.offer) { o in
                Button(o.button) { model.accept(o) }
                Button(t("Cancel"), role: .cancel) {}
            } message: { Text($0.text) }
            .alert(t("Tell you when help is needed near you?"), isPresented: Binding { on && model.askingNear } set: { if !$0 { model.askingNear = false } }) {
                Button(t("Yes, within {km} km", ["km": 10])) { Task { await model.near(10) } }
                Button(t("Not now"), role: .cancel) {}
            } message: { Text(t("Your place is stored rounded to about 5 km.") + " " + t("You can change it in your profile.")) }
    }
}

struct Toast: View {
    @Environment(Model.self) private var model
    var body: some View {
        if let text = model.toast {
            Text(text).font(.subheadline.weight(.medium)).multilineTextAlignment(.center)
                .padding(.horizontal, 18).padding(.vertical, 12)
                .glass(20).padding(.horizontal, 24).padding(.top, 8)
                .onTapGesture { model.toast = nil }
                .task(id: text) {
                    AccessibilityNotification.Announcement(text).post()
                    try? await Task.sleep(for: .seconds(5))
                    if !Task.isCancelled { model.toast = nil }
                }
        }
    }
}

/// A photo from the server. What was loaded once is there without signal too.
struct Picture<Shown: View, Empty: View>: View {
    @Environment(Model.self) private var model
    let name: String?
    @ViewBuilder let shown: (Image) -> Shown
    @ViewBuilder let placeholder: () -> Empty
    @State private var image: UIImage?
    var body: some View {
        Group { if let image { shown(Image(uiImage: image)) } else { placeholder() } }
            .task(id: "\(name ?? "") \(model.online)") { // tried again when the signal is back
                guard let name else { image = nil; return }
                if let hit = pictures.object(forKey: name as NSString) { image = hit; return }
                guard let d = await model.photo(name), let i = await UIImage(data: d)?.byPreparingForDisplay(), !Task.isCancelled else { return }
                pictures.setObject(i, forKey: name as NSString); image = i
            }
    }
}
@MainActor private let pictures = { let c = NSCache<NSString, UIImage>(); c.countLimit = 40; return c }()

struct Face: View {
    let photo: String?, size: CGFloat
    var body: some View {
        Picture(name: photo) { $0.resizable().scaledToFill() } placeholder: {
            Image(systemName: "person.fill").font(.system(size: size * 0.42)).foregroundStyle(.secondary).frame(maxWidth: .infinity, maxHeight: .infinity).background(.quaternary)
        }
        .frame(width: size, height: size).clipShape(.circle).accessibilityHidden(true)
    }
}

/// The emergency number is always one tap away.
struct Emergency: View {
    var body: some View {
        Link(destination: URL(string: "tel:112")!) {
            Label(t("Call 112"), systemImage: "phone.fill").foregroundStyle(.white).font(.headline).frame(maxWidth: .infinity).padding(.vertical, 6)
        }.buttonStyle(.borderedProminent).buttonBorderShape(.capsule).tint(.red)
    }
}

/// Stays until it is sent: nobody may believe that help is on the way when it is not.
struct Unheard: View {
    @Environment(Model.self) private var model
    @State private var asking = false
    var body: some View {
        VStack(alignment: .leading, spacing: 12) {
            let text = model.stuck ? t("This could not be delivered, so nobody knows about it. Call 112!") : t("This has not been sent yet, so nobody knows about it. Call 112!")
            Text(text).font(.headline).fixedSize(horizontal: false, vertical: true)
                .task(id: text) { AccessibilityNotification.Announcement(text).post() }
            Emergency()
            if model.stuck || model.asleep != nil {
                HStack {
                    Spacer()
                    if model.stuck { Button(t("Hide")) { if model.asleep == nil { Task { await model.dismiss() } } else { asking = true } } }
                    if let who = model.asleep { Button(t("Sign in")) { model.asking = who } }
                }.buttonStyle(.bordered).buttonBorderShape(.capsule)
            }
        }
        .confirmationDialog(t("Delete it?"), isPresented: $asking, titleVisibility: .visible) { Button(t("Delete"), role: .destructive) { Task { await model.dismiss() } } } message: { Text(t("It has not been sent. It would still go if you signed in.")) }
    }
}
/// What somebody else left on this phone.
struct Left: View {
    @Environment(Model.self) private var model
    @State private var asking = false
    var body: some View {
        VStack(alignment: .leading, spacing: 10) {
            Text(t("Something here was not sent, because its sender is signed out. Sign in and it goes.")).font(.subheadline).fixedSize(horizontal: false, vertical: true)
            HStack { Spacer(); Button(t("Delete")) { asking = true }; Button(t("Sign in")) { model.asking = .signIn } }.buttonStyle(.bordered).buttonBorderShape(.capsule) // a guest can't sign in again
        }
        .confirmationDialog(t("Delete it?"), isPresented: $asking, titleVisibility: .visible) { Button(t("Delete"), role: .destructive) { Task { await model.forget() } } } message: { Text(t("It has not been sent. It would still go if its sender signed in.")) }
    }
}

struct Home: View {
    @Environment(Model.self) private var model
    @State private var profile = false
    @State private var center = false
    @State private var width = 0.0
    @State private var words = ""

    var body: some View {
        NavigationStack {
            List {
                if model.unheard { Unheard().listRowBackground(Color(.red).opacity(0.12)) }
                if model.left { Left() }
                if !model.online {
                    HStack(spacing: 14) {
                        Image(systemName: "wifi.slash").font(.title2).foregroundStyle(.orange).frame(width: 34).accessibilityHidden(true)
                        VStack(alignment: .leading, spacing: 3) { Text(t("Can’t reach the server")).font(.headline); Text(t("The app keeps trying by itself.")).font(.subheadline).foregroundStyle(.secondary); if !model.list.isEmpty { Text(t("Your phone saved this list earlier.")).font(.footnote).foregroundStyle(.secondary) }; if let why = model.trouble { Text(why).font(.footnote).foregroundStyle(.secondary) } }
                        Spacer()
                        Button(t("Try again")) { Task { await model.refresh() } }.buttonStyle(.bordered).buttonBorderShape(.capsule)
                    }.padding(.vertical, 4)
                }
                ForEach(model.way.keys.sorted(), id: \.self) { id in
                    HStack(spacing: 12) {
                        Circle().fill(Color(.blue)).frame(width: 12, height: 12).accessibilityHidden(true)
                        VStack(alignment: .leading, spacing: 2) { Text(t("On your way")).font(.headline); Text(t("The team sees where you are, also with the screen off.")).font(.footnote).foregroundStyle(.secondary) }.fixedSize(horizontal: false, vertical: true)
                        Spacer(minLength: 0)
                        Button(t("Show")) { model.open(id) }.buttonStyle(.bordered).buttonBorderShape(.capsule).fixedSize()
                    }.padding(.vertical, 4)
                }
                ForEach(model.ready.subtracting(model.way.keys).sorted(), id: \.self) { id in
                    Available(id: id, title: model.list.first { $0.id == id }.map { t("You are available in the search for {name}", ["name": $0.name]) } ?? t("You are available")).padding(.vertical, 4)
                }
                if let n = model.found { Label { Text(t("People found so far: {n}", ["n": n])) } icon: { Image(systemName: "heart.fill").foregroundStyle(.green) }.font(.headline) }
                Section {
                    if model.list.count > 10 { TextField(t("Find by name or place"), text: $words, prompt: Text(t("Find by name or place"))).autocorrectionDisabled() }
                    ForEach(model.list.filter { $0.status == "active" && says(words, $0.name, $0.seen_place) }) { c in
                        Button { model.open(c.id) } label: {
                            HStack(spacing: 14) {
                                Face(photo: c.photo, size: 72)
                                VStack(alignment: .leading, spacing: 3) {
                                    HStack { // beside the name only, so that the rest keeps the whole width
                                        Text(c.name + (c.age.map { ", \($0)" } ?? "")).font(.headline)
                                        Spacer()
                                        if c.live > 0 { Label("\(c.live)", systemImage: "figure.walk").labelStyle(.titleAndIcon).font(.subheadline.weight(.semibold)).foregroundStyle(.green).padding(.horizontal, 10).padding(.vertical, 5).background(.green.opacity(0.14), in: .capsule).fixedSize().accessibilityLabel(t("Searching") + ": \(c.live)") }
                                    }
                                    Text(t("Last seen {when}", ["when": when(c.seen_at)])).font(.subheadline).foregroundStyle(.secondary)
                                    if !c.seen_place.isEmpty { Text(c.seen_place).font(.subheadline).foregroundStyle(.secondary) }
                                    if c.listed == false { Text(t("Waiting for approval")).font(.footnote.weight(.medium)).foregroundStyle(.orange) }
                                }
                                Spacer()
                                Image(systemName: "chevron.right").font(.footnote.weight(.semibold)).foregroundStyle(.tertiary).accessibilityHidden(true)
                            }.padding(.vertical, 4).contentShape(.rect)
                        }.buttonStyle(.plain)
                    }
                    Button(t("Someone is missing"), systemImage: "plus") { if model.me?.email != nil || model.me?.admin == true { model.starting = true } else { model.asking = .start } }
                }
                let closed = model.list.filter { $0.status != "active" && $0.deleted_t == nil && says(words, $0.name) }
                if !closed.isEmpty { Section(t("Closed")) { Few(closed, 5) { c in Button { model.open(c.id) } label: { HStack { Text(c.name); Spacer(); Text(c.status == "found" ? t("Found") : t("Closed")).foregroundStyle(.secondary) }.contentShape(.rect) }.buttonStyle(.plain) } } }
                let gone = model.list.filter { $0.deleted_t != nil }
                if !gone.isEmpty { Section(t("Deleted, can be restored")) { ForEach(gone) { c in HStack { Text(c.name); Spacer(); Button(t("Restore")) { Task { await model.attempt { try await model.server.post("/api/cases/\(c.id)/restore") }; await model.refresh() } }.buttonStyle(.bordered) } } } }
                Section { AskToImprove() }
                Section { Emergency().listRowBackground(Color.clear).listRowInsets(EdgeInsets()) }
                    footer: { Text(t("Don’t wait. This site supports the police search, it doesn’t replace it.")) }
            }
            .contentMargins(.horizontal, max(16, (width - 680) / 2), for: .scrollContent) // lines stay readable in a wide window
            .onGeometryChange(for: Double.self) { $0.size.width } action: { width = $0 }
            .overlay { if !model.loaded { ProgressView() } }
            .navigationTitle(t("Search Together"))
            .navigationBarTitleDisplayMode(width > 712 ? .inline : .large) // a large title would stand far from the centred list
            .refreshable { await model.refresh() }
            .toolbar { Bell { center = true }; Button { profile = true } label: { Image(systemName: "person.crop.circle") }.accessibilityLabel(t("Profile")) }
            .sheet(isPresented: Binding { model.starting } set: { model.starting = $0 }) { CaseForm(old: nil).environment(model) }
            .sheet(isPresented: $center) { Center().environment(model) }
            .sheet(isPresented: $profile) { Profile().environment(model) }
        }
    }
}

struct TermsLinks: View {
    @Environment(Model.self) private var model
    var body: some View {
        Link(t("Terms of use"), destination: model.server.url("/terms"))
        Link(t("Privacy notice"), destination: model.server.url("/privacy"))
    }
}

struct Join: View {
    @Environment(Model.self) private var model
    @Environment(\.dismiss) private var dismiss
    @State private var name = ""
    @State private var phone = ""
    @State private var anonymous = false
    @State private var accepted = false
    @State private var signIn = false
    private var ready: Bool { accepted && (anonymous || !name.trimmingCharacters(in: .whitespaces).isEmpty) }

    var body: some View {
        NavigationStack {
            Form {
                Section { Hero(title: t("Help with the search"), text: t("No account needed. Say who you are, and you can start.")) }
                Section {
                    if !anonymous { Row(icon: "person") { TextField(t("Your name"), text: $name).textContentType(.name) } }
                    Row(icon: "eye.slash") { Toggle(t("Anonymously"), isOn: $anonymous.animation()) }
                }
                Section { Agree(accepted: $accepted) } footer: { if !ready { Text(t("Write your name or choose anonymous, and accept the terms.")) } }
                Section { Row(icon: "phone") { TextField(t("Phone number"), text: $phone).textContentType(.telephoneNumber).keyboardType(.phonePad) } }
                    footer: { Text(t("Only the team of this search can see it, to reach you in an emergency.")) }
                Section { Button(t("I already have an account")) { signIn = true }.quiet() }
            }
            .bottomBar { // above the keyboard too
                Big(label: t("Join")) {
                    if model.terms.isEmpty { await model.refresh() }
                    if await model.join(name: name, anonymous: anonymous, phone: phone) { if let id = model.caseId { model.open(id) }; dismiss() }
                }.disabled(!ready).padding(.horizontal, 20).padding(.vertical, 8)
            }
            .scrollDismissesKeyboard(.interactively).navigationBarTitleDisplayMode(.inline)
            .toolbar { ToolbarItem(placement: .cancellationAction) { Button(t("Cancel")) { dismiss() } } }
            .navigationDestination(isPresented: $signIn) { Account(register: false) { dismiss() } }
            .overlay(alignment: .top) { Toast() }
        }
    }
}

struct Agree: View {
    @Binding var accepted: Bool
    var body: some View {
        Row(icon: "checkmark.shield") { Toggle(t("I accept the terms and the privacy notice"), isOn: $accepted) }
        Group { TermsLinks() }.font(.subheadline)
    }
}

struct Terms: View {
    @Environment(Model.self) private var model
    @Environment(\.dismiss) private var dismiss
    var body: some View {
        NavigationStack {
            Form {
                Section { Hero(icon: "checkmark.shield", title: t("Terms and privacy"), text: t("They have changed. Please read them before you go on.")) }
                Section { TermsLinks() }
                Section { Big(label: t("I accept")) { if await model.acceptTerms() { dismiss() } } }
            }.navigationBarTitleDisplayMode(.inline)
        }.presentationDetents([.medium, .large])
    }
}

struct Account: View {
    @Environment(Model.self) private var model
    let register: Bool
    var note: String?
    var police = false
    let done: () -> Void
    @State private var name = ""
    @State private var email = ""
    @State private var password = ""
    @State private var accepted = false
    @State private var signIn = false
    var body: some View {
        let agree = register && !model.joined // who has joined already accepted them
        Form {
            if police { Section { Emergency().listRowBackground(Color.clear).listRowInsets(EdgeInsets()) } footer: { Text(t("Don’t wait. This site supports the police search, it doesn’t replace it.")) } }
            Section { Hero(title: register ? t("Create an account") : t("Welcome back"), text: note ?? (register ? t("With an account you can start a search and use all your devices.") : t("Sign in to go on where you left off."))) }
            Section {
                if register { Row(icon: "person") { TextField(t("Your name"), text: $name).textContentType(.name) } }
                Row(icon: "envelope") { TextField(t("E-mail"), text: $email).textContentType(.username).keyboardType(.emailAddress).textInputAutocapitalization(.never).autocorrectionDisabled() }
                Password(label: t("Password"), text: $password, new: register)
            } footer: { if register { Text(t("At least 10 characters. A few random words are easy to remember.")) } }
            if agree { Section { Agree(accepted: $accepted) } }
            Section {
                Big(label: register ? t("Register") : t("Sign in")) {
                    var body: [String: any Sendable] = ["email": email, "password": password]
                    if register { body["name"] = name }
                    if await model.account(register ? "/api/register" : "/api/login", body) { done() }
                }.disabled(email.isEmpty || password.isEmpty || (agree && !accepted))
                if register { Button(t("I already have an account")) { signIn = true }.quiet() }
                if !register, model.mail {
                    Button(t("Forgotten password")) { Task { if await model.attempt({ try await model.server.post("/api/forgot", ["email": email]) }) { model.toast = t("If this address has an account, a link is on its way. It works for an hour.") } } }.disabled(email.isEmpty).quiet()
                }
            }
        }
        .scrollDismissesKeyboard(.interactively).navigationBarTitleDisplayMode(.inline)
        .navigationDestination(isPresented: $signIn) { Account(register: false, done: done) }
        .onAppear { if model.me?.anon != true { name = model.me?.name ?? "" } }
    }
}

/// What one needs about the account itself a few times a year: signing in and out, and one's data.
struct Mine: View {
    @Environment(Model.self) private var model
    @State private var deleting = false
    @State private var password = ""
    let close: () -> Void
    var body: some View {
        Form {
            if let e = model.me?.email {
                Section {
                    NavigationLink { Secret(kind: .email) } label: { LabeledContent { Text(e).lineLimit(1).truncationMode(.middle) } label: { Entry(t("E-mail"), "envelope.fill", .blue) } }
                    NavigationLink { Secret(kind: .password) } label: { Entry(t("Change password"), "lock.fill", .gray) }
                    NavigationLink { Devices() } label: { Entry(t("Signed-in devices"), "laptopcomputer.and.iphone", .indigo) }
                    NavigationLink { DeviceLink() } label: { Entry(t("Use on another device"), "qrcode", .teal) }
                }
                Section { Button(t("Sign out")) { Task { await model.signOut(); close() } } }
            }
            Section { FileButton(title: t("Download my data"), icon: "square.and.arrow.down", path: "/api/me/data", name: "my-data.json"); Button(t("Delete my profile"), role: .destructive) { deleting = true } }
        }
        .navigationTitle(t("Account")).navigationBarTitleDisplayMode(.inline)
        .alert(t("Delete my profile"), isPresented: $deleting) {
            if model.me?.email != nil { SecureField(t("Password"), text: $password) }
            Button(t("Delete"), role: .destructive) { Task { if await model.deleteProfile(password: password) { close() } } }
            Button(t("Cancel"), role: .cancel) {}
        } message: { Text(t("This can’t be undone.")) }
    }
}

struct Profile: View {
    @Environment(Model.self) private var model
    @Environment(\.dismiss) private var dismiss
    @State private var guide = false
    var body: some View {
        NavigationStack {
            Form {
                if model.joined {
                    Section { NavigationLink { EditMe() } label: {
                        HStack(spacing: 14) {
                            Face(photo: model.me?.anon == true ? nil : model.me?.avatar, size: 60)
                            VStack(alignment: .leading, spacing: 2) { Text(model.me?.anon == true ? t("Anonymous") : model.me?.name ?? "").font(.title3.weight(.semibold)); Text(t("Edit profile")).font(.subheadline).foregroundStyle(.secondary) }
                        }.padding(.vertical, 4) } }
                    if model.me?.email != nil, model.me?.verified != true, model.mail { // until it is confirmed, a forgotten password can't be replaced
                        Section { Button(t("Send the link again")) { Task { if await model.attempt({ try await model.server.post("/api/me/verify") }) { model.toast = t("Sent. Check your e-mail.") } } } } header: { Text(t("Your e-mail address is not confirmed yet.")).textCase(nil) }
                    }
                    if model.me?.email == nil {
                        Section { NavigationLink { Account(register: true) { dismiss() } } label: { Entry(t("Create an account"), "person.badge.plus", .blue) }; NavigationLink { Account(register: false) { dismiss() } } label: { Entry(t("I already have an account"), "person.crop.circle", .gray) } }
                            footer: { Text(t("Without an account you can’t get this profile back.")) }
                    }
                    Section { NavigationLink { Notifications() } label: { Entry(t("Notifications"), "bell.fill", .red) }
                        NavigationLink { Mine { dismiss() } } label: { Entry(t("Account"), "person.crop.circle", .gray) }
                        Button { guide = true } label: { Entry(t("How it works"), "questionmark.circle.fill", .blue) }.buttonStyle(.plain)
                        if Telemetry.offered { NavigationLink { Improve() } label: { Entry(t("Help improve the app"), "waveform.path.ecg", .green) } } }
                    if model.me?.admin == true { Section { NavigationLink { Operators() } label: { Entry(t("Operators"), "person.2.fill", .purple) } } }
                } else {
                    Section { Hero(title: t("Help with the search"), text: t("No account needed. Say who you are, and you can start.")) }
                    Section { Big(label: t("Join")) { dismiss(); model.asking = .join } }
                    Section {
                        NavigationLink { Account(register: false) { dismiss() } } label: { Row(icon: "person.crop.circle") { Text(t("I already have an account")) } }
                    }
                }
                Section {
                    PasteButton(payloadType: String.self) { list in
                        Task { @MainActor in if model.use(list.first ?? "") { dismiss() } else { model.toast = t("This is not an invitation link.") } }
                    }
                } header: { Text(t("I have an invitation")) } footer: { Text(t("Copy the link you received, then paste it here.")) }
                Section { TermsLinks() }
            }
            .sheet(isPresented: $guide) { Guide(team: false) }
            .navigationTitle(t("Profile")).navigationBarTitleDisplayMode(.inline)
            .toolbar { ToolbarItem(placement: .confirmationAction) { Button(t("Close")) { dismiss() } } }
            .overlay(alignment: .top) { Toast() }
        }
    }
}

private struct HalfSheet: ViewModifier {
    @State private var detent = PresentationDetent.medium
    func body(content: Content) -> some View {
        content.scrollContentBackground(.hidden).solid(detent == .large).presentationDetents([.medium, .large], selection: $detent).presentationDragIndicator(.visible).sheetGlass()
    }
}

extension View {
    /// Starts at half height.
    func halfSheet() -> some View { modifier(HalfSheet()) }
    /// At full height a sheet is a page like any other: cards on grey.
    func solid(_ on: Bool) -> some View { background { if on { Color(.systemGroupedBackground).ignoresSafeArea() } } }
    /// A low sheet is Liquid Glass by itself since iOS 26, and turns solid at full height. Before that: the usual material.
    @ViewBuilder func sheetGlass() -> some View {
        if #available(iOS 26, *) { self } else { presentationBackground(.regularMaterial) }
    }
    /// Something that stays at the bottom; what scrolls under it fades away.
    @ViewBuilder func bottomBar(@ViewBuilder _ bar: () -> some View) -> some View {
        if #available(iOS 26, *) { safeAreaBar(edge: .bottom, content: bar) } else { safeAreaInset(edge: .bottom) { bar().frame(maxWidth: .infinity).background(.bar) } }
    }
    /// Liquid Glass where the system has it, the usual material before that.
    @ViewBuilder func glass(_ radius: CGFloat) -> some View {
        if #available(iOS 26, *) { glassEffect(.regular, in: .rect(cornerRadius: radius)) }
        else { background(.regularMaterial, in: .rect(cornerRadius: radius)).shadow(color: .black.opacity(0.15), radius: 12, y: 4) }
    }
}
