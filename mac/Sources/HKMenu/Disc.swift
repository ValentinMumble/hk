import AppKit
import SwiftUI

/// The cover as a CD, turning while the song plays, stopping where it is and going dark when paused. Core Animation turns it, outside the app,
/// so a pinned window costs nothing while it spins.
struct Disc: NSViewRepresentable {
    let cover: NSImage?
    let isSpinning: Bool
    /// The song's last second: the disc slows down to a stop, and turns again with the next song.
    var isEnding = false
    /// Held still under the pointer, which turns it by `turned` degrees, clockwise.
    var isHeld = false
    var turned = 0.0

    static let secondsToStop = 1.0

    func makeNSView(context: Context) -> DiscView { DiscView() }

    func updateNSView(_ view: DiscView, context: Context) {
        view.show(cover)
        view.dim(!isSpinning)
        view.turn(to: turned)
        view.spin(
            isSpinning && !isEnding && !isHeld && !context.environment.accessibilityReduceMotion,
            slowsDown: isEnding && !isHeld)
    }

    final class DiscView: NSView {
        private static let secondsPerTurn = 8.0
        /// Turned by hand; the disc in it turns by itself.
        private let platter = CALayer()
        private let disc = CALayer()
        /// The middle, from the outside in: a clear ring, the black hub that holds the disc, its groove, its pin.
        private let hub: [(part: CALayer, size: CGFloat)] = [
            (CALayer(), 0.3), (CALayer(), 0.25), (CALayer(), 0.14), (CALayer(), 0.04),
        ]
        private let shade = CALayer()
        private var isSpinning = false
        private var slowedDownAt: CFTimeInterval?

        init() {
            super.init(frame: .zero)
            wantsLayer = true
            disc.backgroundColor = NSColor(Color(rgb: 0x2B2B2D)).cgColor
            disc.borderColor = NSColor(white: 0.93, alpha: 0.75).cgColor
            disc.borderWidth = 1.5
            disc.contentsGravity = .resizeAspectFill
            disc.minificationFilter = .trilinear
            disc.masksToBounds = true
            let colors = [NSColor(white: 0.9, alpha: 0.4), NSColor(white: 0.05, alpha: 1), .clear, .lightGray]
            for (ring, color) in zip(hub, colors) { ring.part.backgroundColor = color.cgColor }
            hub[2].part.borderColor = NSColor(white: 0.24, alpha: 1).cgColor
            hub[2].part.borderWidth = 1
            shade.backgroundColor = NSColor.black.withAlphaComponent(0.4).cgColor
            platter.addSublayer(disc)
            for part in [platter] + hub.map(\.part) + [shade] { layer?.addSublayer(part) }

            let turn = CABasicAnimation(keyPath: "transform.rotation.z")
            turn.fromValue = 0
            turn.toValue = -2 * Double.pi
            turn.duration = Self.secondsPerTurn
            turn.repeatCount = .infinity
            // Kept while the panel is closed
            turn.isRemovedOnCompletion = false
            disc.speed = 0
            disc.add(turn, forKey: "turn")
        }

        @available(*, unavailable)
        required init?(coder: NSCoder) { nil }

        /// Clicks go to the button the disc sits in.
        override func hitTest(_ point: NSPoint) -> NSView? { nil }

        override func layout() {
            super.layout()
            CATransaction.begin()
            CATransaction.setDisableActions(true)
            let side = min(bounds.width, bounds.height)
            place(platter, side: side)
            disc.frame = platter.bounds
            disc.cornerRadius = side / 2
            for ring in hub { place(ring.part, side: side * ring.size) }
            place(shade, side: side)
            CATransaction.commit()
        }

        private func place(_ part: CALayer, side: CGFloat) {
            part.bounds = CGRect(x: 0, y: 0, width: side, height: side)
            part.position = CGPoint(x: bounds.midX, y: bounds.midY)
            part.cornerRadius = side / 2
        }

        func show(_ cover: NSImage?) {
            guard disc.contents as? NSImage !== cover || cover == nil else { return }

            disc.contents = cover
        }

        func turn(to degrees: Double) {
            CATransaction.begin()
            CATransaction.setDisableActions(true)
            platter.setAffineTransform(CGAffineTransform(rotationAngle: -degrees * .pi / 180))
            CATransaction.commit()
        }

        func dim(_ isDark: Bool) { shade.opacity = isDark ? 1 : 0 }

        /// Stops the disc's clock where it is, or starts it again from there. Slowing down, the platter carries the
        /// stopped disc on a little further.
        func spin(_ spins: Bool, slowsDown: Bool = false) {
            guard spins != isSpinning else { return }

            isSpinning = spins
            if spins {
                let stoppedAt = disc.timeOffset + carriedOn()
                disc.speed = 1
                disc.timeOffset = 0
                disc.beginTime = 0
                disc.beginTime = disc.convertTime(CACurrentMediaTime(), from: nil) - stoppedAt
            } else {
                let now = disc.convertTime(CACurrentMediaTime(), from: nil)
                disc.speed = 0
                disc.timeOffset = now
                if slowsDown { slowDown() }
            }
        }

        private func slowDown() {
            let slowing = CABasicAnimation(keyPath: "transform.rotation.z")
            slowing.fromValue = 0
            // Half as far as at full speed
            slowing.toValue = -Double.pi * Disc.secondsToStop / Self.secondsPerTurn
            slowing.duration = Disc.secondsToStop
            // Loses speed evenly
            slowing.timingFunction = CAMediaTimingFunction(controlPoints: 1 / 3, 2 / 3, 2 / 3, 1)
            slowing.isAdditive = true
            slowing.fillMode = .forwards
            slowing.isRemovedOnCompletion = false
            platter.add(slowing, forKey: "slowing")
            slowedDownAt = CACurrentMediaTime()
        }

        /// Gives the disc back what the platter carried it, in seconds of its own clock.
        private func carriedOn() -> CFTimeInterval {
            guard let slowedDownAt else { return 0 }

            let seconds = min(Disc.secondsToStop, CACurrentMediaTime() - slowedDownAt)
            self.slowedDownAt = nil
            platter.removeAnimation(forKey: "slowing")

            return seconds - seconds * seconds / (2 * Disc.secondsToStop)
        }
    }
}
