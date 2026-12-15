import AppKit
import SwiftUI

/// The cover as a CD, turning while the song plays and stopping where it is. Core Animation turns it, outside the app,
/// so a pinned window costs nothing while it spins.
struct Disc: NSViewRepresentable {
    let cover: NSImage?
    let isSpinning: Bool

    func makeNSView(context: Context) -> DiscView { DiscView() }

    func updateNSView(_ view: DiscView, context: Context) {
        view.show(cover)
        view.spin(isSpinning && !context.environment.accessibilityReduceMotion)
    }

    final class DiscView: NSView {
        private static let secondsPerTurn = 8.0
        private let disc = CALayer()
        private let hole = CALayer()
        private var isSpinning = false

        init() {
            super.init(frame: .zero)
            wantsLayer = true
            disc.backgroundColor = NSColor(Machine.lineOnScreen).cgColor
            disc.contentsGravity = .resizeAspectFill
            disc.minificationFilter = .trilinear
            disc.masksToBounds = true
            hole.backgroundColor = NSColor(Machine.screen).cgColor
            hole.borderColor = NSColor.white.withAlphaComponent(0.3).cgColor
            hole.borderWidth = 1
            layer?.addSublayer(disc)
            layer?.addSublayer(hole)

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
            place(disc, side: side)
            place(hole, side: side * 0.17)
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

        /// Stops the disc's clock where it is, or starts it again from there.
        func spin(_ spins: Bool) {
            guard spins != isSpinning else { return }

            isSpinning = spins
            if spins {
                let stoppedAt = disc.timeOffset
                disc.speed = 1
                disc.timeOffset = 0
                disc.beginTime = 0
                disc.beginTime = disc.convertTime(CACurrentMediaTime(), from: nil) - stoppedAt
            } else {
                let now = disc.convertTime(CACurrentMediaTime(), from: nil)
                disc.speed = 0
                disc.timeOffset = now
            }
        }
    }
}
