import AppKit
import SwiftUI

/// The cover as a CD, turning while the song plays, stopping where it is and going dark when paused. Core Animation turns it, outside the app,
/// so a pinned window costs nothing while it spins. The cover changes as a CD would: the disc stops and is
/// lifted off, then the new one comes down from above and turns.
struct Disc: NSViewRepresentable {
    let cover: NSImage?
    /// `cover` is still the previous song's.
    var isCoverLoading = false
    let isSpinning: Bool
    /// The song's last second: the disc slows down to a stop, and turns again with the next song.
    var isEnding = false
    /// Held still under the pointer, which turns it by `turned` degrees, clockwise.
    var isHeld = false
    var turned = 0.0

    static let secondsToStop = 1.0

    func makeNSView(context: Context) -> DiscView { DiscView() }

    func updateNSView(_ view: DiscView, context: Context) {
        view.dim(!isSpinning)
        view.paint(
            deck: Machine.page.resolve(in: context.environment).cgColor,
            edge: Machine.line.resolve(in: context.environment).cgColor)
        view.isStill = context.environment.accessibilityReduceMotion
        view.turn(to: turned)
        view.follow(
            cover: cover, isLoading: isCoverLoading, isEnding: isEnding && !isHeld,
            spins: isSpinning && !isHeld && !context.environment.accessibilityReduceMotion)
    }

    final class DiscView: NSView {
        private static let secondsPerTurn = 8.0
        /// A disc is changed as if by hand, never twice the same way: how long it takes to stop when a song is skipped,
        /// to be reached for, to go up, and to come down.
        private static let secondsToSkip = 0.6...0.8
        private static let reach = 0.08...0.3
        private static let liftSeconds = 0.6...0.85
        private static let landSeconds = 0.85...1.15
        /// The new disc gathers speed.
        private static let secondsToStart = 0.9
        /// Turned by hand; the disc in it turns by itself.
        private let platter = CALayer()
        private let disc = CALayer()
        /// The middle, from the outside in: a clear ring, the black hub that holds the disc, its groove, its pin.
        private let hub: [(part: CALayer, size: CGFloat)] = [
            (CALayer(), 0.3), (CALayer(), 0.25), (CALayer(), 0.14), (CALayer(), 0.04),
        ]
        private let shade = CALayer()
        /// The empty deck, seen while the disc is away.
        private let deck = CALayer()
        /// What is lifted: the disc, its clear ring and its shadow. The black hub stays on the deck.
        private let lift = CALayer()
        private let under = CALayer()
        /// The system asks for less motion: the disc only fades.
        var isStill = false
        private var isSpinning = false
        /// The platter carries the stopped disc, to slow it down or to gather speed.
        private var carrying: (since: CFTimeInterval, over: Double, gathers: Bool)?
        private var shown: NSImage?
        private var wanted: (cover: NSImage?, isLoading: Bool, isEnding: Bool, spins: Bool) = (nil, false, false, false)
        /// The stop and the way up, under way or done.
        private var stopping: Task<Void, Never>?
        /// The way down, after which the disc turns.
        private var landing: Task<Void, Never>?
        private var isLifted = false
        private var isAway = false

