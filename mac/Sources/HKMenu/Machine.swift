import AppKit
import SwiftUI

/// The look: a machine, after Teenage Engineering's EP/BC-1 CD player, like the web app and Chords. A cast grey case with a
/// fine grain, the cover as a disc lying open on it, square keys in black sockets (grey, black, blue for play), a knob in
/// a dish, red digits in small black windows, a black screen for the lyrics, and orange for what is on. Text is thin
/// Helvetica, lowercase on keys and titles but for names; small squared capitals are only for the labels over a reading.
/// The rules: papyrus/design/teenage-engineering.md. In dark mode, the case, the keys, the lines, the text, orange and the
/// digits are the shared theme's, and a shade that goes with one of them is mixed from it.
@MainActor
enum Machine {
    private static var theme: Theme { .shared }

    /// The case in dark mode: the shared page colour, a little lighter, so the panel stands out from the desktop.
    private static var caseColor: UInt32 { theme.page.lighter(0.035) }

    static var page: Color { pair(0xA3A3A1, caseColor) }
    static var panel: Color { pair(0xB1B1AF, caseColor.lighter(0.045)) }
    static var ink: Color { pair(0x111212, theme.ink) }
    static var muted: Color { pair(0x383836, theme.muted) }
    static var line: Color { pair(0x828280, theme.line) }
    static var edge: Color { pair(0x8A8A88, theme.key.lighter(0.07)) }
    static let ledOff = pair(0x7A7A79, 0x66666B)
    static var well: Color { pair(0xC4C4C2, caseColor.lighter(0.055)) }
    /// The light that catches a lower edge cut in the case.
    static var shine: Color { pair(0xCACAC9, caseColor.lighter(0.13)) }
    static let socket = pair(0x0B0B0C, 0x000000)
    /// What is cut round in the case, lit from the top left.
    static var dish: [Color] { [pair(0x787876, 0x060607), pair(0xB6B6B4, theme.key)] }
    /// The black block behind the disc.
    static let reader = [pair(0x2A2A2C, 0x343437), pair(0x060607, 0x1B1B1D)]
    /// A ring's face, and the part of a ring, a knob's marks or a row of bars that is not lit.
    static var face: Color { pair(0xC9C9C7, theme.key.lighter(0.04)) }
    static var rest: Color { pair(0x82827F, theme.key.lighter(0.15)) }
    static let screenEdge = pair(0x6F6F6D, 0x39393C)
    static var orange: Color { pair(0xFF4B12, theme.orange) }
    static var digit: Color { pair(0xFF2217, theme.digit) }
    /// A grey or orange key's cap, from its lit corner to the other, and the light on its upper edge.
    static var greyCap: [Color] { [pair(0xCDCDCB, theme.key.lighter(0.09)), pair(0xB4B4B2, theme.key)] }
    static var orangeCap: [Color] {
        [pair(0xFF6A30, theme.orange.lighter(0.17)), pair(0xE84308, theme.orange.darker(0.09))]
    }
    static var blueCap: [Color] {
        [pair(0x2A55B4, theme.blue), pair(0x19336C, theme.blue.darker(0.4))]
    }
    static var greyGloss: Color { pair(0xE4E4E3, theme.key.lighter(0.22)) }
    /// The window of the red digits: true black, with a thin rim, or the dark case would swallow it.
    static let window = Color.black
    static let windowRim = Color.white.opacity(0.09)

    /// The lyrics' screen is black in both modes.
    static let screen = Color(rgb: 0x050505)
    static let onScreen = Color.white
    static let mutedOnScreen = Color(rgb: 0x8F9092)
    static var orangeOnScreen: Color { pair(0xFF6A3D, theme.orange.lighter(0.17)) }

    nonisolated static func pair(_ light: UInt32, _ dark: UInt32) -> Color {
        Color(
            nsColor: NSColor(name: nil) { appearance in
                let isDark = appearance.bestMatch(from: [.aqua, .darkAqua]) == .darkAqua

                return NSColor(Color(rgb: isDark ? dark : light))
            })
    }

