import SwiftUI

/// What the pages for joining and signing in are built from.

/// The top of a page: a picture, what the page is, and why it is there.
struct Hero: View {
    var icon: String?
    let title: String, text: String
    var body: some View {
        VStack(spacing: 12) {
            Group {
                if let icon { Image(systemName: icon).font(.system(size: 34, weight: .medium)).foregroundStyle(.white).frame(width: 76, height: 76).background(Color.accentColor.gradient) }
                else { Image("Logo").resizable().frame(width: 76, height: 76) }
            }.clipShape(.rect(cornerRadius: 18, style: .continuous)).accessibilityHidden(true)
            Text(title).font(.title.bold()).accessibilityAddTraits(.isHeader)
            Text(text).font(.subheadline).foregroundStyle(.secondary)
        }
        .multilineTextAlignment(.center).padding(.horizontal, 8).frame(maxWidth: .infinity).padding(.top, 8).padding(.bottom, 4)
        .listRowBackground(Color.clear).listRowInsets(EdgeInsets()).listRowSeparator(.hidden)
    }
}

/// A row of a form with a small picture in front, so that the fields can be told apart at a glance.
struct Row<Content: View>: View {
    let icon: String
    @ViewBuilder var content: Content
    var body: some View {
        HStack(spacing: 14) {
            Image(systemName: icon).foregroundStyle(.secondary).frame(width: 24).accessibilityHidden(true)
            content
        }.frame(minHeight: 34)
    }
}

/// A row that opens a page, with a coloured picture like in the Settings of the phone.
struct Entry: View {
    let label: String, icon: String, color: Color, hint: String
    init(_ label: String, _ icon: String, _ color: Color, hint: String = "") { (self.label, self.icon, self.color, self.hint) = (label, icon, color, hint) }
    var body: some View {
        HStack(spacing: 14) {
            Image(systemName: icon).font(.system(size: 15, weight: .medium)).foregroundStyle(.white).frame(width: 30, height: 30).background(color.gradient, in: .rect(cornerRadius: 8, style: .continuous)).accessibilityHidden(true)
            VStack(alignment: .leading, spacing: 2) { Text(label); if !hint.isEmpty { Text(hint).font(.footnote).foregroundStyle(.secondary) } }
        }.contentShape(.rect)
    }
}

/// A password that can be looked at while typing.
struct Password: View {
    let label: String
    @Binding var text: String
    var new = false
    @State private var shown = false
    var body: some View {
        Row(icon: "lock") {
            Group { if shown { TextField(label, text: $text) } else { SecureField(label, text: $text) } }
                .textContentType(new ? .newPassword : .password).textInputAutocapitalization(.never).autocorrectionDisabled()
            Button { shown.toggle() } label: { Image(systemName: shown ? "eye.slash" : "eye").foregroundStyle(.secondary).frame(width: 34, height: 34).contentShape(.rect) }
                .buttonStyle(.plain).accessibilityLabel(shown ? t("Hide password") : t("Show password"))
        }
    }
}

/// The one thing to do on a page. It turns while the server is working.
struct Big: View {
    let label: String
    let action: () async -> Void
    @State private var busy = false
    var body: some View {
        Button { busy = true; Task { await action(); busy = false } } label: {
            ZStack { Text(label).opacity(busy ? 0 : 1); if busy { ProgressView() } }.font(.headline).frame(maxWidth: .infinity).padding(.vertical, 6)
        }
        .buttonStyle(.borderedProminent).buttonBorderShape(.capsule).controlSize(.large).disabled(busy)
        .listRowBackground(Color.clear).listRowInsets(EdgeInsets()).listRowSeparator(.hidden)
    }
}

extension View {
    /// A less important choice under the big button.
    func quiet() -> some View { font(.subheadline.weight(.medium)).frame(maxWidth: .infinity).listRowBackground(Color.clear).listRowSeparator(.hidden) }
}
