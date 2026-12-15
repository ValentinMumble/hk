import AppKit
import SwiftUI

/// The look: a small machine in the spirit of Teenage Engineering's, shared with Tillroll and Chords. A matte case, keys
/// that stand proud of it, a black screen for the song, red digits for counts and times, and orange only for what is on.
enum Machine {
    static let page = pair(0xE9E9E6, 0x161617)
    static let panel = pair(0xF2F2EF, 0x1E1E20)
    static let ink = pair(0x111212, 0xF3F3F0)
    static let muted = pair(0x5F605D, 0x9FA0A2)
    static let line = pair(0xCFCFCA, 0x323235)
    static let key = pair(0xFAFAF8, 0x262629)
    static let keyOn = pair(0xDCDCD7, 0x3B3B3F)
    static let edge = pair(0xC8C8C3, 0x353538)
    static let keyShadow = pair(0xC2C2BC, 0x0A0A0B)
    static let ledOff = pair(0xBFBFB9, 0x4C4C50)
    static let well = pair(0xF7F7F5, 0x0F0F10)
    /// A ring's face, and the part of a ring or of a knob's marks that is not lit.
    static let face = pair(0xFAFAF8, 0x303034)
    static let rest = pair(0xCFCFCA, 0x3F3F44)
    static let screenEdge = pair(0xB9B9B4, 0x39393C)
    static let orange = Color(rgb: 0xFF4B12)
    static let digit = Color(rgb: 0xFF2618)

    /// The screen and the beds of the square keys are black in both modes.
    static let screen = Color(rgb: 0x050505)
    static let onScreen = Color.white
    static let mutedOnScreen = Color(rgb: 0x8F9092)
    static let lineOnScreen = Color(rgb: 0x2B2B2D)
    static let orangeOnScreen = Color(rgb: 0xFF6A3D)

    private static func pair(_ light: UInt32, _ dark: UInt32) -> Color {
        Color(
            nsColor: NSColor(name: nil) { appearance in
                let isDark = appearance.bestMatch(from: [.aqua, .darkAqua]) == .darkAqua

                return NSColor(Color(rgb: isDark ? dark : light))
            })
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
    /// Helvetica Neue, thin when large: light from 17 points, regular under.
    static func machine(_ size: CGFloat) -> Font {
        .custom(size >= 17 ? "HelveticaNeue-Light" : "HelveticaNeue", fixedSize: size)
    }
}

// MARK: Keys

/// An ordinary key: it stands a little proud of the case, and goes down while pressed or on.
struct KeyStyle: ButtonStyle {
    var isOn = false
    /// The one main key of a form, filled with ink.
    var isMain = false
    var height: CGFloat = 30
    @Environment(\.isEnabled) private var isEnabled

    func makeBody(configuration: Configuration) -> some View {
        let shape = RoundedRectangle(cornerRadius: 6, style: .continuous)
        let isDown = isOn || configuration.isPressed

        configuration.label
            .font(.machine(13))
            .lineLimit(1)
            .foregroundStyle(isMain ? Machine.page : Machine.ink)
            .padding(.horizontal, 7)
            .frame(minWidth: height, minHeight: height)
            .background {
                shape.fill(isMain ? Machine.ink : isDown ? Machine.keyOn : Machine.key)
                    .strokeBorder(Machine.edge, lineWidth: isMain ? 0 : 1)
                    .background { shape.fill(Machine.keyShadow).offset(y: isDown ? 0 : 2) }
            }
            .contentShape(shape)
            .opacity(isEnabled ? 1 : 0.45)
    }
}

/// A square key of black, grey or blue plastic, for a `Bed`. Blue is for the one that does the job: play.
struct PadStyle: ButtonStyle {
    enum Plastic {
        case black, grey, blue

        var colors: [Color] {
            switch self {
            case .black: [Color(rgb: 0x313135), Color(rgb: 0x1F1F22)]
            case .grey: [Color(rgb: 0xBDBDB9), Color(rgb: 0xA5A5A1)]
            case .blue: [Color(rgb: 0x244B9E), Color(rgb: 0x162F70)]
            }
        }

        var print: Color { self == .grey ? Color(rgb: 0x111212) : Color(rgb: 0xF3F3F0) }
    }

    var plastic = Plastic.black
    var height: CGFloat = 46
    @Environment(\.isEnabled) private var isEnabled

