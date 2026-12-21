import AppKit
import SwiftUI

/// The L and R bars beside the disc. Spotify does not tell how loud the sound is, so they only play along: they move
/// with a song, higher when the volume is up, each pushing up a light that floats a moment over it, and fall to 0 when it
/// stops or ends. The same movement as Tillroll's columns. Core Animation moves them, like the disc.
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
                .frame(width: 23, height: 42)
                .padding(3)
                .modifier(BlackWindow())
        }
        .frame(width: 29)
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
        /// Beats between two hits: eighth notes at about 90 beats a minute.
        private static let eighth = 3
        /// How loud each eighth of a bar hits: the kick on 1 and 3, the snare on 2 and 4, a hi-hat between.
        private static let hits = [0.92, 0.42, 0.75, 0.33, 0.83, 0.58, 0.79, 0.42]
        /// Eighths the song takes to swell and calm down: four bars, then the movement starts over.
        private static let phrase = 32
        /// Beats the top light floats where a column pushed it, before it comes down.
        private static let hold = 6
        private let sides = [Side(), Side()]
        private var level = -1.0
        private var isStill = false

        private struct Side {
            let unlit = CAShapeLayer()
            let lit = CAShapeLayer()
            /// Uncovers the lit bars from the bottom.
            let cover = CALayer()
            /// The top light, floating over the lit bars.
            let peak = CALayer()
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
                side.peak.anchorPoint = .zero
                layer?.addSublayer(side.peak)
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
                side.peak.bounds = CGRect(x: 0, y: 0, width: width, height: step * 0.6)
                side.peak.position = CGPoint(x: CGFloat(index) * (width + 3), y: 0)
            }
            CATransaction.commit()
            start()
        }

        func paint(_ color: CGColor) {
            for side in sides {
                side.unlit.fillColor = color.copy(alpha: 0.13)
                side.lit.fillColor = color
                side.peak.backgroundColor = color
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
            let isMoving = level > 0 && !isStill
            let columns = isMoving ? song() : []
            for (index, side) in sides.enumerated() {
                let litBars = Int(((side.cover.presentation()?.bounds.height ?? 0) / step).rounded())
                let peakBar = Int(((side.peak.presentation()?.position.y ?? 0) / step).rounded())
                side.cover.removeAllAnimations()
                side.peak.removeAllAnimations()
                side.cover.bounds = CGRect(
                    x: 0, y: 0, width: bounds.width, height: (reach * 0.7).rounded() * step)
                let wasMoving = side.peak.opacity > 0
                side.peak.opacity = isMoving ? 1 : 0

                if isMoving {
                    side.cover.add(
                        dance("bounds.size.height", columns[index].map { CGFloat($0.lit) * step }), forKey: "dance")
                    side.peak.add(
                        dance("position.y", columns[index].map { CGFloat($0.peak - 1) * step }), forKey: "dance")
                } else if wasMoving && !isStill {
                    // A bar down at each beat, and its top light with it
                    let heights = (0...litBars).reversed().map { CGFloat($0) * step }
                    let tops = (0...peakBar).reversed().map { CGFloat($0) * step }
                    side.cover.add(dance("bounds.size.height", heights, repeats: false), forKey: "fall")
                    side.peak.add(dance("position.y", tops, repeats: false), forKey: "fall")
                    side.peak.add(dance("opacity", tops.map { _ in 1 }, repeats: false), forKey: "fade")
                }
            }
            CATransaction.commit()
        }

        private func dance(_ keyPath: String, _ values: [CGFloat], repeats: Bool = true) -> CAKeyframeAnimation {
            let dance = CAKeyframeAnimation(keyPath: keyPath)
            dance.values = values
            dance.calculationMode = .discrete
            dance.duration = Double(values.count) * Self.beat
            dance.repeatCount = repeats ? .infinity : 0
            // Kept while the panel is closed
            dance.isRemovedOnCompletion = !repeats

            return dance
        }

        /// The bars a full hit lights, scaled so that a low volume still shows.
        private var reach: Double { Double(Self.count) * level.squareRoot() }

        /// Four bars of a song, left and right: each beat's lit bars and top light. A hit throws a column up, then it
        /// comes down bar by bar; its top light floats, then comes down too.
        private func song() -> [[(lit: Int, peak: Int)]] {
            let top = max(1, Int(reach.rounded()))
            var columns: [[(lit: Int, peak: Int)]] = [[], []]
            var floated = [0, 0]

            for eighth in 0..<Self.phrase {
                let swell = 0.12 * sin(Double(eighth) / Double(Self.phrase) * 2 * .pi)
                let hit = Self.hits[eighth % Self.hits.count] + swell + .random(in: -0.08...0.08)
                // The same drum on both sides, a little apart, and a hi-hat further apart than a kick or a snare
                let spread = eighth.isMultiple(of: 2) ? 0.07 : 0.2
                let apart = Double.random(in: -spread...spread)

                for beat in 0..<Self.eighth {
                    for index in columns.indices {
                        let last = columns[index].last ?? (lit: 1, peak: 1)
                        let loud = beat == 0 ? hit + (index == 0 ? apart : -apart) : 0
                        let lit = min(top, max(Int((loud * reach).rounded()), last.lit - 1, 1))

                        if lit >= last.peak {
                            floated[index] = 0
                            columns[index].append((lit: lit, peak: lit))
                        } else {
                            let peak = floated[index] < Self.hold ? last.peak : last.peak - 1
                            floated[index] += 1
                            columns[index].append((lit: lit, peak: peak))
                        }
                    }
                }
            }

            return columns
        }
    }
}