    /// The casting's grain: a tile of faint black and white specks, the same at each start.
    static let grain: NSImage = {
        let side = 160
        let bitmap = NSBitmapImageRep(
            bitmapDataPlanes: nil, pixelsWide: side, pixelsHigh: side, bitsPerSample: 8, samplesPerPixel: 4,
            hasAlpha: true, isPlanar: false, colorSpaceName: .deviceRGB, bytesPerRow: side * 4, bitsPerPixel: 32)
        var seed: UInt32 = 7

        if let bytes = bitmap?.bitmapData {
            for pixel in 0..<(side * side) {
                seed = seed &* 1_664_525 &+ 1_013_904_223
                let alpha = UInt8((seed >> 24) % 20)
                let isWhite = (seed >> 16) & 1 == 1
                for channel in 0..<3 { bytes[pixel * 4 + channel] = isWhite ? alpha : 0 }
                bytes[pixel * 4 + 3] = alpha
            }
        }

        let image = NSImage(size: NSSize(width: side / 2, height: side / 2))
        if let bitmap { image.addRepresentation(bitmap) }

        return image
    }()
}

/// The case itself: the cast grey and its grain, or plain soft black.
struct Casting: View {
    @Environment(\.colorScheme) private var colorScheme

    var body: some View {
        Machine.page.overlay {
            if colorScheme == .light { Image(nsImage: Machine.grain).resizable(resizingMode: .tile) }
        }
    }
}

extension Color {
    init(rgb: UInt32) {
        self.init(
            red: Double((rgb >> 16) & 0xFF) / 255, green: Double((rgb >> 8) & 0xFF) / 255,
            blue: Double(rgb & 0xFF) / 255)
    }

    /// A colour from "#rrggbb", as the agent sends a light's colour; grey when the text is not one.
    init(hex: String) {
        let digits = hex.trimmingCharacters(in: CharacterSet(charactersIn: "#"))

        guard digits.count == 6, let value = UInt32(digits, radix: 16) else {
            self = .gray
            return
        }

        self.init(rgb: value)
    }
}

extension Font {
    /// Helvetica Neue, for everything but the printed labels: thin when large, never below 18.
    static func words(_ size: CGFloat) -> Font {
        .custom(size >= 18 ? "HelveticaNeue-Light" : "HelveticaNeue", fixedSize: size)
    }

    /// Saira, squared and even like the machine's own lettering, from the app's own files: a Mac does not have it.
    /// Letters it lacks come from its second file, then from the system.
    fileprivate static func print(_ size: CGFloat) -> Font {
        let name = "SairaRoman-Medium"

        guard let latin = faces.first?[name] else { return .system(size: size) }

        let others = faces.dropFirst().compactMap { $0[name] }
        let face = CTFontDescriptorCreateCopyWithAttributes(
            latin, [kCTFontCascadeListAttribute: others] as CFDictionary)

        return Font(CTFontCreateWithFontDescriptor(face, size, nil))
    }

    /// The faces of each font file, by name.
    private nonisolated(unsafe) static let faces: [[String: CTFontDescriptor]] = ["saira-latin", "saira-latin-ext"]
        .compactMap { file in
            guard let url = Bundle.main.url(forResource: "\(file)-wght-normal", withExtension: "woff2"),
                let found = CTFontManagerCreateFontDescriptorsFromURL(url as CFURL) as? [CTFontDescriptor]
            else { return nil }

            return Dictionary(
                found.compactMap { face in
                    (CTFontDescriptorCopyAttribute(face, kCTFontNameAttribute) as? String).map { ($0, face) }
                }, uniquingKeysWith: { first, _ in first })
        }
}

// MARK: Keys

/// A square key: a plastic cap standing in a black socket. It goes down while pressed or on.
struct KeyStyle: ButtonStyle {
    /// Blue is for the one that does the job (play, save), orange for what is on and for switching off.
    @MainActor
    enum Plastic {
        case grey, black, blue, orange

        var colors: [Color] {
            switch self {
            case .grey: Machine.greyCap
            case .black: [Color(rgb: 0x343436), Color(rgb: 0x1C1C1D)]
            case .blue: Machine.blueCap
            case .orange: Machine.orangeCap
            }
        }

        var print: Color {
            switch self {
            case .grey: Machine.ink
            case .black, .blue: Color(rgb: 0xF4F4F2)
            case .orange: Color(rgb: 0x111212)
            }
        }

        /// The light on the cap's upper edge.
        var gloss: Color { self == .grey ? Machine.greyGloss : .white.opacity(0.25) }
    }

    var plastic = Plastic.grey
    var isOn = false
    var height: CGFloat = 30
    /// Takes all the width it is given.
    var isWide = false
    @Environment(\.isEnabled) private var isEnabled

