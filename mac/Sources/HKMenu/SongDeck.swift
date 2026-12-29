import AppKit
import SwiftUI

/// The song on the case: the cover as a disc lying open over its reader, the names, the time in red digits, where the
/// song is, and the lyrics on a black screen. The time, the bar and the lyrics follow the song with a local clock between
/// playback reads, so following along costs no request.
struct SongDeck: View {
    @Bindable var store: Store
    /// The one-line player: only the cover, the song and its time.
    var isCompact = false
    @AppStorage("lyricsFolded") private var isLyricsFolded = false
    /// The position under the pointer while dragging the bar or turning the disc, so the clock does not pull the bar back.
    @State private var draggedMs: Double?
    /// Where the pointer is around the disc, in degrees, and how far it has turned it since the click.
    @State private var gripAngle: Double?
    @State private var gripTurn = 0.0
    @State private var isDiscHeld = false
    @State private var discTurn = 0.0

    private static let discSize = 148.0
    /// How far a full turn of the disc moves the song.
    private static let turnMs = 30_000.0

    var body: some View {
        VStack(spacing: 11) {
            TimelineView(.periodic(from: .now, by: 0.5)) { context in
                let durationMs = Double(store.playback?.track?.durationMs ?? 0)
                let playingMs = store.playback?.positionMs(at: context.date, readAt: store.playbackReadAt) ?? 0
                let positionMs = min(durationMs, max(0, draggedMs ?? playingMs))

                if isCompact {
                    HStack(spacing: 10) {
                        openSpotify { disc.frame(width: 42, height: 42) }.zIndex(1)
                        openSpotify { names }
                        Digits(text: Self.format(positionMs), height: 14).padding(5).modifier(BlackWindow())
                    }
                } else {
                    VStack(spacing: 11) {
                        HStack(spacing: 12) {
                            deck(positionMs, of: durationMs).zIndex(1)
                            VStack(alignment: .leading, spacing: 0) {
                                openSpotify { names }
                                album
                                Spacer(minLength: 0)
                                readings(positionMs, of: durationMs)
                            }
                        }
                        .frame(height: Self.discSize)
                        .zIndex(1)
                        TickBar(
                            value: durationMs > 0 ? positionMs / durationMs : 0,
                            onDrag: { draggedMs = $0 * durationMs }, onEnd: jump
                        )
                        .disabled(store.playback?.track == nil)
                        .tip("Click to jump in the song")
                    }
                }
            }
            // The disc goes over the rest as it is changed
            .zIndex(1)

            // No lyrics without a song: they would only say so
            if !isCompact && store.playback?.track != nil { lyrics }
        }
    }

    /// A click only brings the Spotify app forward: opening the song would start it over.
    private func openSpotify(@ViewBuilder label: () -> some View) -> some View {
        Button(action: store.openSpotify) { label().contentShape(Rectangle()) }
            .buttonStyle(.plain)
            .tip("Open Spotify")
    }

    private var disc: some View {
        Disc(
            cover: store.cover, isCoverLoading: store.isCoverLoading, isSpinning: store.playback?.isPlaying == true,
            isEnding: store.isSongEnding, isHeld: isDiscHeld, turned: discTurn
        )
    }

    /// The disc, over the black reader at its left and the hollow that lets a finger lift it, both faint. A click opens
    /// Spotify, and turning the disc moves the song.
    private func deck(_ positionMs: Double, of durationMs: Double) -> some View {
        disc
            .frame(width: Self.discSize, height: Self.discSize)
            .overlay {
                DragSurface(
                    onDrag: { location, start, size in
                        turnDisc(to: location, from: start, in: size, at: positionMs, of: durationMs)
                    }, onEnd: releaseDisc
                )
                .clipShape(Circle())
                .tip("Turn to move in the song, click to open Spotify")
            }
            .padding(.leading, 12)
            .background(alignment: .topLeading) { Dish().frame(width: 42, height: 42).opacity(0.5) }
            .background(alignment: .leading) {
                UnevenRoundedRectangle(topLeadingRadius: 6, bottomLeadingRadius: 6)
                    .fill(LinearGradient(colors: Machine.reader, startPoint: .top, endPoint: .bottom))
                    .frame(width: 60, height: 46)
                    .opacity(0.5)
            }
    }

    private var names: some View {
        VStack(alignment: .leading, spacing: isCompact ? 1 : 2) {
            Text(store.playback?.track?.name ?? "Nothing playing")
                .font(.words(isCompact ? 14 : 20))
                .lineLimit(isCompact ? 1 : 2)
                // With an album under it too, it would be cut to one line
                .fixedSize(horizontal: false, vertical: true)
            HStack(spacing: 6) {
                if isCompact, let heard = store.piCD {
                    Led(isOn: heard.isPlaying)
                    Text(HeardNow.playerName).printed(11).foregroundStyle(Machine.ink)
                }
                Text(store.playback?.track?.artists ?? " ")
            }
            .font(.words(13))
            .foregroundStyle(Machine.muted)
            .lineLimit(1)
        }
        // The names of a song and its artists keep their capitals
        .textCase(nil)
        .multilineTextAlignment(.leading)
        .frame(maxWidth: .infinity, alignment: .leading)
    }

