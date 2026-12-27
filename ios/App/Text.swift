import Foundation

/// The English text is the key, as on the web. The translations come from shared/texts.
enum Texts {
    static let hungarian = Bundle.main.preferredLocalizations.first == "hu"
    static let locale = Locale(identifier: hungarian ? "hu_HU" : "en_GB")
}
func t(_ key: String, _ params: [String: any Sendable] = [:]) -> String {
    params.reduce(Bundle.main.localizedString(forKey: key, value: key, table: nil)) { $0.replacingOccurrences(of: "{\($1.key)}", with: "\($1.value)") }
}
func km(_ m: Double) -> String {
    m < 1000 ? "\(Int(m.rounded())) m" : "\((m / 1000).formatted(.number.precision(.fractionLength(0...1)).locale(Texts.locale))) km"
}
func when(_ ms: Double) -> String {
    let d = Date(timeIntervalSince1970: ms / 1000)
    let time = d.formatted(.dateTime.hour().minute().locale(Texts.locale))
    return Calendar.current.isDateInToday(d) ? t("today {time}", ["time": time]) : "\(d.formatted(.dateTime.month(.abbreviated).day().locale(Texts.locale))) \(time)"
}
/// Anonymous helpers arrive from the server as "Anonymous 1234".
func who(_ name: String?) -> String { (name ?? "").replacingOccurrences(of: "Anonymous ", with: t("Anonymous") + " ") }