    func makeBody(configuration: Configuration) -> some View {
        let cap = RoundedRectangle(cornerRadius: 5, style: .continuous)
        let isDown = isOn || configuration.isPressed

        configuration.label
            .font(.words(13))
            .lineLimit(1)
            .foregroundStyle(plastic.print.opacity(isEnabled ? 1 : 0.45))
            .padding(.horizontal, isWide ? 3 : 8)
            .frame(minWidth: height, maxWidth: isWide ? .infinity : nil, minHeight: height, maxHeight: height)
            .background {
                cap.fill(
                    LinearGradient(colors: plastic.colors, startPoint: .topLeading, endPoint: .bottomTrailing)
                        .shadow(.inner(color: .black.opacity(isDown ? 0.5 : 0), radius: 2, y: 1.5))
                )
                .overlay {
                    cap.strokeBorder(
                        LinearGradient(
                            colors: [isDown ? .black.opacity(0.2) : plastic.gloss, .black.opacity(0.22)],
                            startPoint: .top, endPoint: .bottom), lineWidth: 1)
                }
                .opacity(isEnabled ? 1 : 0.75)
                .padding(isDown ? 2.5 : 1.5)
                .background { Socket() }
            }
            .contentShape(Rectangle())
    }
}

/// The square hole a key stands in, its lower edge catching the light.
private struct Socket: View {
    var body: some View {
        RoundedRectangle(cornerRadius: 3)
            .fill(Machine.socket)
            .background { RoundedRectangle(cornerRadius: 3).fill(Machine.shine).offset(y: 1) }
    }
}

extension View {
    /// A label printed on the case: small squared capitals.
    func printed(_ size: CGFloat = 9) -> some View { font(.print(size)).textCase(.uppercase) }

    /// A tooltip in plain letters: `help` would print it in lowercase, like the words on the keys.
    func tip(_ text: String) -> some View { modifier(Tip(text: text)) }
}

private struct Tip: ViewModifier {
    let text: String
    @Environment(\.textCase) private var textCase

    func body(content: Content) -> some View {
        content.textCase(textCase).help(text).textCase(nil)
    }
}

/// Words printed on the case that can be clicked.
struct PrintStyle: ButtonStyle {
    func makeBody(configuration: Configuration) -> some View {
        configuration.label
            .opacity(configuration.isPressed ? 0.6 : 1)
            .contentShape(Rectangle())
    }
}

/// A small black window cut in the case, for red digits and bars.
struct BlackWindow: ViewModifier {
    func body(content: Content) -> some View {
        content.background {
            Rectangle()
                .fill(Machine.window)
                .overlay { Rectangle().stroke(Machine.windowRim, lineWidth: 1).padding(-0.5) }
                .background { Rectangle().fill(Machine.shine).offset(y: 1) }
        }
    }
}

/// A round hollow cut in the case, lit from the top left.
struct Dish: View {
    var body: some View {
        Circle()
            .fill(
                LinearGradient(colors: Machine.dish, startPoint: .topLeading, endPoint: .bottomTrailing)
                    .shadow(.inner(color: .black.opacity(0.35), radius: 2, x: 1, y: 2))
            )
            .background { Circle().fill(Machine.shine).offset(y: 1) }
    }
}

/// A key's small light: orange when on.
struct Led: View {
    let isOn: Bool

    var body: some View {
        Circle()
            .fill(isOn ? Machine.orange : Machine.ledOff)
            .frame(width: 5, height: 5)
            .shadow(color: isOn ? Machine.orange : .clear, radius: 3)
    }
}

/// A key around an icon, with its name printed under it when it has one.
struct IconKey: View {
    let symbol: String
    let help: String
    var word: String?
    var plastic = KeyStyle.Plastic.grey
    var isOn = false
    var tint: Color?
    var height: CGFloat = 28
    var isWide = false
    let action: () -> Void
    @Environment(\.isEnabled) private var isEnabled

    var body: some View {
        Button(action: action) {
            KeyFace(symbol: symbol, word: word, size: height > 40 && word == nil ? 16 : 12)
                .foregroundStyle((tint ?? plastic.print).opacity(isEnabled ? 1 : 0.45))
        }
        .buttonStyle(KeyStyle(plastic: plastic, isOn: isOn, height: height, isWide: isWide))
        .tip(help)
        .accessibilityLabel(help)
    }
}

/// What is printed on a key: an icon, and a small word under it.
struct KeyFace: View {
    let symbol: String
    var word: String?
    var size: CGFloat = 12

