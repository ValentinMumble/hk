import SwiftUI

/// The playing song's lyrics, on the screen. Time-coded lines follow the song with a local clock while
/// the panel is open: the position comes from the last playback read, so following along costs no request.
struct LyricsView: View {
    let lyrics: LyricsResult?
    let error: String?
    let playback: PlaybackState?
    let readAt: Date
    /// Seconds the lines are moved forward (or back, below 0).
    let shift: Double
    /// A clicked line moves the song there, which also puts lyrics that drifted back in step.
    let onSeek: (Int) -> Void

    /// Lines light up a little early: reading takes a moment, and the position is only estimated.
    private static let leadMs = 300.0
    /// About eight lines.
    private static let height = 244.0

    var body: some View {
        Group {
            if let lyrics {
                if lyrics.instrumental {
                    note("Instrumental")
                } else if let lines = lyrics.synced, !lines.isEmpty {
                    TimelineView(.periodic(from: .now, by: 0.25)) { context in
                        SyncedLyrics(
                            lines: lines, current: currentLine(lines, at: position(at: context.date)),
                            onSeek: { onSeek(max(0, $0 - Int(shift * 1000))) })
                    }
                } else {
                    ScrollView {
                        Text(lyrics.lyrics)
                            .font(.words(18))
                            .lineSpacing(6)
                            .multilineTextAlignment(.center)
                            .frame(maxWidth: .infinity)
                            .padding(.vertical, 28)
                    }
                }
            } else if let error {
                note(error)
            } else {
                ProgressView().controlSize(.small).environment(\.colorScheme, .dark)
                    .frame(maxWidth: .infinity, maxHeight: .infinity)
            }
        }
        // The words keep their capitals
        .textCase(nil)
        // A fresh view for each song, so its lyrics start at the top
        .id(lyrics?.trackId)
        .frame(height: Self.height)
        .opacity(isPlaying ? 1 : 0.4)
        .animation(.easeInOut(duration: 0.3), value: isPlaying)
        // The lines fade out at the top and bottom edges
        .mask {
            LinearGradient(
                stops: [
                    .init(color: .clear, location: 0), .init(color: .black, location: 0.14),
                    .init(color: .black, location: 0.86), .init(color: .clear, location: 1),
                ], startPoint: .top, endPoint: .bottom)
        }
    }

    /// The lyrics are dim while the song is paused.
    private var isPlaying: Bool { playback?.isPlaying == true }

    private func note(_ text: String) -> some View {
        Text(text)
            .font(.words(13))
            .foregroundStyle(Machine.mutedOnScreen)
            .multilineTextAlignment(.center)
            .frame(maxWidth: .infinity, maxHeight: .infinity)
    }

    private func position(at date: Date) -> Double {
        guard let playback else { return 0 }

        return playback.positionMs(at: date, readAt: readAt) + Self.leadMs + shift * 1000
    }

    /// Index of the line playing at `positionMs`, or -1 before the first one.
    private func currentLine(_ lines: [LyricsResult.Line], at positionMs: Double) -> Int {
        lines.lastIndex { Double($0.timeMs) <= positionMs } ?? -1
    }
}

/// Time-coded lines, the current one orange and kept in the middle; a click on a line plays from there.
private struct SyncedLyrics: View {
    let lines: [LyricsResult.Line]
    let current: Int
    let onSeek: (Int) -> Void

    var body: some View {
        ScrollViewReader { proxy in
            ScrollView {
                VStack(spacing: 8) {
                    ForEach(lines.indices, id: \.self) { index in
                        Button {
                            onSeek(lines[index].timeMs)
                        } label: {
                            Text(lines[index].text.isEmpty ? "♪" : lines[index].text)
                                .font(.words(18))
                                .foregroundStyle(index == current ? Machine.orangeOnScreen : Machine.mutedOnScreen)
                                .multilineTextAlignment(.center)
                                .frame(maxWidth: .infinity)
                                .contentShape(Rectangle())
                        }
                        .buttonStyle(.plain)
                        .tip("Play from here")
                        .id(index)
                    }
                }
                // Room to bring the first and last lines to the middle
                .padding(.vertical, 110)
            }
            .onChange(of: current, initial: true) { _, line in
                guard line >= 0 else { return }

                withAnimation(.easeInOut(duration: 0.3)) { proxy.scrollTo(line, anchor: .center) }
            }
        }
    }
}
