import AVKit
import PhotosUI
import SwiftUI
import SearchCore

/// A picture or a video of a report, ready to be sent.
struct Enclosed: Identifiable { let id = UUID(); let data: Data, image: UIImage? }

/// Choosing pictures and videos, or taking them, with what was chosen below.
struct Enclosing: View {
    @Binding var files: [Enclosed]
    /// Videos that are being made ready. Whoever sends the report before that would lose them.
    @Binding var working: Int
    /// Nobody who found somebody should wait until a video is ready, so it is pictures only there.
    var videos = true
    static let most = 6
    @Environment(Model.self) private var model
    @State private var picked: [PhotosPickerItem] = []
    @State private var camera = false
    var body: some View {
        if files.count < Self.most {
            PhotosPicker(selection: $picked, maxSelectionCount: Self.most - files.count, matching: videos ? .any(of: [.images, .videos]) : .images) { Label(videos ? t("Add photos or videos") : t("Add a photo"), systemImage: "photo") }
                .onChange(of: picked) { _, items in if !items.isEmpty { picked = []; Task { await take(items) } } }
            if UIImagePickerController.isSourceTypeAvailable(.camera) {
                Button { camera = true } label: { Label(t("Camera"), systemImage: "camera") }
                    .fullScreenCover(isPresented: $camera) { Camera(film: videos ? { url in Task { await take(url) } } : nil) { i in if let d = shrink(i) { add(d, i) } }.ignoresSafeArea() }
            }
        }
        if working > 0 { HStack(spacing: 12) { ProgressView(); Text(t("Preparing the video…")).foregroundStyle(.secondary) } }
        if !files.isEmpty {
            ScrollView(.horizontal) {
                HStack(spacing: 8) {
                    ForEach(files) { f in
                        Group { if let i = f.image { Image(uiImage: i).resizable().scaledToFill() } else { Color.secondary.opacity(0.2) } }
                            .frame(width: 88, height: 88).clipShape(.rect(cornerRadius: 12))
                            .overlay { if isVideo(f.data) { Image(systemName: "play.fill").foregroundStyle(.white).shadow(radius: 3).accessibilityLabel(t("Video")) } }
                            .overlay(alignment: .topTrailing) {
                                Button { files.removeAll { $0.id == f.id } } label: { Image(systemName: "xmark.circle.fill").font(.title2).symbolRenderingMode(.palette).foregroundStyle(.white, .black.opacity(0.6)).padding(4).contentShape(.rect) }
                                    .buttonStyle(.plain).accessibilityLabel(t("Remove"))
                            }
                    }
                }
            }.scrollIndicators(.hidden)
        }
    }
    private func add(_ d: Data, _ i: UIImage?) { if files.count < Self.most { files.append(Enclosed(data: d, image: i)) } }
    private func take(_ items: [PhotosPickerItem]) async {
        for item in items {
            if item.supportedContentTypes.contains(where: { $0.conforms(to: .movie) }) {
                working += 1
                if let m = try? await item.loadTransferable(type: Movie.self) { await take(m.url) } else { model.toast = t("This video can’t be used") }
                working -= 1
            } else if let d = await picture(item, model) { add(d, UIImage(data: d)) }
        }
    }
    private func take(_ url: URL) async {
        working += 1
        defer { working -= 1; try? FileManager.default.removeItem(at: url) }
        let asset = AVURLAsset(url: url)
        if let l = try? await asset.load(.duration).seconds, l > 61 { model.toast = t("Only the first minute of the video is sent.") }
        guard let d = await small(asset) else { model.toast = t("This video can’t be used"); return }
        let maker = AVAssetImageGenerator(asset: asset)
        (maker.appliesPreferredTrackTransform, maker.maximumSize) = (true, CGSize(width: 300, height: 300))
        add(d, (try? await maker.image(at: .zero)).map { UIImage(cgImage: $0.image) })
    }
    /// The first minute, small enough for a weak signal, without the place and the device.
    private func small(_ asset: AVURLAsset) async -> Data? {
        guard let e = AVAssetExportSession(asset: asset, presetName: AVAssetExportPreset960x540) else { return nil }
        let to = FileManager.default.temporaryDirectory.appending(path: "\(UUID().uuidString).mp4")
        defer { try? FileManager.default.removeItem(at: to) }
        (e.outputURL, e.outputFileType, e.shouldOptimizeForNetworkUse, e.metadataItemFilter) = (to, .mp4, true, .forSharing())
        e.timeRange = CMTimeRange(start: .zero, duration: CMTime(seconds: 60, preferredTimescale: 600))
        await e.export()
        guard e.status == .completed, let d = try? Data(contentsOf: to), d.count <= 40_000_000, isVideo(d) else { return nil }
        return d
    }
}

/// The system deletes what it hands over as soon as this returns, so it is copied.
private struct Movie: Transferable {
    let url: URL
    static var transferRepresentation: some TransferRepresentation {
        FileRepresentation(importedContentType: .movie) { got in
            let to = FileManager.default.temporaryDirectory.appending(path: "\(UUID().uuidString).\(got.file.pathExtension)")
            try FileManager.default.copyItem(at: got.file, to: to)
            return Movie(url: to)
        }
    }
}

/// What came with a report: pictures, and videos that play where they are.
struct Enclosures: View {
    let names: [String]
    @Environment(Model.self) private var model
    var body: some View {
        ForEach(names, id: \.self) { f in
            if f.hasSuffix(".mp4") { Film(url: model.server.url("/photos/\(f)")) }
            else {
                Link(destination: model.server.url("/photos/\(f)")) { Picture(name: f) { $0.resizable().scaledToFit() } placeholder: { ProgressView().frame(maxWidth: .infinity, minHeight: 160) } }
                    .accessibilityLabel(t("Large photo"))
            }
        }
    }
}
private struct Film: View {
    let url: URL
    @State private var player: AVPlayer?
    var body: some View {
        VideoPlayer(player: player).frame(height: 240)
            .onAppear { if player == nil { player = AVPlayer(url: url) } }
            .onDisappear { player?.pause() }
    }
}