    /// The CD's album, under the names: a click shows it in Spotify.
    @ViewBuilder private var album: some View {
        if let album = store.piCD?.song?.albumName {
            Button(action: store.openAlbum) {
                Text(album).font(.words(13)).foregroundStyle(Machine.muted).lineLimit(1).textCase(nil)
                    .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            .padding(.top, 2)
            .tip("Show the album in Spotify")
        }
    }

    private func readings(_ positionMs: Double, of durationMs: Double) -> some View {
        let parts = Self.format(positionMs).split(separator: ":")
        let left = Self.format(durationMs - positionMs)
        // Each window filled with zeros, at least three places, as on a CD player
        let zeros = { (text: String, places: Int) in String(repeating: "0", count: max(0, places - text.count)) + text }

        return HStack(alignment: .bottom, spacing: 4) {
            Readout(label: "Min", text: zeros(String(parts[0]), 3))
            Readout(label: "Sec", text: zeros(String(parts[1]), 3))
            Readout(label: "Left", text: zeros(left, 5))
            Spacer(minLength: 4)
            Meter(isPlaying: store.playback?.isPlaying == true && !store.isSongEnding, volume: store.volume)
        }
    }

    private var lyrics: some View {
        VStack(spacing: 0) {
            if !isLyricsFolded {
                LyricsView(
                    lyrics: store.lyrics, error: store.lyricsError, playback: store.playback,
                    readAt: store.playbackReadAt, shift: store.lyricsShift, onSeek: { store.pickLine(at: $0) })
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
                .tip(isLyricsFolded ? "Show" : "Hide")
                Spacer()
                if !isLyricsFolded, let lyrics = store.lyrics, let url = URL(string: lyrics.url) {
                    Link("\(lyrics.source) ↗", destination: url).textCase(nil)
                }
            }
            .overlay { if !isLyricsFolded, store.lyrics?.synced?.isEmpty == false { lyricsShift } }
            .font(.words(11))
            .foregroundStyle(Machine.mutedOnScreen)
            .tint(Machine.mutedOnScreen)
            .padding(.vertical, 8)
        }
        .padding(.horizontal, 11)
        .foregroundStyle(Machine.onScreen)
        .background {
            RoundedRectangle(cornerRadius: 4)
                .fill(Machine.screen)
                .strokeBorder(Machine.screenEdge, lineWidth: 1)
                .background { RoundedRectangle(cornerRadius: 4).fill(Machine.shine).offset(y: 1) }
        }
    }

    /// Puts lyrics whose times are off back in step, for this song only.
    private var lyricsShift: some View {
        HStack(spacing: 0) {
            shiftButton("chevron.left", by: -1, "Lyrics 1 second back, when they run ahead of the song")
            // To a tenth: a clicked line rarely falls on a whole second
            let shift = (store.lyricsShift * 10).rounded() / 10
            Text(shift == 0 ? "0 s" : String(format: shift == shift.rounded() ? "%+.0f s" : "%+.1f s", shift))
                .foregroundStyle(shift == 0 ? Machine.mutedOnScreen : Machine.orangeOnScreen)
                .monospacedDigit()
                .frame(width: 42)
            shiftButton("chevron.right", by: 1, "Lyrics 1 second forward, when they are behind the song")
        }
    }

    private func shiftButton(_ symbol: String, by seconds: Double, _ help: String) -> some View {
        Button {
            store.moveLyrics(by: seconds)
        } label: {
            Image(systemName: symbol).font(.system(size: 10, weight: .medium)).frame(width: 28, height: 24)
        }
        .buttonStyle(PrintStyle())
        .tip(help)
        .accessibilityLabel(help)
    }

    /// Follows the pointer around the disc, the short way round between two moves.
    private func turnDisc(
        to location: CGPoint, from start: CGPoint, in size: CGSize, at positionMs: Double, of durationMs: Double
    ) {
        let fromMiddle = CGPoint(x: location.x - size.width / 2, y: location.y - size.height / 2)
        // Over the hub, a small move would be a wild turn
        let isOverHub = hypot(fromMiddle.x, fromMiddle.y) < size.width * 0.08
        let angle: Double? = isOverHub ? nil : atan2(fromMiddle.y, fromMiddle.x) * 180 / .pi
        let previous = location == start ? nil : gripAngle
        gripAngle = angle

        guard let angle, let previous, store.playback?.track != nil else { return }

        let degrees = (angle - previous).remainder(dividingBy: 360)
        gripTurn += degrees

        guard isDiscHeld || abs(gripTurn) > 4 else { return }

        isDiscHeld = true
        discTurn += degrees
        // A second before the end: at the very end, Spotify skips to the next song
        draggedMs = min(durationMs - 1000, max(0, (draggedMs ?? positionMs) + degrees / 360 * Self.turnMs))
    }

    private func releaseDisc() {
        if isDiscHeld { jump() } else { store.openSpotify() }
        gripAngle = nil
        gripTurn = 0
        isDiscHeld = false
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
