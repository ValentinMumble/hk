import AppKit
import SwiftUI

/// The player: the Connect device, the song, the next one, the square keys and the volume knob. Folds into a small player,
/// and can stay on screen in a floating window (pinned).
struct SpotifyCard: View {
    @Bindable var store: Store
    /// Shown in the floating window rather than under the menu bar icon.
    var isPinned = false
    @AppStorage("spotifyCompact") private var isCompact = false
    @Environment(\.openWindow) private var openWindow
    @Environment(\.dismissWindow) private var dismissWindow

    var body: some View {
        if isCompact { compactPlayer } else { fullPlayer }
    }

    /// The song on one line, then previous, play and next, the volume as a row of bars, and the window's keys.
    private var compactPlayer: some View {
        VStack(spacing: 8) {
            SongDeck(store: store, isCompact: true)
            HStack(spacing: 10) {
                HStack(spacing: 4) {
                    previousKey(height: 30)
                    playKey(height: 30)
                    nextKey(height: 30)
                }
                .frame(width: 118)
                TickBar(
                    value: store.volume / 100, count: 24,
                    onDrag: { value in
                        store.isDraggingVolume = true
                        store.volume = value * 100
                    }, onEnd: { setVolume(isEditing: false) }
                )
                .disabled(!store.hasVolume)
                .tip("Volume")
                HStack(spacing: 4) {
                    sizeKey
                    pinKey
                }
            }
        }
    }

    private var fullPlayer: some View {
        VStack(spacing: 11) {
            HStack(spacing: 4) {
                deviceMenu
                Spacer(minLength: 8)
                chargeKey
                cdKey
                sizeKey
                pinKey
                IconKey(symbol: "gearshape", help: "Settings") { store.isEditingSettings = true }
            }

            SongDeck(store: store)

            if let upNext = store.upNext {
                upNextMenu(upNext)
            } else if store.piCD != nil {
                // Its place is kept while the CD's next song is not known, so the panel does not jump
                nextLine(" ").hidden()
            }

            HStack(spacing: 10) {
                VStack(spacing: 6) {
                    HStack(spacing: 4) {
                        likeKey
                        if let heard = store.piCD {
                            recheckKey(heard)
                            tracksMenu(heard.song?.disc)
                        } else {
                            if store.hasAgent { radioKey }
                            playlistMenu
                        }
                        if store.hasAgent { clipKey }
                    }
                    HStack(spacing: 4) {
                        previousKey()
                        playKey()
                        if store.piCD != nil { stopKey }
                        nextKey()
                    }
                }
                volume
            }
        }
    }

    /// The next song; a click lists the queue, or the CD's tracks, to pick another one.
    private func upNextMenu(_ upNext: QueuedTrack) -> some View {
        Menu {
            if let disc = store.piCD?.song?.disc {
                trackChoices(disc)
            } else {
                SwiftUI.Section("Up next") {
                    ForEach(Array(store.queue.enumerated()), id: \.offset) { _, song in
                        Button("\(song.name) · \(song.artists)") { store.skip(to: song) }
                    }
                }
                .textCase(nil)
            }
        } label: {
            nextLine("\(upNext.name) · \(upNext.artists)")
        }
        .menuStyle(.button)
        .menuIndicator(.hidden)
        .buttonStyle(PrintStyle())
        .tip("Up next: \(upNext.name), \(upNext.artists)")
        .onHover { isInside in
            if isInside { store.refreshQueue() }
        }
    }

    private func nextLine(_ song: String) -> some View {
        HStack(spacing: 8) {
            Text("Next").printed().foregroundStyle(Machine.muted)
            Text(song).textCase(nil)
            Spacer(minLength: 0)
        }
        .font(.words(12))
        .lineLimit(1)
    }

