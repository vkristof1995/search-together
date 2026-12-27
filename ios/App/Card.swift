import SearchCore
import SwiftUI

/// The picture that appears when the link of a search is shared. It only ever gets public data.
private struct Card: View {
    let info: Public, photo: UIImage?
    struct Public: Decodable { let name: String, age: Int?, photo: String?, clothing: String?, seen_at: Double?, seen_place: String? }
    struct Answer: Decodable { let `case`: Public }
    var body: some View {
        VStack(spacing: 0) {
            HStack(spacing: 0) {
                if let photo { Image(uiImage: photo).resizable().scaledToFill().frame(width: 470, height: 520, alignment: .top).clipped() }
                VStack(alignment: .leading, spacing: 10) {
                    Text(t("MISSING")).font(.system(size: 34, weight: .heavy)).foregroundStyle(.white).padding(.horizontal, 20).padding(.vertical, 8).background(Color(red: 0.84, green: 0, blue: 0.13), in: .capsule)
                    Text(info.name + (info.age.map { ", \($0)" } ?? "")).font(.system(size: 72, weight: .heavy)).lineLimit(2).minimumScaleFactor(0.55)
                    let day = info.seen_at.map { Date(timeIntervalSince1970: $0 / 1000).formatted(.dateTime.month(.wide).day()) }
                    fact("Last seen", [day, info.seen_place].compactMap { $0 }.filter { !$0.isEmpty }.joined(separator: ", "))
                    fact("Clothing", info.clothing ?? "")
                    Spacer(minLength: 0)
                }.padding(.top, 40).padding(.horizontal, 50).frame(maxWidth: .infinity, alignment: .leading)
            }.frame(height: 520)
            HStack { Text(t("Seen them? Call 112")).font(.system(size: 42, weight: .heavy)); Spacer(); Text(t("Help search")).font(.system(size: 28, weight: .medium)) }
                .foregroundStyle(.white).padding(.horizontal, 50).frame(height: 110).background(Color(white: 0.12))
        }
        .foregroundStyle(Color(white: 0.12)).background(.white).frame(width: 1200, height: 630).environment(\.colorScheme, .light).environment(\.dynamicTypeSize, .large)
    }
    @ViewBuilder private func fact(_ label: String, _ value: String) -> some View {
        if !value.isEmpty { Text(t(label)).font(.system(size: 24, weight: .medium)).foregroundStyle(Color(white: 0.4)); Text(value).font(.system(size: 32, weight: .semibold)).lineLimit(2) }
    }
}

extension Model {
    /// Makes the preview picture again when the server has dropped the old one. Nobody has to know when it fails.
    func drawCard() async {
        guard let l = live, l.staff, l.info.status == "active", l.info.card == nil else { return }
        do {
            let info = (try await server.get("/api/cases/\(l.info.id)/public") as Card.Answer).case
            var photo: UIImage?
            if let p = info.photo { photo = UIImage(data: try await server.send("GET", "/photos/\(p)", nil)) }
            let r = ImageRenderer(content: Card(info: info, photo: photo))
            r.scale = 1
            guard let d = r.uiImage?.jpegData(compressionQuality: 0.9) else { return }
            try await server.post("/api/cases/\(l.info.id)/card", ["photo": await upload(d)])
        } catch {}
    }
}
