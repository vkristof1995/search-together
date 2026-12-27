import SearchCore
import SwiftUI

@main struct SearchTogetherApp: App {
    @UIApplicationDelegateAdaptor(Push.self) private var push
    @State private var model = Model()
    @Environment(\.scenePhase) private var phase

    var body: some Scene {
        WindowGroup {
            Group { if model.caseId == nil { Home() } else { Search() } }
                .environment(model)
                .environment(\.locale, Texts.locale)
                .onOpenURL { model.opened($0) }
                .onAppear { Push.opened = { [model] in model.opened($0) } }
                .sheet(item: $model.asking) { ask in Group { switch ask { case .join: Join(); case .terms: Terms()
                    case .reset(let code): NavigationStack { Secret(kind: .reset(code)) { model.asking = nil } }
                    case .register: NavigationStack { Account(register: true, note: t("Create an account first, then the invitation is used by itself.")) { model.asking = nil }.toolbar { ToolbarItem(placement: .cancellationAction) { Button(t("Cancel")) { model.asking = nil } } } } } }.environment(model) }
                .overlay(alignment: .top) { Toast().environment(model) }
                .alert(model.offer?.title ?? "", isPresented: Binding { model.offer != nil } set: { if !$0 { model.offer = nil } }, presenting: model.offer) { o in
                    Button(o.button) { model.accept(o) }
                    Button(t("Cancel"), role: .cancel) {}
                } message: { Text($0.text) }
        }
        .onChange(of: phase, initial: true) { _, now in
            if now == .active { model.active(true) }
            if now == .background { model.active(false) }
        }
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

struct Face: View {
    @Environment(Model.self) private var model
    let photo: String?, size: CGFloat
    var body: some View {
        AsyncImage(url: photo.map { model.server.url("/photos/\($0)") }) { $0.resizable().scaledToFill() } placeholder: {
            Image(systemName: "person.fill").foregroundStyle(.secondary).frame(maxWidth: .infinity, maxHeight: .infinity).background(.quaternary)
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

struct Home: View {
    @Environment(Model.self) private var model
    @State private var profile = false
    @State private var starting = false
    @State private var width = 0.0

    var body: some View {
        NavigationStack {
            List {
                if !model.online { Label(t("No internet connection"), systemImage: "wifi.slash").foregroundStyle(.secondary) }
                if let n = model.found { Label { Text(t("People found so far: {n}", ["n": n])) } icon: { Image(systemName: "heart.fill").foregroundStyle(.green) }.font(.headline) }
                Section {
                    ForEach(model.list.filter { $0.status == "active" }) { c in
                        Button { model.open(c.id) } label: {
                            HStack(spacing: 14) {
                                Face(photo: c.photo, size: 60)
                                VStack(alignment: .leading, spacing: 3) {
                                    Text(c.name + (c.age.map { ", \($0)" } ?? "")).font(.headline)
                                    Text(t("Last seen {when}", ["when": when(c.seen_at)])).font(.subheadline).foregroundStyle(.secondary)
                                    if !c.seen_place.isEmpty { Text(c.seen_place).font(.subheadline).foregroundStyle(.secondary) }
                                }
                                Spacer()
                                if c.listed == false { Text(t("Waiting for approval")).font(.footnote).foregroundStyle(.orange) }
                                if c.live > 0 { Label("\(c.live)", systemImage: "figure.walk").font(.subheadline.weight(.semibold)).foregroundStyle(.green) }
                            }.padding(.vertical, 4).contentShape(.rect)
                        }.buttonStyle(.plain)
                    }
                    Button(t("Someone is missing"), systemImage: "plus") { if model.me?.email != nil || model.me?.admin == true { starting = true } else { model.asking = .register } }
                }
                let closed = model.list.filter { $0.status != "active" && $0.deleted_t == nil }
                if !closed.isEmpty { Section(t("Closed")) { ForEach(closed) { c in Button { model.open(c.id) } label: { HStack { Text(c.name); Spacer(); Text(c.status == "found" ? t("Found") : t("Closed")).foregroundStyle(.secondary) }.contentShape(.rect) }.buttonStyle(.plain) } } }
                let gone = model.list.filter { $0.deleted_t != nil }
                if !gone.isEmpty { Section(t("Deleted, can be restored")) { ForEach(gone) { c in HStack { Text(c.name); Spacer(); Button(t("Restore")) { Task { await model.attempt { try await model.server.post("/api/cases/\(c.id)/restore") }; await model.refresh() } }.buttonStyle(.bordered) } } } }
                Section { Emergency().listRowBackground(Color.clear).listRowInsets(EdgeInsets()) }
                    footer: { Text(t("Don’t wait. This site supports the police search, it doesn’t replace it.")) }
            }
            .contentMargins(.horizontal, max(16, (width - 680) / 2), for: .scrollContent) // lines stay readable in a wide window
            .onGeometryChange(for: Double.self) { $0.size.width } action: { width = $0 }
            .overlay { if !model.loaded { ProgressView() } }
            .navigationTitle(t("Search Together"))
            .navigationBarTitleDisplayMode(width > 712 ? .inline : .large) // a large title would stand far from the centred list
            .refreshable { await model.refresh() }
            .toolbar { Button { profile = true } label: { Image(systemName: "person.crop.circle") }.accessibilityLabel(t("Profile")) }
            .sheet(isPresented: $starting) { CaseForm(old: nil).environment(model) }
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
    @State private var busy = false
    @State private var signIn = false

    var body: some View {
        NavigationStack {
            Form {
                Section {
                    if !anonymous { TextField(t("Your name"), text: $name).textContentType(.name) }
                    Toggle(t("Anonymously"), isOn: $anonymous.animation())
                }
                Section { TextField(t("Phone number"), text: $phone).textContentType(.telephoneNumber).keyboardType(.phonePad) }
                    footer: { Text(t("Only the team of this search can see it, to reach you in an emergency.")) }
                Section { Toggle(t("I accept the terms and the privacy notice"), isOn: $accepted); TermsLinks() }
                Section { Button(t("I already have an account")) { signIn = true } }
            }
            .navigationTitle(t("Join")).navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button(t("Cancel")) { dismiss() } }
                ToolbarItem(placement: .confirmationAction) {
                    Button(t("Join")) {
                        busy = true
                        Task {
                            if model.terms.isEmpty { await model.refresh() }
                            if await model.join(name: name, anonymous: anonymous, phone: phone) { if let id = model.caseId { model.open(id) }; dismiss() }
                            busy = false
                        }
                    }.disabled(busy || !accepted || (!anonymous && name.trimmingCharacters(in: .whitespaces).isEmpty))
                }
            }
            .navigationDestination(isPresented: $signIn) { Account(register: false) { dismiss() } }
            .overlay(alignment: .top) { Toast() }
        }
    }
}

struct Terms: View {
    @Environment(Model.self) private var model
    @Environment(\.dismiss) private var dismiss
    var body: some View {
        NavigationStack {
            Form {
                Section { TermsLinks() }
                Button(t("I accept the terms and the privacy notice")) { Task { if await model.acceptTerms() { dismiss() } } }
            }.navigationTitle(t("Terms and privacy")).navigationBarTitleDisplayMode(.inline)
        }.presentationDetents([.medium])
    }
}

struct Account: View {
    @Environment(Model.self) private var model
    let register: Bool
    var note: String?
    let done: () -> Void
    @State private var name = ""
    @State private var email = ""
    @State private var password = ""
    @State private var accepted = false
    var body: some View {
        let agree = register && !model.joined // who has joined already accepted them
        Form {
            if let note { Text(note) }
            if register { TextField(t("Your name"), text: $name).textContentType(.name) }
            TextField(t("E-mail"), text: $email).textContentType(.username).keyboardType(.emailAddress).textInputAutocapitalization(.never).autocorrectionDisabled()
            SecureField(t("Password"), text: $password).textContentType(register ? .newPassword : .password)
            if agree { Toggle(t("I accept the terms and the privacy notice"), isOn: $accepted); TermsLinks() }
            Button(register ? t("Register") : t("Sign in")) {
                Task {
                    var body: [String: any Sendable] = ["email": email, "password": password]
                    if register { body["name"] = name }
                    if await model.account(register ? "/api/register" : "/api/login", body) { done() }
                }
            }.disabled(email.isEmpty || password.isEmpty || (agree && !accepted))
            if register { NavigationLink(t("I already have an account")) { Account(register: false, done: done) } }
            if !register, model.mail {
                Button(t("Forgotten password")) { Task { if await model.attempt({ try await model.server.post("/api/forgot", ["email": email]) }) { model.toast = t("If this address has an account, a link is on its way. It works for an hour.") } } }.disabled(email.isEmpty)
            }
        }
        .navigationTitle(register ? t("Register") : t("Sign in"))
        .onAppear { if model.me?.anon != true { name = model.me?.name ?? "" } }
    }
}

struct Profile: View {
    @Environment(Model.self) private var model
    @Environment(\.dismiss) private var dismiss
    @State private var deleting = false
    @State private var password = ""
    var body: some View {
        NavigationStack {
            Form {
                if model.joined {
                    Section { NavigationLink { EditMe() } label: { LabeledContent(t("Your name"), value: model.me?.anon == true ? t("Anonymous") : model.me?.name ?? "") }
                        if let e = model.me?.email {
                            NavigationLink { Secret(kind: .email) } label: { LabeledContent(t("E-mail"), value: e) }
                            if model.me?.verified != true, model.mail { Button(t("Send the link again")) { Task { if await model.attempt({ try await model.server.post("/api/me/verify") }) { model.toast = t("Sent. Check your e-mail.") } } } }
                            NavigationLink(t("Change password")) { Secret(kind: .password) }
                            NavigationLink(t("Signed-in devices")) { Devices() }
                            NavigationLink(t("Use on another device")) { DeviceLink() }
                            Button(t("Sign out")) { Task { await model.signOut(); dismiss() } }
                        } }
                    if model.me?.email == nil {
                        Section { NavigationLink(t("Register")) { Account(register: true) { dismiss() } }; NavigationLink(t("Sign in")) { Account(register: false) { dismiss() } } }
                            footer: { Text(t("Without an account you can’t get this profile back.")) }
                    }
                    Section { NavigationLink(t("Notifications")) { Notifications() } }
                    if model.me?.admin == true { Section { NavigationLink(t("Operators")) { Operators() } } }
                    if model.me?.admin != true { Section { NavigationLink(t("Operator key")) { Secret(kind: .key) } } }
                    Section { FileButton(title: t("Download my data"), icon: "square.and.arrow.down", path: "/api/me/data", name: "my-data.json"); Button(t("Delete my profile"), role: .destructive) { deleting = true } }
                } else {
                    Section { Button(t("Join")) { dismiss(); model.asking = .join }; NavigationLink(t("Sign in")) { Account(register: false) { dismiss() } } }
                }
                Section {
                    PasteButton(payloadType: String.self) { list in
                        Task { @MainActor in if model.use(list.first ?? "") { dismiss() } else { model.toast = t("This is not an invitation link.") } }
                    }
                } header: { Text(t("I have an invitation")) } footer: { Text(t("Copy the link you received, then paste it here.")) }
                Section { TermsLinks() }
            }
            .navigationTitle(t("Profile")).navigationBarTitleDisplayMode(.inline)
            .toolbar { ToolbarItem(placement: .confirmationAction) { Button(t("Close")) { dismiss() } } }
            .alert(t("Delete my profile"), isPresented: $deleting) {
                if model.me?.email != nil { SecureField(t("Password"), text: $password) }
                Button(t("Delete"), role: .destructive) { Task { if await model.deleteProfile(password: password) { dismiss() } } }
                Button(t("Cancel"), role: .cancel) {}
            } message: { Text(t("This can’t be undone.")) }
            .overlay(alignment: .top) { Toast() }
        }
    }
}

extension View {
    /// Starts at half height. Not see-through: the map and the coloured buttons behind it would disturb the text.
    func halfSheet() -> some View { presentationDetents([.medium, .large]).presentationBackground(Color(.systemGroupedBackground)) }
    /// Liquid Glass where the system has it, the usual material before that.
    @ViewBuilder func glass(_ radius: CGFloat) -> some View {
        if #available(iOS 26, *) { glassEffect(.regular, in: .rect(cornerRadius: radius)) }
        else { background(.regularMaterial, in: .rect(cornerRadius: radius)).shadow(color: .black.opacity(0.15), radius: 12, y: 4) }
    }
}