    /// The volume in red digits between its two keys, over the knob.
    private var volume: some View {
        VStack(spacing: 8) {
            HStack(alignment: .bottom, spacing: 4) {
                IconKey(symbol: "minus", help: "Volume down", height: 26) { store.stepVolume(up: false) }
                Readout(label: "Volume", text: String(format: "%03d", Int(store.volume.rounded())), height: 14)
                IconKey(symbol: "plus", help: "Volume up", height: 26) { store.stepVolume(up: true) }
            }
            Knob(value: $store.volume, onEditing: setVolume(isEditing:))
                .opacity(store.hasVolume ? 1 : 0.4)
                .tip("Volume: drag up or down")
                .accessibilityElement()
                .accessibilityLabel("Volume")
                .accessibilityValue("\(Int(store.volume.rounded()))")
                .accessibilityAdjustableAction { store.stepVolume(up: $0 == .increment) }
        }
        .disabled(!store.hasVolume)
    }

    /// Holds the reads off while the volume moves, and sends it once let go.
    private func setVolume(isEditing: Bool) {
        store.isDraggingVolume = isEditing
        if !isEditing { store.commitVolume() }
    }

    // MARK: Keys

    private var likeKey: some View {
        let isLiked = store.playback?.track?.saved == true

        return IconKey(
            symbol: isLiked ? "heart.fill" : "heart", help: "Like", word: "Like", plastic: isLiked ? .orange : .grey,
            isOn: isLiked, height: 49, isWide: true, action: store.toggleLike
        )
        // A song heard with the mic and not found on Spotify cannot be liked
        .disabled(store.playback?.track == nil || store.playback?.track?.id.hasPrefix("cd:") == true)
    }

    private func previousKey(height: CGFloat = 49) -> some View {
        IconKey(
            symbol: "backward.fill", help: "Previous", plastic: .black, height: height, isWide: true,
            action: store.previous)
    }

    private func playKey(height: CGFloat = 49) -> some View {
        IconKey(
            symbol: store.playback?.isPlaying == true ? "pause.fill" : "play.fill", help: "Play or pause",
            plastic: .blue, height: height, isWide: true, action: store.togglePlay
        )
        // The CD takes a few seconds to start: a second press would pause it
        .disabled(store.piCD?.isStarting == true)
    }

    /// While a CD plays: back to the start of its track, and twice to the start of the disc.
    private var stopKey: some View {
        IconKey(symbol: "stop.fill", help: "Stop the CD", plastic: .black, height: 49, isWide: true) {
            store.pressCD("stop")
        }
    }

    /// In the radio's place while a CD plays: a wrong song, or the last one still shown. Nothing to ask again while the Pi
    /// already listens.
    private func recheckKey(_ heard: HeardNow) -> some View {
        IconKey(symbol: "arrow.clockwise", help: "Name the song again", word: "Recheck", height: 49, isWide: true) {
            store.pressCD("recheck")
        }
        .disabled(!heard.isPlaying || (heard.song == nil && !heard.isUnknown))
    }

    /// In the playlists' place while a CD plays: its tracks, to pick one, or the owner's CDs, to say which one it is.
    private func tracksMenu(_ disc: HeardNow.Disc?) -> some View {
        Menu {
            if let disc {
                trackChoices(disc)
                Menu("Another CD") { cdChoices }
            } else {
                cdChoices
            }
        } label: {
            KeyFace(
                symbol: disc == nil ? "opticaldisc" : "list.number", word: disc == nil ? "Pick CD" : "Tracks")
        }
        .menuStyle(.button)
        .menuIndicator(.hidden)
        .buttonStyle(KeyStyle(height: 49, isWide: true))
        .disabled(disc == nil && store.cds.isEmpty)
        .tip(disc == nil ? "Say which of your CDs plays" : "The CD's tracks")
    }

    /// The CD's tracks, with a tick on the one that plays.
    private func trackChoices(_ disc: HeardNow.Disc) -> some View {
        SwiftUI.Section(disc.heading) {
            ForEach(Array(disc.tracks.enumerated()), id: \.offset) { index, track in
                // A toggle for its tick
                Toggle(
                    String(format: "%02d  ", index + 1) + track.title
                        + (track.artist == disc.artist ? "" : " · \(track.artist)"),
                    isOn: Binding(
                        get: { index == disc.at },
                        set: { _ in if index != disc.at { store.pressCD("track/\(index)") } }))
            }
        }
        .textCase(nil)
    }