    var body: some View {
        VStack(spacing: 4) {
            Image(systemName: symbol).font(.system(size: size)).frame(height: size + 2)
            if let word { Text(word).font(.words(11)) }
        }
    }
}

// MARK: Readings

/// Red seven-bar digits, the bars that are off showing faintly. For counts and times, on black only.
struct Digits: View {
    /// Digits, spaces (a place left unlit) and colons.
    let text: String
    var height: CGFloat = 17

    /// A digit is drawn 12 by 20, and the next one starts 16.5 further; a colon takes 5.
    private static let top: CGFloat = 1
    private static let boxHeight: CGFloat = 22
    private static let lit: [Character: String] = [
        "0": "abcdef", "1": "bc", "2": "abdeg", "3": "abcdg", "4": "bcfg", "5": "acdfg", "6": "acdefg", "7": "abc",
        "8": "abcdefg", "9": "abcdfg",
    ]
    private static let bars: [(name: Character, path: Path)] = [
        ("a", across(1.6)), ("b", down(10.4, 2.1)), ("c", down(10.4, 10.5)), ("d", across(18.4)),
        ("e", down(1.6, 10.5)), ("f", down(1.6, 2.1)), ("g", across(10)),
    ]

    private static func across(_ middle: CGFloat) -> Path {
        shape([
            (2.1, middle), (3.3, middle - 1.15), (8.7, middle - 1.15), (9.9, middle), (8.7, middle + 1.15),
            (3.3, middle + 1.15),
        ])
    }

    private static func down(_ middle: CGFloat, _ from: CGFloat) -> Path {
        shape([
            (middle, from), (middle + 1.15, from + 1.2), (middle + 1.15, from + 6.2), (middle, from + 7.4),
            (middle - 1.15, from + 6.2), (middle - 1.15, from + 1.2),
        ])
    }

    private static func shape(_ points: [(CGFloat, CGFloat)]) -> Path {
        Path { path in
            path.addLines(points.map { CGPoint(x: $0.0, y: $0.1) })
            path.closeSubpath()
        }
    }

    private static func step(_ character: Character) -> CGFloat { character == ":" ? 5 : 16.5 }

    var body: some View {
        let width = text.reduce(0) { $0 + Self.step($1) }
        let scale = height / Self.boxHeight
        let red = Machine.digit

        Canvas { context, _ in
            context.scaleBy(x: scale, y: scale)
            context.translateBy(x: 0, y: Self.top)

            for character in text {
                if character == ":" {
                    for middle in [6.5, 13.5] {
                        let dot = CGRect(x: -0.4, y: middle - 1.4, width: 2.8, height: 2.8)
                        context.fill(Path(ellipseIn: dot), with: .color(red))
                    }
                } else {
                    for bar in Self.bars {
                        let isLit = Self.lit[character]?.contains(bar.name) == true
                        context.fill(bar.path, with: .color(red.opacity(isLit ? 1 : 0.13)))
                    }
                }
                context.translateBy(x: Self.step(character), y: 0)
            }
        }
        .frame(width: width * scale, height: height)
        .shadow(color: red.opacity(0.5), radius: 2)
        .accessibilityElement()
        .accessibilityLabel(text.trimmingCharacters(in: .whitespaces))
    }
}

/// Digits in a small black window, what they count printed above on a thin line.
struct Readout: View {
    let label: String
    let text: String
    var height: CGFloat = 13

    var body: some View {
        VStack(alignment: .leading, spacing: 3) {
            Text(label).printed()
            Digits(text: text, height: height).padding(.horizontal, 4).padding(.vertical, 5).modifier(BlackWindow())
        }
        // The line is as wide as the window, and the word may be wider
        .fixedSize()
        .overlay(alignment: .top) { Rectangle().fill(Machine.muted).frame(height: 0.5).offset(y: 12) }
        .accessibilityElement(children: .combine)
    }
}

/// A row of small bars lit up to where the value is, the last one orange. A click or a drag moves it.
struct TickBar: View {
    /// 0 to 1.
    let value: Double
    var count = 48
    var lit = Machine.ink
    var rest = Machine.rest
    let onDrag: (Double) -> Void
    let onEnd: () -> Void

