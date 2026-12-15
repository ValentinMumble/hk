import AppKit
import SwiftUI

/// The player: the screen, the next song, the square keys, the volume knob and the Connect device. Folds into a small
/// player, and can stay on screen in a floating window (pinned).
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

    /// The song on a strip of screen, then previous, play and next, the volume as a row of bars, and the window's keys.
    private var compactPlayer: some View {
        VStack(spacing: 8) {
            SongScreen(store: store, isCompact: true)
            HStack(spacing: 10) {
                Bed {
                    previousKey(height: 30)
                    playKey(height: 30)
                    nextKey(height: 30)
                }
                .frame(width: 112)
                TickBar(
                    value: store.volume / 100, count: 24,
                    onDrag: { value in
                        store.isDraggingVolume = true
                        store.volume = value * 100
                    }, onEnd: { setVolume(isEditing: false) }
                )
                .disabled(store.playback?.device == nil)
                .help("Spotify volume")
                HStack(spacing: 6) {
                    sizeKey
                    pinKey
                }
            }
        }
    }

    private var fullPlayer: some View {
        VStack(spacing: 10) {
            HStack(spacing: 6) {
                logo
                Text("HK").font(.machine(20))
                Spacer()
                IconKey(
                    symbol: store.playback?.track?.saved == true ? "heart.fill" : "heart", help: "Like",
                    tint: store.playback?.track?.saved == true ? Machine.orange : Machine.ink, action: store.toggleLike
                )
                .disabled(store.playback?.track == nil)
                sizeKey
                pinKey
                IconKey(symbol: "gearshape", help: "Settings") { store.isEditingSettings = true }
            }

            SongScreen(store: store)

            if let upNext = store.upNext {
                HStack(spacing: 8) {
                    Text("Next").foregroundStyle(Machine.muted)
                    Text("\(upNext.name) · \(upNext.artists)").textCase(nil)
                    Spacer(minLength: 0)
                }
                .font(.machine(12))
                .lineLimit(1)
                .help("Up next: \(upNext.name), \(upNext.artists)")
            }

            Bed {
                if store.hasAgent { radioKey }
                previousKey()
                playKey()
                nextKey()
                playlistMenu
            }

            HStack(spacing: 14) {
                Knob(value: $store.volume, onEditing: setVolume(isEditing:))
                    .disabled(store.playback?.device == nil)
                    .opacity(store.playback?.device == nil ? 0.4 : 1)
                    .help("Spotify volume: drag up or down")
                    .accessibilityElement()
                    .accessibilityLabel("Spotify volume")
                    .accessibilityValue("\(Int(store.volume.rounded()))")
                    .accessibilityAdjustableAction { store.stepVolume(by: $0 == .increment ? 5 : -5) }
                VStack(spacing: 10) {
                    HStack(spacing: 6) {
                        Text("Volume").font(.machine(12)).foregroundStyle(Machine.muted)
                        Spacer()
                        Group {
                            IconKey(symbol: "minus", help: "Spotify volume down") { store.stepVolume(by: -5) }
                            IconKey(symbol: "plus", help: "Spotify volume up") { store.stepVolume(by: 5) }
                        }
                        .disabled(store.playback?.device == nil)
                        Digits(text: String(format: "%3d", Int(store.volume.rounded())), height: 16)
                            .padding(.horizontal, 7)
                            .padding(.vertical, 6)
                            .background(Machine.screen, in: .rect(cornerRadius: 4))
                    }
                    deviceMenu
                }
            }
        }
    }

    /// The knob of the family's icons.
    private var logo: some View {
        Circle()
            .fill(Machine.orange)
            .frame(width: 17, height: 17)
            .overlay {
                Capsule().fill(Color(rgb: 0x111212)).frame(width: 2.2, height: 7).offset(y: -3.5)
                    .rotationEffect(.degrees(40))
            }
            .accessibilityHidden(true)
    }

    /// Holds the reads off while the volume moves, and sends it once let go.
    private func setVolume(isEditing: Bool) {
        store.isDraggingVolume = isEditing
        if !isEditing { store.commitVolume() }
    }

    // MARK: Keys

    private func previousKey(height: CGFloat = 46) -> some View {
        PadKey(symbol: "backward.fill", help: "Previous", height: height, action: store.previous)
    }

    private func playKey(height: CGFloat = 46) -> some View {
        PadKey(
            symbol: store.playback?.isPlaying == true ? "pause.fill" : "play.fill", help: "Play or pause",
            plastic: .blue, height: height, action: store.togglePlay)
    }

    private func nextKey(height: CGFloat = 46) -> some View {
        PadKey(symbol: "forward.fill", help: "Next", height: height, action: store.next)
    }

    private var sizeKey: some View {
        IconKey(
            symbol: isCompact ? "arrow.up.left.and.arrow.down.right" : "arrow.down.right.and.arrow.up.left",
            help: isCompact ? "Full player" : "Small player"
        ) {
            withAnimation(.easeInOut(duration: 0.2)) { isCompact.toggle() }
        }
    }

    /// Keeps the panel on screen in a floating window, or closes that window.
    private var pinKey: some View {
        IconKey(
            symbol: isPinned ? "pin.fill" : "pin", help: isPinned ? "Unpin" : "Keep on screen",
            tint: isPinned ? Machine.orange : Machine.ink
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

    /// Queues songs like this one; spins while the agent finds them.
    private var radioKey: some View {
        Button(action: store.startRadio) {
            if store.isRadioBusy {
                ProgressView().controlSize(.small).environment(\.colorScheme, .dark)
            } else {
                Image(systemName: "dot.radiowaves.left.and.right")
            }
        }
        .buttonStyle(PadStyle())
        .disabled(store.playback?.track == nil || store.isRadioBusy)
        .help("Queue songs like this one")
        .accessibilityLabel("Queue songs like this one")
    }

    /// Plays a playlist or Liked Songs; the list is read when the pointer reaches it.
    private var playlistMenu: some View {
        Menu {
            if store.playlists.isEmpty {
                Text("Loading playlists…")
            }
            ForEach(store.playlists) { playlist in
                Button(playlist.name) { store.play(playlist) }
            }
        } label: {
            Image(systemName: "music.note.list")
        }
        .menuStyle(.button)
        .menuIndicator(.hidden)
        .buttonStyle(PadStyle(plastic: .grey))
        .help("Playlists")
        .onHover { isInside in
            if isInside { store.loadPlaylists() }
        }
    }

    /// The playing device as a native menu of the others; the list is read when the pointer reaches it.
    private var deviceMenu: some View {
        Menu {
            if store.devices.isEmpty {
                Text("Looking for devices…")
            }
            ForEach(store.devices) { device in
                Button {
                    store.transfer(to: device)
                } label: {
                    if device.isActive {
                        Label(device.name, systemImage: "checkmark")
                    } else {
                        Text(device.name)
                    }
                }
            }
            // Always there: Volumio needs it most when it stops answering, and the agent restarts it all the same
            if store.hasAgent {
                Divider()
                Button(
                    store.isRestartingVolumio ? "Restarting Volumio…" : "Restart Volumio", action: store.restartVolumio
                )
                .disabled(store.isRestartingVolumio)
            }
        } label: {
            HStack(spacing: 7) {
                Image(systemName: "hifispeaker").font(.system(size: 12))
                Text(store.playback?.device?.name ?? "No device")
                    .textCase(store.playback?.device == nil ? .lowercase : nil)
                Spacer(minLength: 0)
                Image(systemName: "chevron.down").font(.system(size: 9))
            }
        }
        .menuStyle(.button)
        .menuIndicator(.hidden)
        .buttonStyle(KeyStyle())
        .help("Spotify device")
        .onHover { isInside in
            if isInside { store.loadDevices() }
        }
    }
}
