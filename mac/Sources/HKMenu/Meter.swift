import AppKit
import SwiftUI

/// The L and R bars beside the disc. Spotify does not tell how loud the sound is, so they only play along: they move
/// with a song, higher when the volume is up, and fall when it stops. Core Animation moves them, like the disc.
struct Meter: View {
    let isPlaying: Bool
    let volume: Double

    var body: some View {
        VStack(spacing: 3) {
            HStack(spacing: 0) {
                ForEach(["L", "R"], id: \.self) { Text($0).frame(maxWidth: .infinity) }
            }
            .printed()
            MeterBars(isPlaying: isPlaying, volume: volume, color: Machine.digit)
                .frame(width: 19, height: 30)
                .padding(3)
                .modifier(BlackWindow())
        }
        .frame(width: 25)
        .accessibilityHidden(true)
    }
}

private struct MeterBars: NSViewRepresentable {
    let isPlaying: Bool
    let volume: Double
    let color: Color

    func makeNSView(context: Context) -> BarsView { BarsView() }

    func updateNSView(_ view: BarsView, context: Context) {
        view.paint(color.resolve(in: context.environment).cgColor)
        // By tens, so that a turn of the knob does not start the movement over at each step
        view.move(
            isPlaying ? (volume / 10).rounded(.up) / 10 : 0, isStill: context.environment.accessibilityReduceMotion)
    }

    final class BarsView: NSView {
        private static let count = 9
        private static let beat = 0.11
        private static let beats = 90
        private let sides = [Side(), Side()]
        private var level = -1.0
        private var isStill = false

        private struct Side {
            let unlit = CAShapeLayer()
            let lit = CAShapeLayer()
            /// Uncovers the lit bars from the bottom.
            let cover = CALayer()
        }

        init() {
            super.init(frame: .zero)
            wantsLayer = true
            for side in sides {
                side.cover.backgroundColor = .black
                side.cover.anchorPoint = .zero
                side.lit.mask = side.cover
                layer?.addSublayer(side.unlit)
                layer?.addSublayer(side.lit)
            }
        }

        @available(*, unavailable)
        required init?(coder: NSCoder) { nil }

        private var step: CGFloat { bounds.height / CGFloat(Self.count) }

        override func layout() {
            super.layout()
            CATransaction.begin()
            CATransaction.setDisableActions(true)
            let width = (bounds.width - 3) / 2
            let bars = CGMutablePath()
            for index in 0..<Self.count {
                bars.addRect(CGRect(x: 0, y: CGFloat(index) * step, width: width, height: step * 0.6))
            }
            for (index, side) in sides.enumerated() {
                for bar in [side.unlit, side.lit] {
                    bar.frame = CGRect(
                        x: CGFloat(index) * (width + 3), y: 0, width: width, height: bounds.height)
                    bar.path = bars
                }
            }
            CATransaction.commit()
            start()
        }

        func paint(_ color: CGColor) {
            for side in sides {
                side.unlit.fillColor = color.copy(alpha: 0.13)
                side.lit.fillColor = color
            }
        }

        func move(_ newLevel: Double, isStill newIsStill: Bool) {
            guard newLevel != level || newIsStill != isStill else { return }

            level = newLevel
            isStill = newIsStill
            start()
        }

        private func start() {
            guard bounds.width > 0 else { return }

            CATransaction.begin()
            CATransaction.setDisableActions(true)
            for side in sides {
                side.cover.removeAllAnimations()
                side.cover.bounds = CGRect(x: 0, y: 0, width: bounds.width, height: randomHeight())

                guard level > 0, !isStill else { continue }

                let dance = CAKeyframeAnimation(keyPath: "bounds.size.height")
                dance.values = (0..<Self.beats).map { _ in randomHeight() }
                dance.calculationMode = .discrete
                dance.duration = Double(Self.beats) * Self.beat
                dance.repeatCount = .infinity
                // Kept while the panel is closed
                dance.isRemovedOnCompletion = false
                side.cover.add(dance, forKey: "dance")
            }
            CATransaction.commit()
        }

        /// Somewhere between half and full, scaled so that a low volume still shows.
        private func randomHeight() -> CGFloat {
            (Double(Self.count) * level.squareRoot() * .random(in: 0.45...1)).rounded() * step
        }
    }
}
