import Foundation
import QuartzCore

/// How far the disc is from lying on the deck, all zeros. Its place is in radii of the disc (y down), its angles in
/// degrees.
struct Pose {
    var x = 0.0
    var y = 0.0
    var height = 0.0
    var tiltX = 0.0
    var tiltY = 0.0
    var twist = 0.0
    var growth = 0.0
    /// 1 is out of sight: only for who asked for less motion, else the disc stays solid.
    var gone = 0.0

    fileprivate func adding(_ rest: Pose, _ share: Double = 1) -> Pose {
        Pose(
            x: x + rest.x * share, y: y + rest.y * share, height: height + rest.height * share,
            tiltX: tiltX + rest.tiltX * share, tiltY: tiltY + rest.tiltY * share, twist: twist + rest.twist * share,
            growth: growth + rest.growth * share, gone: gone + rest.gone * share)
    }

    /// Seen from above, from close enough for the near edge to look bigger.
    func transform(radius: Double) -> CATransform3D {
        var transform = CATransform3DIdentity
        transform.m34 = -1 / (radius * 8.5)
        transform = CATransform3DTranslate(transform, x * radius, -y * radius, 0)
        transform = CATransform3DRotate(transform, -tiltX * .pi / 180, 1, 0, 0)
        transform = CATransform3DRotate(transform, tiltY * .pi / 180, 0, 1, 0)
        transform = CATransform3DRotate(transform, -twist * .pi / 180, 0, 0, 1)

        return CATransform3DScale(transform, 1 + growth, 1 + growth, 1)
    }

    /// The shadow spreads and softens as the disc goes up.
    func shadowTransform(radius: Double) -> CATransform3D {
        let moved = CATransform3DMakeTranslation(
            (x + 0.02 + 0.15 * height) * radius, -(y + 0.06 + 0.3 * height) * radius, 0)

        return CATransform3DScale(
            moved, cos(tiltY * .pi / 180) * (1 + growth), cos(tiltX * .pi / 180) * (1 + growth), 1)
    }

    func shadowRadius(radius: Double) -> Double { (0.05 + 0.16 * height) * radius }

    var shadowOpacity: Double { (0.5 - 0.15 * height) * (1 - gone) }
}

/// The way a hand takes the disc off the deck by the top and puts the next one on from there, never twice the same: how
/// much to a side it goes, how far up it is tipped by its edge, how close it comes. `flight.ts` is the same for the web.
struct Flight {
    /// How far the disc goes, in radii, to be out of the window in a direction (in radians, 0 is right, y down).
    typealias Reach = (_ direction: Double) -> Double

    let seconds: Double
    let poses: [Pose]

    /// The last bit, let go over the hub, then the wobble of the click.
    private static let drop = 0.09
    private static let settling = 0.25

    private init(seconds: Double, poseAt: (_ time: Double) -> Pose) {
        let count = Int((seconds * 60).rounded(.up))
        self.seconds = seconds
        poses = (0...count).map { poseAt(Double($0) / Double(count) * seconds) }
    }

    func pose(at time: Double) -> Pose {
        poses[Int((Self.clamp(time / seconds) * Double(poses.count - 1)).rounded())]
    }

    /// Off the deck and out of the window, from where the disc is.
    static func off(from start: Pose, reach: Reach, isStill: Bool) -> Flight {
        let seconds = Double.random(in: 0.38...0.48)

        if isStill { return Flight(seconds: seconds) { Pose(gone: max(start.gone, ease($0 / seconds))) } }

        let hand = Hand(reach: reach)

        return Flight(seconds: seconds) { time in
            let part = time / seconds

            return hand.pose(far: ease((part - 0.16) / 0.84), tipped: ease(part / 0.6), height: ease(part / 0.55))
                .adding(start, 1 - ease(part / 0.5))
        }
    }

    /// From out of the window, or from where the disc is, to just over the hub, a little off; then it drops on it and settles.
    static func on(from start: Pose?, reach: Reach, isStill: Bool) -> Flight {
        let moving = Double.random(in: 0.5...0.65)

        if isStill { return Flight(seconds: moving) { Pose(gone: (start?.gone ?? 1) * (1 - ease($0 / moving))) } }

        let hand = Hand(reach: reach)
        let lean = Double.random(in: 0...2) * .pi
        let wobble = Double.random(in: 2...4)
        let miss = (x: Double.random(in: -0.05...0.05), y: Double.random(in: -0.06...0.03))

        return Flight(seconds: moving + drop + settling) { time in
            let part = clamp(time / moving)
            let far = start == nil ? 1 - ease(part / 0.86) : 0
            let near = start == nil ? 1 - far : ease(part * 2)
            let above = 1 - pow(clamp((time - moving) / drop), 2)
            let since = max(0, time - moving - drop)
            let tilt = wobble * (near * above + 0.5 * exp(-15 * since) * sin(53 * since))

            return hand.pose(
                far: far, tipped: start == nil ? 1 - ease((part - 0.35) / 0.65) : 0, height: (0.2 * near + far) * above
            )
            .adding(
                Pose(
                    x: miss.x * near * above, y: miss.y * near * above, tiltX: cos(lean) * tilt, tiltY: sin(lean) * tilt
                )
            )
            .adding(start ?? Pose(), 1 - ease(part / 0.86))
        }
    }

    private static func clamp(_ value: Double) -> Double { max(0, min(1, value)) }

    /// A hand's move from 0 to 1: it starts and ends gently.
    private static func ease(_ value: Double) -> Double {
        let part = clamp(value)

        return part * part * part * (10 - 15 * part + 6 * part * part)
    }

    private struct Hand {
        private let toX: Double
        private let toY: Double
        private let reach: Double
        private let tip = Double.random(in: 8...46)
        private let bend = Double.random(in: -0.25...0.25)
        private let twist = Double.random(in: 15...45) * (Bool.random() ? 1 : -1)
        private let closeness = Double.random(in: 0.05...0.4)

        init(reach: Reach) {
            // Out by the top, up to 20 degrees to a side
            let direction = -Double.pi / 2 + .random(in: -Double.pi / 9...Double.pi / 9)
            toX = cos(direction)
            toY = sin(direction)
            self.reach = reach(direction)
        }

        /// The disc it holds, `far` on its way out (0 to 1) and `tipped` up by the edge it holds.
        func pose(far: Double, tipped: Double, height: Double) -> Pose {
            let tilt = tip * tipped
            // Tipped, the other edge stays where it is
            let along = far * reach - (1 - cos(tilt * .pi / 180))
            let aside = sin(.pi * far) * bend

            return Pose(
                x: toX * along - toY * aside, y: toY * along + toX * aside, height: height, tiltX: toY * tilt,
                tiltY: -toX * tilt, twist: twist * far, growth: 0.15 * height + closeness * far)
        }
    }
}