        init() {
            super.init(frame: .zero)
            wantsLayer = true
            disc.backgroundColor = NSColor(Color(rgb: 0x2B2B2D)).cgColor
            disc.borderColor = NSColor(white: 0.93, alpha: 0.75).cgColor
            disc.borderWidth = 1.5
            disc.contentsGravity = .resizeAspectFill
            disc.minificationFilter = .trilinear
            disc.masksToBounds = true
            deck.borderWidth = 1
            under.backgroundColor = .black
            under.shadowOpacity = 0.5
            under.shadowRadius = 5
            under.shadowOffset = CGSize(width: 2, height: -4)
            let colors = [NSColor(white: 0.9, alpha: 0.4), NSColor(white: 0.05, alpha: 1), .clear, .lightGray]
            for (ring, color) in zip(hub, colors) { ring.part.backgroundColor = color.cgColor }
            hub[2].part.borderColor = NSColor(white: 0.24, alpha: 1).cgColor
            hub[2].part.borderWidth = 1
            shade.backgroundColor = NSColor.black.withAlphaComponent(0.4).cgColor
            platter.addSublayer(disc)
            for part in [under, platter, hub[0].part] { lift.addSublayer(part) }
            for part in [deck, lift] + hub.dropFirst().map(\.part) + [shade] { layer?.addSublayer(part) }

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
            lift.bounds = bounds
            lift.position = CGPoint(x: bounds.midX, y: bounds.midY)
            place(deck, side: side)
            place(under, side: side - 2)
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

        func follow(cover: NSImage?, isLoading: Bool, isEnding: Bool, spins: Bool) {
            wanted = (cover, isLoading, isEnding, spins)
            settle()
        }

        /// The disc turns, unless the song ends or its cover changes. It gets its new cover while it is away, once
        /// loaded; the first one has nothing to wait for.
        private func settle() {
            if !wanted.isLoading && (isAway || shown == nil) && wanted.cover !== shown {
                shown = wanted.cover
                CATransaction.begin()
                CATransaction.setDisableActions(true)
                disc.contents = shown
                CATransaction.commit()
            }

            let isChanging = shown != nil && (wanted.isLoading || wanted.cover !== shown)

            if wanted.isEnding || isChanging {
                guard stopping == nil else { return }

                stop(over: wanted.isEnding ? Disc.secondsToStop : isSpinning ? .random(in: Self.secondsToSkip) : 0)
            } else {
                if stopping != nil {
                    stopping?.cancel()
                    stopping = nil
                    if isLifted { land() }
                }
                if landing == nil { spin(wanted.spins) }
            }
        }

        private func stop(over seconds: Double) {
            landing?.cancel()
            landing = nil
            // Still gathering speed: stopped where it is
            if !isSpinning { disc.timeOffset += carriedOn() }
            spin(false, slowingOver: seconds)
            stopping = Task {
                try? await Task.sleep(for: .seconds(seconds + .random(in: Self.reach)))
                guard !Task.isCancelled else { return }
                try? await Task.sleep(for: .seconds(goUp()))
                guard !Task.isCancelled else { return }
                isAway = true
                settle()
            }
        }

        private func land() {
            let seconds = comeDown()
            landing = Task {
                try? await Task.sleep(for: .seconds(seconds))
                guard !Task.isCancelled else { return }
                if wanted.spins && !wanted.isEnding {
                    gatherSpeed()
                    // A touch early: late, the disc would stand still for an instant
                    try? await Task.sleep(for: .seconds(Self.secondsToStart - 0.04))
                    guard !Task.isCancelled else { return }
                }
                landing = nil
                settle()
            }
        }

        /// Off the deck and out of sight, from where it is. Returns how long it takes.
        private func goUp() -> Double {
            let now = lift.presentation() ?? lift
            let seconds = Double.random(in: Self.liftSeconds)
            isLifted = true
            move(
                along: [now.transform, inHand()], at: [0, 1],
                pace: [CAMediaTimingFunction(controlPoints: 0.5, 0, 0.7, 0.5)],
                light: [now.opacity, now.opacity, 0], at: [0, 0.5, 1], over: seconds)

            return seconds
        }

        /// From above, or from where it is, to just over the hub, a little off; then on it. Returns how long it takes.
        private func comeDown() -> Double {
            let now = lift.presentation() ?? lift
            let seconds = Double.random(in: Self.landSeconds)
            let overHub = pose(
                far: .random(in: 0.01...0.025), size: .random(in: 1.025...1.05), turn: .random(in: -5...5))
            move(
                along: [isAway ? inHand() : now.transform, overHub, CATransform3DIdentity],
                at: [0, .random(in: 0.6...0.75), 1],
                pace: [
                    CAMediaTimingFunction(controlPoints: 0.3, 0.5, 0.4, 1),
                    CAMediaTimingFunction(controlPoints: 0.6, 0, 0.6, 1),
                ],
                light: [isAway ? 0 : now.opacity, 1, 1], at: [0, 0.45, 1], over: seconds)
            isLifted = false
            isAway = false

            return seconds
        }

        private func inHand() -> CATransform3D {
            pose(
                far: .random(in: 0.05...0.13), size: .random(in: 1.22...1.38),
                turn: .random(in: 8...26) * (Bool.random() ? 1 : -1))
        }

        /// Where a hand holds the disc: off to any side (as a share of its size), nearer to you, and turned.
        private func pose(far: Double, size: Double, turn: Double) -> CATransform3D {
            let side = Double.random(in: 0...2 * .pi)
            let distance = far * disc.bounds.width

            return CATransform3DMakeAffineTransform(
                CGAffineTransform(translationX: cos(side) * distance, y: sin(side) * distance)
                    .rotated(by: turn * .pi / 180)
                    .scaledBy(x: size, y: size))
        }

        /// Asked for less motion, the disc only fades.
        private func move(
            along path: [CATransform3D], at pathTimes: [Double], pace: [CAMediaTimingFunction], light: [Float],
            at lightTimes: [Double], over seconds: Double
        ) {
            let moving = CAKeyframeAnimation(keyPath: "transform")
            moving.values = path.map { NSValue(caTransform3D: $0) }
            moving.keyTimes = pathTimes.map { $0 as NSNumber }
            moving.timingFunctions = pace
            let fading = CAKeyframeAnimation(keyPath: "opacity")
            fading.values = light
            fading.keyTimes = lightTimes.map { $0 as NSNumber }

            CATransaction.begin()
            CATransaction.setDisableActions(true)
            for animation in isStill ? [fading] : [moving, fading] {
                animation.duration = seconds
                lift.add(animation, forKey: animation.keyPath)
            }
            if !isStill { lift.transform = path.last ?? CATransform3DIdentity }
            lift.opacity = light.last ?? 1
            CATransaction.commit()
        }

        func turn(to degrees: Double) {
            CATransaction.begin()
            CATransaction.setDisableActions(true)
            platter.setAffineTransform(CGAffineTransform(rotationAngle: -degrees * .pi / 180))
            CATransaction.commit()
        }

        func paint(deck color: CGColor, edge: CGColor) {
            deck.backgroundColor = color
            deck.borderColor = edge
        }

        func dim(_ isDark: Bool) { shade.opacity = isDark ? 1 : 0 }

        /// Stops the disc's clock where it is, or starts it again from there. Slowing down, the platter carries the
        /// stopped disc on a little further.
        private func spin(_ spins: Bool, slowingOver seconds: Double = 0) {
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
                if seconds > 0 { carry(over: seconds, gathers: false) }
            }
        }

