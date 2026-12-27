import Foundation

/// Handheld GPS units, sports watches and dog collars save their track as a GPX file.
public enum Gpx {
    public static func points(_ data: Data) -> [Fix] {
        let r = Reader(), p = XMLParser(data: data)
        p.shouldProcessNamespaces = true
        p.shouldResolveExternalEntities = false
        p.delegate = r
        p.parse()
        return r.points
    }
    private final class Reader: NSObject, XMLParserDelegate {
        var points: [Fix] = []
        private var at: (Double, Double)?, time: String?, text = ""
        private let plain = ISO8601DateFormatter(), exact = ISO8601DateFormatter()
        override init() { exact.formatOptions.insert(.withFractionalSeconds) }
        func parser(_ p: XMLParser, didStartElement name: String, namespaceURI: String?, qualifiedName: String?, attributes a: [String: String]) {
            text = ""
            if name == "trkpt", let lat = a["lat"].flatMap(Double.init), let lng = a["lon"].flatMap(Double.init) { at = (lat, lng); time = nil }
        }
        func parser(_ p: XMLParser, foundCharacters s: String) { text += s }
        func parser(_ p: XMLParser, didEndElement name: String, namespaceURI: String?, qualifiedName: String?) {
            if name == "time" { time = text.trimmingCharacters(in: .whitespacesAndNewlines) }
            guard name == "trkpt", let (lat, lng) = at else { return }
            at = nil
            guard let s = time, let d = plain.date(from: s) ?? exact.date(from: s) else { return }
            let t = (d.timeIntervalSince1970 * 1000).rounded()
            if let last = points.last, t - last.t < 3000 { return }
            points.append(Fix(lat: lat, lng: lng, acc: 10, t: t))
        }
    }
}

/// The end of a saved backup names it: only a complete download has it.
public func receipt(of zip: Data) -> String? {
    let end = String(decoding: zip.suffix(60), as: UTF8.self)
    return end.firstMatch(of: /search-together:([\w-]+)$/).map { String($0.1) }
}
