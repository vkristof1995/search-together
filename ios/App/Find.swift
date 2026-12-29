import SwiftUI
import SearchCore

/// One search over everything: people, requests, reports, tasks, zones. What is found can be opened, or shown on the map alone.
struct Find: View {
    @Environment(Model.self) private var model
    @Environment(\.dismiss) private var dismiss
    /// Shows these places on the map.
    let show: ([Found]) -> Void
    @State private var words = ""
    @State private var sort: String?
    @State private var tag: String?
    @State private var typing = true
    private static let sorts = Layers.all.filter { $0.0 != "heat" }.map { ($0.0, $0.0 == "needs" ? "Requests" : $0.1) } + [("team", "Members")]

    var body: some View {
        let live = model.live, said = (live?.find(words) { t($0) } ?? []).filter { $0.within(model.area) }
        let found = said.filter { (sort == nil || $0.sort == sort) && (tag == nil || $0.tags.contains(tag!)) }
        let placed = found.filter { $0.lat != nil }
        Page(title: t("Find")) {
            List {
                Section {
                    chips(said).listRowInsets(EdgeInsets(top: 4, leading: 0, bottom: 4, trailing: 0)).listRowBackground(Color.clear).listRowSeparator(.hidden)
                }
                if found.isEmpty { ContentUnavailableView(t("Nothing like this."), systemImage: "magnifyingglass").listRowBackground(Color.clear) }
                ForEach(Self.sorts, id: \.0) { key, name in
                    let all = found.filter { $0.sort == key }
                    if !all.isEmpty {
                        Section {
                            ForEach(sort == nil ? Array(all.prefix(4)) : all) { row($0) }
                            if sort == nil, all.count > 4 { Button(t("Show all {n}", ["n": all.count])) { (sort, tag) = (key, nil) } }
                        } header: { if sort == nil { Text("\(t(name)) · \(all.count)") } }
                    }
                }
            }
            .searchable(text: $words, isPresented: $typing, placement: .navigationBarDrawer(displayMode: .always), prompt: Text(t("Name, word, phone number")))
            .autocorrectionDisabled()
            .safeAreaInset(edge: .bottom) {
                if !placed.isEmpty, !words.isEmpty || sort != nil {
                    Button { dismiss(); show(placed) } label: { Label(t("Only these on the map ({n})", ["n": placed.count]), systemImage: "map").font(.headline).frame(maxWidth: .infinity).padding(.vertical, 6) }
                        .buttonStyle(.borderedProminent).buttonBorderShape(.capsule).padding(.horizontal, 20).padding(.bottom, 8)
                }
            }
        }
    }
    @ViewBuilder private func chips(_ said: [Found]) -> some View {
        let sorts = Dictionary(grouping: said, by: \.sort).mapValues(\.count)
        let parts = sort.map { s in (Layers.parts[s] ?? []).map { p in (p.key, p.name, said.count { $0.sort == s && $0.tags.contains(p.key) }) }.filter { $0.2 > 0 || $0.0 == tag } } ?? []
        VStack(alignment: .leading, spacing: 8) {
            line { chip(t("All"), nil, said.count, sort == nil) { (sort, tag) = (nil, nil) }
                ForEach(Self.sorts.filter { sorts[$0.0] != nil || $0.0 == sort }, id: \.0) { key, name in chip(t(name), Layers.icons[key], sorts[key] ?? 0, sort == key) { (sort, tag) = (sort == key ? nil : key, nil) } }
            }
            if parts.count > 1 { line { ForEach(parts, id: \.0) { key, name, n in chip(t(name), nil, n, tag == key) { tag = tag == key ? nil : key } } } }
        }
    }
    private func line(@ViewBuilder _ content: () -> some View) -> some View { ScrollView(.horizontal, showsIndicators: false) { HStack(spacing: 8, content: content).padding(.horizontal, 4) } }
    private func chip(_ name: String, _ icon: String?, _ n: Int, _ on: Bool, _ tap: @escaping () -> Void) -> some View {
        Button(action: tap) {
            HStack(spacing: 6) { if let icon { Image(systemName: icon).accessibilityHidden(true) }; Text(name); Text("\(n)").monospacedDigit().opacity(0.6) }
                .font(.subheadline.weight(.medium)).padding(.horizontal, 14).frame(minHeight: 38).foregroundStyle(on ? Color.white : .primary).background(on ? Color.accentColor : Color(.tertiarySystemFill), in: .capsule)
        }.buttonStyle(.plain).accessibilityAddTraits(on ? .isSelected : [])
    }
    private func row(_ x: Found) -> some View {
        Button { dismiss(); open(x) } label: {
            HStack(spacing: 12) {
                Image(systemName: icon(x)).foregroundStyle(x.calls ? Color(.red) : .accentColor).frame(width: 28).accessibilityHidden(true)
                VStack(alignment: .leading, spacing: 2) {
                    Text(x.title.isEmpty ? t("Searcher") : who(x.title)).lineLimit(2)
                    if !x.text.isEmpty { Text(x.text).font(.footnote).foregroundStyle(.secondary).lineLimit(2) }
                }
                Spacer(minLength: 0)
            }.contentShape(.rect)
        }.buttonStyle(.plain)
    }
    /// The same as on the map.
    private func icon(_ x: Found) -> String {
        let part = x.tags.first.map { String($0.drop { $0 != "." }.dropFirst()) } ?? ""
        return switch x.sort {
        case "pins": PinLook.icons[part] ?? "info"
        case "needs": SearchTogether.Kind.icon(part)
        case "zones": ZoneLook.of(part).icon
        case "offers": x.tags == ["offers:free"] ? "person.fill" : x.tags == ["offers:asked"] ? "hourglass" : x.tags == ["offers:moving"] ? "figure.run" : "phone.fill"
        default: Layers.icons[x.sort] ?? "circle"
        }
    }
    private func open(_ x: Found) {
        if x.sort == "team" { model.wish = .talk(x.id); return }
        // Among a hundred alike nobody would know which one it is.
        model.opened = x.key
        if x.lat != nil, x.sort == "people" { (model.quick, model.only) = (nil, [x.key]) }
        let area = model.live?.areas.contains { $0.id == x.id } == true
        model.wish = .about(About(kind: ["people": "walk", "pins": "pin", "needs": "need", "offers": "offer", "zones": "zone"][x.sort] ?? (area ? "area" : "task"), id: x.id))
    }
}

