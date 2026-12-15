import AppKit
import SwiftUI

/// The black screen: the cover, the song, its time in red digits, where it is, and the lyrics. The time, the bar and the
/// lyrics follow the song with a local clock between playback reads, so following along costs no request.
struct SongScreen: View {
    @Bindable var store: Store
    /// The one-line player: only the cover, the song and its time.
    var isCompact = false
    @AppStorage("lyricsFolded") private var isLyricsFolded = false
    /// The position under the pointer while dragging, so the clock does not pull the bar back.
    @State private var draggedMs: Double?

    var body: some View {
        VStack(spacing: 0) {
            TimelineView(.periodic(from: .now, by: 0.5)) { context in
                let durationMs = Double(store.playback?.track?.durationMs ?? 0)
                let playingMs = store.playback?.positionMs(at: context.date, readAt: store.playbackReadAt) ?? 0
                let positionMs = min(durationMs, max(0, draggedMs ?? playingMs))

                VStack(spacing: 12) {
                    HStack(alignment: isCompact ? .center : .top, spacing: 12) {
                        song
                        time(positionMs, of: durationMs)
                    }
                    if !isCompact {
                        TickBar(
                            value: durationMs > 0 ? positionMs / durationMs : 0, lit: Machine.onScreen,
                            rest: Machine.lineOnScreen, onDrag: { draggedMs = $0 * durationMs }, onEnd: jump
                        )
                        .disabled(store.playback?.track == nil)
                        .help("Click to jump in the song")
                    }
                }
            }

            // No lyrics without a song: they would only say so
            if !isCompact && store.playback?.track != nil { lyrics }
        }
        .padding(isCompact ? 8 : 12)
        .foregroundStyle(Machine.onScreen)
        .background(Machine.screen, in: .rect(cornerRadius: 10, style: .continuous))
        .overlay {
            RoundedRectangle(cornerRadius: 10, style: .continuous).strokeBorder(Machine.screenEdge, lineWidth: 1)
        }
    }

    /// The cover and the song; a click only brings the Spotify app forward: opening the song would start it over.
    private var song: some View {
        Button {
            if let spotify = URL(string: "spotify:") { NSWorkspace.shared.open(spotify) }
        } label: {
            HStack(alignment: isCompact ? .center : .top, spacing: isCompact ? 9 : 12) {
                cover(size: isCompact ? 36 : 72)
                VStack(alignment: .leading, spacing: isCompact ? 1 : 4) {
                    Text(store.playback?.track?.name ?? "Nothing playing")
                        .font(.machine(isCompact ? 14 : 19))
                        .lineLimit(isCompact ? 1 : 2)
                    Text(store.playback?.track?.artists ?? " ")
                        .font(.machine(isCompact ? 12 : 13))
                        .foregroundStyle(Machine.mutedOnScreen)
                        .lineLimit(1)
                }
                // The names of a song and its artists keep their capitals
                .textCase(store.playback?.track == nil ? .lowercase : nil)
                .multilineTextAlignment(.leading)
                .frame(maxWidth: .infinity, alignment: .leading)
            }
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .help("Open Spotify")
    }

    private func cover(size: CGFloat) -> some View {
        Disc(cover: store.cover, isSpinning: store.playback?.isPlaying == true).frame(width: size, height: size)
    }

    private func time(_ positionMs: Double, of durationMs: Double) -> some View {
        VStack(alignment: .trailing, spacing: 6) {
            Digits(text: Self.format(positionMs), height: isCompact ? 14 : 18)
            if !isCompact {
                Text("-\(Self.format(durationMs - positionMs))")
                    .font(.machine(11))
                    .monospacedDigit()
                    .foregroundStyle(Machine.mutedOnScreen)
            }
        }
        .padding(.top, isCompact ? 0 : 3)
    }

    private var lyrics: some View {
        VStack(spacing: 0) {
            if !isLyricsFolded {
                LyricsView(
                    lyrics: store.lyrics, error: store.lyricsError, playback: store.playback,
                    readAt: store.playbackReadAt, onSeek: { store.seek(to: $0) })
            }

            HStack {
                Button {
                    withAnimation(.easeInOut(duration: 0.2)) { isLyricsFolded.toggle() }
                } label: {
                    HStack(spacing: 5) {
                        Text("Lyrics")
                        Image(systemName: "chevron.down")
                            .font(.system(size: 8, weight: .medium))
                            .rotationEffect(.degrees(isLyricsFolded ? 0 : 180))
                    }
                    .contentShape(Rectangle())
                }
                .buttonStyle(.plain)
                .help(isLyricsFolded ? "Show" : "Hide")
                Spacer()
                if !isLyricsFolded, let lyrics = store.lyrics, let url = URL(string: lyrics.url) {
                    Link("\(lyrics.source) ↗", destination: url).textCase(nil)
                }
            }
            .font(.machine(11))
            .foregroundStyle(Machine.mutedOnScreen)
            .tint(Machine.mutedOnScreen)
            .padding(.top, 8)
        }
        .overlay(alignment: .top) { Rectangle().fill(Machine.lineOnScreen).frame(height: 1) }
        .padding(.top, 12)
    }

    private func jump() {
        if let draggedMs { store.seek(to: Int(draggedMs)) }
        draggedMs = nil
    }

    private static func format(_ milliseconds: Double) -> String {
        let seconds = max(0, Int(milliseconds / 1000))

        return String(format: "%d:%02d", seconds / 60, seconds % 60)
    }
}
