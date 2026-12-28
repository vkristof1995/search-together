import SearchCore
import SwiftUI

/// What one has to know about the missing person. The list comes from the server, so a new chip needs no new app.
extension Model {
    func traitName(_ id: String) -> String { id.hasPrefix("own:") ? String(id.dropFirst(4)) : t(traits.first { $0.id == id }?.label ?? id) }
}

/// Chips, one after the other, in as many lines as they need.
struct Chips: Layout {
    var gap = 8.0
    private func lines(_ width: Double, _ views: Subviews) -> [(x: Double, y: Double, size: CGSize)] {
        var x = 0.0, y = 0.0, tall = 0.0
        return views.map { v in
            var s = v.sizeThatFits(.unspecified)
            if s.width > width { s = v.sizeThatFits(.init(width: width, height: nil)) }
            if x > 0, x + s.width > width { (x, y, tall) = (0, y + tall + gap, 0) }
            defer { x += s.width + gap; tall = max(tall, s.height) }
            return (x, y, s)
        }
    }
    func sizeThatFits(proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) -> CGSize {
        let all = lines(proposal.width ?? 320, subviews)
        return CGSize(width: proposal.width ?? all.map { $0.x + $0.size.width }.max() ?? 0, height: all.map { $0.y + $0.size.height }.max() ?? 0)
    }
    func placeSubviews(in bounds: CGRect, proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) {
        for (v, at) in zip(subviews, lines(bounds.width, subviews)) { v.place(at: CGPoint(x: bounds.minX + at.x, y: bounds.minY + at.y), proposal: ProposedViewSize(at.size)) }
    }
}
struct Bubble: View {
    let text: String
    var tint = Color(.tertiarySystemFill), ink = Color.primary
    var body: some View { Text(text).font(.subheadline).padding(.horizontal, 12).padding(.vertical, 7).background(tint, in: .capsule).foregroundStyle(ink) }
}

/// Nobody may miss this: it stands over everything else in the panel, and again on the page.
struct DangerCard: View {
    @Environment(Model.self) private var model
    let live: Live
    var short = false
    var body: some View {
        let c = live.info
        if c.danger == true, c.status == "active" {
            VStack(alignment: .leading, spacing: 8) {
                Label(t("This person may be dangerous."), systemImage: "exclamationmark.triangle.fill").font(.headline)
                Text(c.hold == true ? t("Nobody should go out to search now. If you see them, keep away, and tell the team from where.") : t("Do not approach. Call 112."))
                if !short {
                    if let r = c.risk {
                        Chips { ForEach(r.is, id: \.self) { Bubble(text: model.traitName($0), tint: .white, ink: .black) } }
                        Text(t("Who says so") + ": " + t(model.sources.first { $0.id == r.by }?.label ?? r.by)).font(.footnote)
                    }
                    Emergency()
                }
            }
            .frame(maxWidth: .infinity, alignment: .leading).padding(14).foregroundStyle(.white).background(Color(red: 0.7, green: 0, blue: 0.1), in: .rect(cornerRadius: 18))
        }
    }
}
/// What a searcher should do, never why.
struct TellList: View {
    let tell: [String]
    var body: some View {
        VStack(alignment: .leading, spacing: 6) {
            Text(t("What to look out for")).font(.footnote).foregroundStyle(.secondary)
            ForEach(tell, id: \.self) { x in HStack(alignment: .firstTextBaseline, spacing: 8) { Image(systemName: "eye").font(.footnote).foregroundStyle(.secondary).accessibilityHidden(true); Text(t(x)) } }
        }
    }
}

/// The part of the form where they are chosen.
struct TraitFields: View {
    @Environment(Model.self) private var model
    @Binding var traits: [String]
    @Binding var risk: Risk
    let admin: Bool
    @Binding var own: String
    var body: some View {
        if !model.traits.isEmpty {
            Section {
                group(t("Condition"), model.traits.filter { $0.group == "state" }.map(\.id), $traits, .accentColor)
                group(t("How they may behave"), model.traits.filter { $0.group == "ways" }.map(\.id) + traits.filter { $0.hasPrefix("own:") }, $traits, .accentColor)
                HStack { TextField(t("Add your own"), text: $own).onSubmit(add); Button(t("Add your own"), systemImage: "plus.circle.fill", action: add).labelStyle(.iconOnly).buttonStyle(.borderless).disabled(own.trimmingCharacters(in: .whitespaces).isEmpty) }
            } header: { Text(t("What one has to know about them")) } footer: { Text(t("Seen by the same people as “Health”. Searchers are only told what to do, not why.")) }
            if admin {
                Section {
                    group(nil, model.traits.filter { $0.group == "danger" }.map(\.id), $risk.is, Color(red: 0.7, green: 0, blue: 0.1))
                    if !risk.is.isEmpty {
                        Picker(t("Who says so"), selection: $risk.by) { ForEach(model.sources) { Text(t($0.label)).tag($0.id) } }
                        Toggle(isOn: $risk.out) { Text(t("Volunteers may still go out")); Text(t("Only if the police agreed. Otherwise nobody can start searching, and those who are out are called back.")) }
                    }
                } header: { Text(t("Danger to others")) } footer: { Text(t("Call 112 first: this is a matter for the police. Everybody sees that they may be dangerous, but only the team sees why.")) }
            }
        }
    }
    private func add() { traits = Risk.with(own, traits); own = "" }
    private func group(_ title: String?, _ ids: [String], _ on: Binding<[String]>, _ tint: Color) -> some View {
        VStack(alignment: .leading, spacing: 8) {
            if let title { Text(title).font(.footnote).foregroundStyle(.secondary) }
            Chips {
                ForEach(ids, id: \.self) { id in
                    let picked = on.wrappedValue.contains(id)
                    Button { if picked { on.wrappedValue.removeAll { $0 == id } } else { on.wrappedValue.append(id) } } label: { Bubble(text: model.traitName(id), tint: picked ? tint : Color(.tertiarySystemFill), ink: picked ? .white : .primary) }
                        .buttonStyle(.plain).accessibilityAddTraits(picked ? .isSelected : [])
                }
            }
        }.padding(.vertical, 4)
    }
}