    func makeBody(configuration: Configuration) -> some View {
        let shape = RoundedRectangle(cornerRadius: 6, style: .continuous)
        let colors = configuration.isPressed ? [plastic.colors[1]] : plastic.colors

        configuration.label
            .font(.system(size: height > 40 ? 17 : 13))
            .foregroundStyle(plastic.print.opacity(isEnabled ? 1 : 0.4))
            .frame(maxWidth: .infinity, minHeight: height, maxHeight: height)
            .background {
                shape.fill(LinearGradient(colors: colors, startPoint: .top, endPoint: .bottom))
                    .strokeBorder(
                        LinearGradient(
                            colors: [.white.opacity(configuration.isPressed ? 0 : 0.22), .clear], startPoint: .top,
                            endPoint: .center), lineWidth: 1
                    )
                    .opacity(isEnabled ? 1 : 0.6)
            }
            .contentShape(shape)
    }
}

/// The black bed a row of square keys stands in.
struct Bed<Content: View>: View {
    @ViewBuilder let content: Content

    var body: some View {
        HStack(spacing: 2) { content }
            .padding(2)
            .background(Machine.screen, in: .rect(cornerRadius: 8, style: .continuous))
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

/// An ordinary key around an icon.
struct IconKey: View {
    let symbol: String
    let help: String
    var tint = Machine.ink
    let action: () -> Void

    var body: some View {
        Button(action: action) {
            Image(systemName: symbol).font(.system(size: 12)).foregroundStyle(tint)
        }
        .buttonStyle(KeyStyle(height: 28))
        .help(help)
        .accessibilityLabel(help)
    }
}

/// A square key around an icon.
struct PadKey: View {
    let symbol: String
    let help: String
    var plastic = PadStyle.Plastic.black
    var height: CGFloat = 46
    let action: () -> Void

    var body: some View {
        Button(action: action) { Image(systemName: symbol) }
            .buttonStyle(PadStyle(plastic: plastic, height: height))
            .help(help)
            .accessibilityLabel(help)
    }
}

// MARK: Readings

/// Red seven-bar digits, the bars that are off showing faintly. For counts and times, on black only.
struct Digits: View {
    /// Digits, spaces (a place left unlit) and colons.
    let text: String
    var height: CGFloat = 17

    /// A digit is drawn 12 by 20, and the next one starts 15 further; a colon takes 5.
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

    private static func step(_ character: Character) -> CGFloat { character == ":" ? 5 : 15 }

    var body: some View {
        let width = text.reduce(0) { $0 + Self.step($1) }
        let scale = height / Self.boxHeight

        Canvas { context, _ in
            context.scaleBy(x: scale, y: scale)
            context.translateBy(x: 0, y: Self.top)

            for character in text {
                if character == ":" {
                    for middle in [6.5, 13.5] {
                        let dot = CGRect(x: -0.4, y: middle - 1.4, width: 2.8, height: 2.8)
                        context.fill(Path(ellipseIn: dot), with: .color(Machine.digit))
                    }
                } else {
                    for bar in Self.bars {
                        let isLit = Self.lit[character]?.contains(bar.name) == true
                        context.fill(bar.path, with: .color(Machine.digit.opacity(isLit ? 1 : 0.13)))
                    }
                }
                context.translateBy(x: Self.step(character), y: 0)
            }
        }
        .frame(width: width * scale, height: height)
        .shadow(color: Machine.digit.opacity(0.5), radius: 2)
        .accessibilityElement()
        .accessibilityLabel(text.trimmingCharacters(in: .whitespaces))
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
        Canvas { context, size in
            let head = Int((value * Double(count - 1)).rounded())
            let step = size.width / Double(count)

            for index in 0..<count {
                let tick = CGRect(x: Double(index) * step, y: 0, width: step * 0.6, height: size.height)
                let color = index == head ? Machine.orange : index < head ? lit : rest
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

/// An amplifier's knob, 0 to 100, with eleven marks lit up to where it points. Dragged up or to the right, it goes up.
struct Knob: View {
    @Binding var value: Double
    let onEditing: (Bool) -> Void
    /// The value when the drag started, nil when the knob is not held.
    @State private var startValue: Double?

    private static let size = 76.0
    /// A drag this long turns the knob from one end to the other.
    private static let travel = 160.0

    private var angle: Double { -135 + 270 * value / 100 }

    var body: some View {
        ZStack {
            ForEach(0..<11, id: \.self) { index in
                let mark = -135 + 27 * Double(index)

                Capsule()
                    .fill(mark <= angle + 0.5 ? Machine.ink : Machine.rest)
                    .frame(width: 2, height: 7)
                    .offset(y: -Self.size / 2 + 4)
                    .rotationEffect(.degrees(mark))
            }
            Circle()
                .fill(Machine.orange)
                .frame(width: 50, height: 50)
                .shadow(color: .black.opacity(0.35), radius: 3, y: 2)
            Capsule()
                .fill(Color(rgb: 0x111212))
                .frame(width: 4, height: 11)
                .offset(y: -17)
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

/// Follows the mouse for the knob and the bars. A plain SwiftUI drag would move the pinned window, whose background can
/// be dragged.
private struct DragSurface: NSViewRepresentable {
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