/// Tells that the map shows only what was found, and brings the rest back.
struct OnlyThese: View {
    @Environment(Model.self) private var model
    var body: some View {
        if let only = model.only {
            let one = only.count == 1 ? model.live?.searchers.first { only.contains($0.found.key) }?.name : nil
            Button { model.only = nil } label: { HStack(spacing: 8) { Image(systemName: "line.3.horizontal.decrease"); Text(model.quick.map { "\(t($0.name)) · \(only.count)" } ?? one.map { t("Only {name} on the map", ["name": who($0)]) } ?? t("Only {n} on the map", ["n": only.count])).lineLimit(2); Image(systemName: "xmark.circle.fill").foregroundStyle(.secondary) }.font(.subheadline.weight(.semibold)).padding(.horizontal, 16).frame(minHeight: 44) }
                .buttonStyle(.plain).glass(22).accessibilityHint(t("Show everything"))
        }
        if model.only == nil, model.me == nil, let live = model.live, live.can.join == true, live.info.status == "active" {
            Button { model.asking = .join } label: { Label(t("Join to see the searchers and reports"), systemImage: "person.badge.plus").font(.subheadline.weight(.medium)).padding(.horizontal, 16).frame(minHeight: 44).contentShape(.rect) }.buttonStyle(.plain).glass(22)
        }
        if model.area != nil {
            Button { model.area = nil } label: { HStack(spacing: 8) { Image(systemName: "viewfinder"); Text(t("Only this area")).lineLimit(1); Image(systemName: "xmark").foregroundStyle(.secondary) }.font(.subheadline.weight(.medium)).padding(.horizontal, 16).frame(minHeight: 44).contentShape(.rect) }
                .buttonStyle(.plain).glass(22).accessibilityHint(t("The whole map again"))
        }
    }
}