    var body: some View {
        let orange = Machine.orange

        Canvas { context, size in
            let head = Int((value * Double(count - 1)).rounded())
            let step = size.width / Double(count)

            for index in 0..<count {
                let tick = CGRect(x: Double(index) * step, y: 0, width: step * 0.6, height: size.height)
                let color = index == head ? orange : index < head ? lit : rest
                context.fill(Path(tick), with: .color(color))
            }
        }
        .frame(height: 11)
        // A taller target than the bars
        .overlay {
            DragSurface(
                onDrag: { location, _, size in onDrag(min(1, max(0, location.x / max(size.width, 1)))) }, onEnd: onEnd
            )
            .padding(.vertical, -5)
        }
    }
}

/// A light cap in a round dish, 0 to 100, with eleven marks lit up to where it points. Dragged up or to the right, it goes up.
struct Knob: View {
    @Binding var value: Double
    let onEditing: (Bool) -> Void
    /// The value when the drag started, nil when the knob is not held.
    @State private var startValue: Double?

    private static let size = 66.0
    /// A drag this long turns the knob from one end to the other.
    private static let travel = 160.0

    private var angle: Double { -135 + 270 * value / 100 }

    var body: some View {
        ZStack {
            ForEach(0..<11, id: \.self) { index in
                let mark = -135 + 27 * Double(index)

                Capsule()
                    .fill(mark <= angle + 0.5 ? Machine.ink : Machine.rest)
                    .frame(width: 2, height: 6)
                    .offset(y: -Self.size / 2 + 4)
                    .rotationEffect(.degrees(mark))
            }
            Dish().frame(width: 48, height: 48)
            Circle()
                .fill(
                    LinearGradient(
                        colors: [Color(rgb: 0xF0EEEC), Color(rgb: 0xBDBAB8)], startPoint: .topLeading,
                        endPoint: .bottomTrailing)
                )
                .frame(width: 34, height: 34)
                .shadow(color: .black.opacity(0.45), radius: 3, x: 3, y: 5)
            Capsule()
                .fill(Color(rgb: 0x111212))
                .frame(width: 2, height: 9)
                .offset(y: -10)
                .rotationEffect(.degrees(angle))
        }
        .frame(width: Self.size, height: Self.size)
        .overlay { DragSurface(onDrag: turn, onEnd: release) }
    }

    private func turn(to location: CGPoint, from start: CGPoint, in size: CGSize) {
        if startValue == nil {
            startValue = value
            onEditing(true)
        }

        let distance = (location.x - start.x) - (location.y - start.y)
        value = min(100, max(0, (startValue ?? value) + distance / Self.travel * 100))
    }

    private func release() {
        startValue = nil
        onEditing(false)
    }
}

/// Moves the window when dragged: the pinned case, wherever there is no key, knob, bar or disc.
struct WindowHandle: NSViewRepresentable {
    func makeNSView(context: Context) -> Handle { Handle() }

    func updateNSView(_ handle: Handle, context: Context) {}

    final class Handle: NSView {
        override var mouseDownCanMoveWindow: Bool { false }
        override func acceptsFirstMouse(for event: NSEvent?) -> Bool { true }
        override func mouseDown(with event: NSEvent) { window?.performDrag(with: event) }
    }
}

/// Follows the mouse for the knob, the bars and the disc. A plain SwiftUI drag would move the pinned window, whose background can
/// be dragged.
struct DragSurface: NSViewRepresentable {
    /// Where the pointer is, where it went down, and the surface's size, from the top left. Called at once on a click.
    let onDrag: (_ location: CGPoint, _ start: CGPoint, _ size: CGSize) -> Void
    let onEnd: () -> Void

    func makeNSView(context: Context) -> Surface { Surface() }

    func updateNSView(_ surface: Surface, context: Context) {
        surface.onDrag = onDrag
        surface.onEnd = onEnd
        surface.isEnabled = context.environment.isEnabled
    }

    final class Surface: NSView {
        var onDrag: ((CGPoint, CGPoint, CGSize) -> Void)?
        var onEnd: (() -> Void)?
        var isEnabled = true
        private var start = CGPoint.zero

        override var isFlipped: Bool { true }
        override var mouseDownCanMoveWindow: Bool { false }
        override func acceptsFirstMouse(for event: NSEvent?) -> Bool { true }
        override func hitTest(_ point: NSPoint) -> NSView? { isEnabled ? super.hitTest(point) : nil }

        override func mouseDown(with event: NSEvent) {
            start = convert(event.locationInWindow, from: nil)
            onDrag?(start, start, bounds.size)
        }

        override func mouseDragged(with event: NSEvent) {
            onDrag?(convert(event.locationInWindow, from: nil), start, bounds.size)
        }

        override func mouseUp(with event: NSEvent) { onEnd?() }
    }
}
