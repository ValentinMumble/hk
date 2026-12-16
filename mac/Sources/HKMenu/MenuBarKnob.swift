import AppKit

/// The menu bar's icon: the panel's knob as a plain shape, its mark cut out, pointing at the volume. The menu bar gives
/// it its colour.
enum MenuBarKnob {
    private static let size = 18.0
    private static let radius = 7.5

    static func image(volume: Double) -> NSImage {
        let image = NSImage(size: NSSize(width: size, height: size), flipped: false) { bounds in
            let margin = size / 2 - radius
            NSColor.black.set()
            NSBezierPath(ovalIn: bounds.insetBy(dx: margin, dy: margin)).fill()

            // The same turn as the panel's knob, from the lower left to the lower right
            let angle = (-135 + 270 * volume / 100) * .pi / 180
            let point = { (distance: Double) in
                NSPoint(x: bounds.midX + distance * sin(angle), y: bounds.midY + distance * cos(angle))
            }
            let mark = NSBezierPath()
            mark.lineWidth = 1.9
            mark.lineCapStyle = .round
            mark.move(to: point(radius * 0.35))
            mark.line(to: point(radius - 1.1))
            NSGraphicsContext.current?.compositingOperation = .destinationOut
            mark.stroke()

            return true
        }
        image.isTemplate = true

        return image
    }
}
