import Foundation
import Observation

/// The dark colours HK shares with Tillroll, Chords and Flightdown, set on Usage's Teenage Engineering card, as
/// the script in the web app's `index.html` reads them. The ones this Mac kept show at once; the latest are read when
/// the app starts and when the panel opens. A colour not set there stays as it is here, and light mode never changes.
@MainActor
@Observable
final class Theme {
    static let shared = Theme()

    private(set) var page: UInt32 = 0
    private(set) var key: UInt32 = 0
    private(set) var line: UInt32 = 0
    private(set) var ink: UInt32 = 0
    private(set) var muted: UInt32 = 0
    private(set) var orange: UInt32 = 0
    private(set) var digit: UInt32 = 0
    private(set) var blue: UInt32 = 0

    private static let address = URL(string: "https://usage.vumble.dev/api/summary?theme")!
    private static let keptKey = "theme"
    @ObservationIgnored private var readAt = Date.distantPast

    private init() {
        show(UserDefaults.standard.dictionary(forKey: Self.keptKey) as? [String: String] ?? [:])
    }

    /// Offline, or with an answer that is not a theme, the colours stay as they are.
    func read() async {
        guard Date().timeIntervalSince(readAt) > 2 else { return }

        readAt = Date()

        guard let (data, response) = try? await URLSession.shared.data(from: Self.address),
            (response as? HTTPURLResponse)?.statusCode == 200,
            let colors = try? JSONDecoder().decode([String: String].self, from: data)
        else { return }

        show(colors)
        UserDefaults.standard.set(colors, forKey: Self.keptKey)
    }

    private func show(_ colors: [String: String]) {
        let color = { (name: String, own: UInt32) in colors[name].flatMap(Self.value) ?? own }
        page = color("page", 0x0B0B0C)
        key = color("key", 0x2B2B2E)
        line = color("line", 0x2F2F32)
        ink = color("ink", 0xF3F3F0)
        muted = color("muted", 0xA6A7A9)
        orange = color("orange", 0xFF4B12)
        digit = color("digit", 0xFF2217)
        blue = color("blue", 0x2A55B4)
    }

    /// "#rrggbb", as the card saves it.
    private static func value(_ text: String) -> UInt32? {
        text.wholeMatch(of: /#([0-9a-f]{6})/).flatMap { UInt32($0.1, radix: 16) }
    }
}

extension UInt32 {
    /// This colour with some white or black in it, like CSS's `color-mix`: 0.09 is 9%.
    func mixed(with other: UInt32, _ share: Double) -> UInt32 {
        [16, 8, 0].reduce(UInt32(0)) { result, shift in
            let own = Double((self >> UInt32(shift)) & 0xFF)
            let added = Double((other >> UInt32(shift)) & 0xFF)

            return result | UInt32((own + (added - own) * share).rounded()) << UInt32(shift)
        }
    }

    func lighter(_ share: Double) -> UInt32 { mixed(with: 0xFFFFFF, share) }
    func darker(_ share: Double) -> UInt32 { mixed(with: 0x000000, share) }
}