    /// The owner's CDs, those whose songs are as long as the ones just heard first.
    @ViewBuilder private var cdChoices: some View {
        let likely = store.cds.filter(\.isLikely)
        let others = store.cds.filter { !$0.isLikely }

        if !likely.isEmpty {
            SwiftUI.Section("Likely, by length") { ForEach(likely, content: cdChoice) }.textCase(nil)
        }
        SwiftUI.Section(likely.isEmpty ? "Your CDs" : "Others") { ForEach(others, content: cdChoice) }.textCase(nil)
    }

    private func cdChoice(_ cd: CDChoice) -> some View {
        Button(cd.name) { store.pressCD("disc/\(cd.id)") }
    }

    private func nextKey(height: CGFloat = 49) -> some View {
        IconKey(
            symbol: "forward.fill", help: "Next", plastic: .black, height: height, isWide: true, action: store.next)
    }

    private var sizeKey: some View {
        IconKey(
            symbol: isCompact ? "arrow.up.left.and.arrow.down.right" : "arrow.down.right.and.arrow.up.left",
            help: isCompact ? "Full player" : "Small player"
        ) {
            withAnimation(.easeInOut(duration: 0.2)) { isCompact.toggle() }
        }
    }

    /// Charges the CD player on the Pi's USB, or stops. Only there with a player to charge.
    @ViewBuilder private var chargeKey: some View {
        if let isCharging = store.isCDCharging {
            IconKey(
                symbol: isCharging ? "bolt.fill" : "bolt",
                help: isCharging ? "Stop charging the CD player" : "Charge the CD player",
                plastic: isCharging ? .orange : .grey, isOn: isCharging, action: store.toggleCDCharging)
        }
    }

    /// Listens to the CD player through the Mac's sound input and follows its song, or listens again to catch up.
    private var cdKey: some View {
        Button {
            Task { await store.listenToCD() }
        } label: {
            if store.isListening {
                ProgressView().controlSize(.mini)
            } else {
                KeyFace(symbol: "mic", word: nil, size: 12)
                    .foregroundStyle(store.cdSong != nil ? KeyStyle.Plastic.orange.print : KeyStyle.Plastic.grey.print)
            }
        }
        .buttonStyle(KeyStyle(plastic: store.cdSong != nil ? .orange : .grey, isOn: store.cdSong != nil, height: 28))
        .disabled(store.isListening || store.piCD != nil)
        .tip(
            store.cdSong != nil
                ? "Listen again, to catch up with the song" : "Name the song this Mac's mic hears, with its lyrics")
    }

    /// Keeps the panel on screen in a floating window, or closes that window.
    private var pinKey: some View {
        IconKey(
            symbol: isPinned ? "pin.fill" : "pin", help: isPinned ? "Unpin" : "Keep on screen",
            plastic: isPinned ? .orange : .grey, isOn: isPinned
        ) {
            if isPinned {
                dismissWindow(id: HKMenuApp.pinnedWindowID)
            } else {
                // The menu bar panel is the key window here: it closes, and the floating window takes its place
                let panel = NSApp.keyWindow
                openWindow(id: HKMenuApp.pinnedWindowID)
                NSApp.activate()
                panel?.close()
            }
        }
    }

    /// The song's video clip in its own window, or closes it.
    private var clipKey: some View {
        IconKey(
            symbol: store.isShowingClip ? "video.fill" : "video",
            help: store.isShowingClip ? "Close the video clip" : store.hasNoClip ? "No video clip" : "Video clip",
            word: "Clip",
            plastic: store.isShowingClip ? .orange : .grey, isOn: store.isShowingClip, height: 49, isWide: true
        ) {
            if store.isShowingClip {
                dismissWindow(id: HKMenuApp.clipWindowID)
            } else {
                openWindow(id: HKMenuApp.clipWindowID)
            }
        }
        .disabled((store.clipSong == nil || store.hasNoClip) && !store.isShowingClip)
    }