        private func gatherSpeed() {
            guard !isSpinning else { return }

            disc.timeOffset += carriedOn()
            carry(over: Self.secondsToStart, gathers: true)
        }

        private func carry(over seconds: Double, gathers: Bool) {
            let turning = CABasicAnimation(keyPath: "transform.rotation.z")
            turning.fromValue = 0
            // Half as far as at full speed
            turning.toValue = -Double.pi * seconds / Self.secondsPerTurn
            turning.duration = seconds
            // Gains or loses speed evenly
            turning.timingFunction =
                gathers
                ? CAMediaTimingFunction(controlPoints: 1 / 3, 0, 2 / 3, 1 / 3)
                : CAMediaTimingFunction(controlPoints: 1 / 3, 2 / 3, 2 / 3, 1)
            turning.isAdditive = true
            turning.fillMode = .forwards
            turning.isRemovedOnCompletion = false
            platter.add(turning, forKey: "carrying")
            carrying = (CACurrentMediaTime(), seconds, gathers)
        }

        /// Gives the disc back what the platter carried it, in seconds of its own clock.
        private func carriedOn() -> CFTimeInterval {
            guard let carrying else { return 0 }

            let seconds = min(carrying.over, CACurrentMediaTime() - carrying.since)
            let half = seconds * seconds / (2 * carrying.over)
            self.carrying = nil
            platter.removeAnimation(forKey: "carrying")

            return carrying.gathers ? half : seconds - half
        }
    }
}
