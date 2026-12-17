import AppKit
import SwiftUI

/// The cover as a CD, turning while the song plays, stopping where it is and going dark when paused. Core Animation turns it, outside the app,
/// so a pinned window costs nothing while it spins. The cover changes as a CD would: the disc stops, a hand
/// takes it away, then puts the new one on, which starts to turn.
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
        /// How long the disc takes to stop when a song is skipped, to be reached for, and to be replaced once it is out of
        /// the window.
        private static let secondsToSkip = 0.75...1.0
        private static let secondsToReach = 0.1...0.3
        private static let secondsToSwap = 0.12...0.3
        /// The new disc gathers speed.
        private static let secondsToStart = 1.5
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
        /// What a hand takes: the disc and its clear ring. The black hub stays on the deck and shows through the hole.
        private let lift = CALayer()
        private let hole = CAShapeLayer()
        /// The disc's shadow, with the same hole.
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
        /// The last way off or on, under way or done.
        private var flown: (flight: Flight, since: CFTimeInterval)?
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
            under.shadowOffset = .zero
            hole.fillRule = .evenOdd
            lift.mask = hole
            // Tipped, the disc would go through the deck
            lift.zPosition = 500
            shade.zPosition = 1000
            let colors = [NSColor(white: 0.9, alpha: 0.4), NSColor(white: 0.05, alpha: 1), .clear, .lightGray]
            for (ring, color) in zip(hub, colors) { ring.part.backgroundColor = color.cgColor }
            hub[2].part.borderColor = NSColor(white: 0.24, alpha: 1).cgColor
            hub[2].part.borderWidth = 1
            shade.backgroundColor = NSColor.black.withAlphaComponent(0.4).cgColor
            platter.addSublayer(disc)
            for part in [platter, hub[0].part] { lift.addSublayer(part) }
            for part in [deck] + hub.dropFirst().map(\.part) + [under, lift, shade] { layer?.addSublayer(part) }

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
            place(under, side: side)
            place(platter, side: side)
            disc.frame = platter.bounds
            disc.cornerRadius = side / 2
            for ring in hub { place(ring.part, side: side * ring.size) }
            let holeSide = side * hub[1].size
            hole.frame = lift.bounds
            hole.path = Self.ring(around: CGPoint(x: bounds.midX, y: bounds.midY), side: side, hole: holeSide)
            under.shadowPath = Self.ring(around: CGPoint(x: side / 2, y: side / 2), side: side, hole: holeSide)
            lie(flown?.flight.poses.last ?? Pose())
            place(shade, side: side)
            CATransaction.commit()
        }

        /// The hole goes round the other way, which a shadow needs to leave it out.
        private static func ring(around center: CGPoint, side: CGFloat, hole: CGFloat) -> CGPath {
            let path = CGMutablePath()
            path.addArc(center: center, radius: side / 2, startAngle: 0, endAngle: 2 * .pi, clockwise: false)
            path.closeSubpath()
            path.move(to: CGPoint(x: center.x + hole / 2, y: center.y))
            path.addArc(center: center, radius: hole / 2, startAngle: 0, endAngle: -2 * .pi, clockwise: true)
            path.closeSubpath()

            return path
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
                try? await Task.sleep(for: .seconds(seconds + .random(in: Self.secondsToReach)))
                guard !Task.isCancelled else { return }
                let flight = Flight.off(from: poseNow, reach: reach, isStill: isStill)
                isLifted = true
                fly(flight)
                try? await Task.sleep(for: .seconds(flight.seconds + .random(in: Self.secondsToSwap)))
                guard !Task.isCancelled else { return }
                isAway = true
                settle()
            }
        }

        private func land() {
            let flight = Flight.on(from: isAway ? nil : poseNow, reach: reach, isStill: isStill)
            isLifted = false
            isAway = false
            fly(flight)
            landing = Task {
                try? await Task.sleep(for: .seconds(flight.seconds))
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

        private var poseNow: Pose {
            guard let flown else { return Pose() }

            return flown.flight.pose(at: CACurrentMediaTime() - flown.since)
        }

        /// How far the disc goes to be out of the window, with some to spare: it slows down at the end of its way.
        private func reach(_ direction: Double) -> Double {
            guard let content = window?.contentView else { return 8 }

            let page = content.convert(content.bounds, to: nil)
            let deck = convert(bounds, to: nil)
            let radius = min(deck.width, deck.height) / 2
            let (toX, toY) = (cos(direction), sin(direction))
            let aside = toX > 0 ? page.maxX - deck.midX : deck.midX - page.minX
            let along = toY > 0 ? deck.midY - page.minY : page.maxY - deck.midY

            return 1.15 * min((aside + 1.5 * radius) / abs(toX), (along + 1.5 * radius) / abs(toY)) / radius
        }

        private func fly(_ flight: Flight) {
            let radius = disc.bounds.width / 2
            let last = flight.poses.last ?? Pose()
            flown = (flight, CACurrentMediaTime())

            CATransaction.begin()
            CATransaction.setDisableActions(true)
            animate(lift, "transform", flight) { NSValue(caTransform3D: $0.transform(radius: radius)) }
            animate(lift, "opacity", flight) { 1 - $0.gone }
            animate(under, "transform", flight) { NSValue(caTransform3D: $0.shadowTransform(radius: radius)) }
            animate(under, "shadowRadius", flight) { $0.shadowRadius(radius: radius) }
            animate(under, "shadowOpacity", flight) { $0.shadowOpacity }
            lie(last)
            CATransaction.commit()
        }

        private func animate(_ layer: CALayer, _ property: String, _ flight: Flight, value: (Pose) -> Any) {
            let animation = CAKeyframeAnimation(keyPath: property)
            animation.values = flight.poses.map(value)
            animation.duration = flight.seconds
            layer.add(animation, forKey: property)
        }

        /// Where the disc stays once flown, or before.
        private func lie(_ pose: Pose) {
            let radius = disc.bounds.width / 2

            guard radius > 0 else { return }

            lift.transform = pose.transform(radius: radius)
            lift.opacity = Float(1 - pose.gone)
            under.transform = pose.shadowTransform(radius: radius)
            under.shadowRadius = pose.shadowRadius(radius: radius)
            under.shadowOpacity = Float(pose.shadowOpacity)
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
            let turning = CAKeyframeAnimation(keyPath: "transform.rotation.z")
            turning.values = (0...60).map { step in
                -2 * Double.pi * Self.carried(Double(step) / 60, gathers: gathers) * seconds / Self.secondsPerTurn
            }
            turning.duration = seconds
            turning.isAdditive = true
            turning.fillMode = .forwards
            turning.isRemovedOnCompletion = false
            platter.add(turning, forKey: "carrying")
            carrying = (CACurrentMediaTime(), seconds, gathers)
        }

        /// How far the platter carries the disc by a part of its time (1 is all of it, at full speed). As a motor does, it
        /// changes speed most of the way first: the speed left is (1 - part) to the power of 1.7.
        private static func carried(_ part: Double, gathers: Bool) -> Double {
            let slowing = (1 - pow(1 - part, 2.7)) / 2.7

            return gathers ? part - slowing : slowing
        }

        /// Gives the disc back what the platter carried it, in seconds of its own clock.
        private func carriedOn() -> CFTimeInterval {
            guard let carrying else { return 0 }

            let part = min(1, (CACurrentMediaTime() - carrying.since) / carrying.over)
            self.carrying = nil
            platter.removeAnimation(forKey: "carrying")

            return Self.carried(part, gathers: carrying.gathers) * carrying.over
        }
    }
}