    /// Queues songs like this one; spins while the agent finds them.
    private var radioKey: some View {
        Button(action: store.startRadio) {
            if store.isRadioBusy {
                ProgressView().controlSize(.small)
            } else {
                KeyFace(symbol: "dot.radiowaves.left.and.right", word: "Radio")
            }
        }
        .buttonStyle(KeyStyle(height: 49, isWide: true))
        .disabled(store.playback?.track == nil || store.isRadioBusy)
        .tip("Queue songs like this one")
        .accessibilityLabel("Queue songs like this one")
    }

    /// Plays a playlist or Liked Songs; the list is read when the pointer reaches it.
    private var playlistMenu: some View {
        Menu {
            Group {
                if store.playlists.isEmpty {
                    Text("Loading playlists…")
                }
                ForEach(store.playlists) { playlist in
                    Button(playlist.name) { store.play(playlist) }
                }
            }
            .textCase(nil)
        } label: {
            KeyFace(symbol: "music.note.list", word: "Lists")
        }
        .menuStyle(.button)
        .menuIndicator(.hidden)
        .buttonStyle(KeyStyle(height: 49, isWide: true))
        .tip("Playlists")
        .onHover { isInside in
            if isInside { store.loadPlaylists() }
        }
    }

    /// Printed like the machine's sockets: where the sound goes, as a native menu of the other devices; the list is read when the pointer reaches it.
    private var deviceMenu: some View {
        Menu {
            Group {
                if store.cdSong != nil || store.piCD != nil {
                    Button("Back to Spotify", action: store.stopFollowingCD)
                    Divider()
                }
                if store.devices.isEmpty && store.otherSpeakers.isEmpty {
                    Text("Looking for devices…")
                }
                ForEach(store.devices) { device in
                    // A toggle for its tick: macOS does not show an icon here
                    Toggle(
                        device.name,
                        isOn: Binding(
                            get: { device.id == store.playback?.device?.id }, set: { _ in store.transfer(to: device) }))
                }
                if !store.otherSpeakers.isEmpty {
                    SwiftUI.Section("On the Wi-Fi, pick it in Spotify") {
                        ForEach(store.otherSpeakers, id: \.self) { name in
                            Button(name, action: store.openSpotify)
                        }
                    }
                }
                // Always there: Volumio needs it most when it stops answering, and the agent restarts it all the same
                if store.hasAgent {
                    Divider()
                    Button(
                        store.isRestartingVolumio ? "Restarting Volumio…" : "Restart Volumio",
                        action: store.restartVolumio
                    )
                    .disabled(store.isRestartingVolumio)
                }
            }
            .textCase(nil)
        } label: {
            HStack(spacing: 8) {
                if let heard = store.piCD {
                    // Not Spotify: said in large, with its light
                    Led(isOn: heard.isPlaying)
                } else {
                    // Centred, the small capitals sit above the name's line: down onto it (a menu's label ignores baselines)
                    Text("Output").printed().foregroundStyle(Machine.muted).offset(y: 2)
                }
                HStack(spacing: 5) {
                    if store.piCD != nil {
                        Text(HeardNow.playerName).printed(16)
                    } else {
                        Text(store.cdSong != nil ? "From 🎤" : store.playback?.device?.name ?? "No device")
                            .font(.words(13))
                            .lineLimit(1)
                            .textCase(nil)
                    }
                    Image(systemName: "chevron.down")
                        .font(.system(size: 7, weight: .medium))
                        .foregroundStyle(Machine.muted)
                }
            }
        }
        .menuStyle(.button)
        .menuIndicator(.hidden)
        .buttonStyle(PrintStyle())
        .tip(store.piCD != nil ? "The CD player: back to Spotify, or its devices" : "Spotify device")
        .onHover { isInside in
            if isInside { store.loadDevices() }
        }
    }
}
