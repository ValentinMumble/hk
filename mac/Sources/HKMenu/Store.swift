import AppKit
import Observation
import SwiftUI

/// Everything the panel shows and does. The playback (with its cover and lyrics) is read when the agent says it changed
/// (the volume in Spotify, a song skipped on the phone), and once a minute in case a word of it got lost. Without the
/// agent's word, it is read every 20 seconds in the background and every 3 seconds while a panel is on screen. The amp
/// inputs and Hue scenes are read when the app starts, the panel opens or the settings change, and the rest only on a
/// click.
@MainActor
@Observable
final class Store {
    private(set) var agentURL = UserDefaults.standard.string(forKey: "agentURL") ?? ""
    private var token = Keychain.read(.agentToken)
    /// Spotify straight from this Mac, once signed in; until then the agent's Spotify session is used.
    private var spotify = SpotifyLogin.saved().map(SpotifyClient.init(login:))
    private(set) var isSigningIn = false
    @ObservationIgnored private var signIn: Task<Void, Never>?

    var playback: PlaybackState?
    /// When the playback was read, to follow the song between reads.
    private(set) var playbackReadAt = Date() { didSet { watchEnd() } }
    /// The song is in its last second: the disc slows down to a stop.
    private(set) var isSongEnding = false
    @ObservationIgnored private var endWatch: Task<Void, Never>?
    private(set) var lyrics: LyricsResult?
    /// The song heard from the CD player: while set, the panel follows it instead of Spotify.
    private(set) var cdSong: CDListener.Heard?
    private(set) var isListening = false
    @ObservationIgnored private var cdSongEndedAt: Date?
    /// The CD player plugged into the Pi, while the panel follows it instead of Spotify.
    private(set) var piCD: HeardNow?
    /// The last CD album found on Spotify, by the name asked for.
    @ObservationIgnored private var foundAlbum: (name: String, uri: String)?
    /// The owner's CDs, the likely ones first, to pick the one that plays.
    private(set) var cds: [CDChoice] = []
    @ObservationIgnored private var cdsReadAt = Date.distantPast
    /// Left for Spotify, until the CD is started again.
    @ObservationIgnored private var isPiCDLeft = false
    @ObservationIgnored private var wasPiCDPlaying = false
    /// The battery of the CD player on the Pi, charged only when asked; nil without a player to charge.
    private(set) var isCDCharging: Bool?
    private(set) var lyricsError: String?
    /// How far the lyrics were moved by hand, and the song they are of: another song starts without any.
    private var lyricsDelay: LyricsDelay?
    /// Goes up with each move made here: a delay read before it is out of date.
    private var lyricsMoves = 0
    /// Sent one at a time, so the last move is the one that stays.
    private var unsentLyricsDelay: LyricsDelay?
    private var isSendingLyricsDelay = false
    /// The song the lyrics (or their error) belong to, so a song without lyrics is not asked again on each open.
    private var lyricsTrackId: String?
    /// The songs after this one, read again for each new song, after a radio and when the pointer reaches them; only the
    /// next one for a CD on the Pi, whose tracks are in `piCD`.
    private(set) var queue: [QueuedTrack] = []
    var upNext: QueuedTrack? { queue.first }
    @ObservationIgnored private var queueTrackId: String?
    @ObservationIgnored private var queueReadAt: Date?
    /// Spotify's volume, 0 until a device is known.
    var volume = 0.0
    var sources: [String] = []
    private(set) var isRestartingVolumio = false
    var scenes: [HueScene] = []
    /// The last error, cleared by the next success.
    var message: String?
    /// A short confirmation, like the number of songs a radio queued.
    var notice: String?
    var isEditingSettings = false
    /// Spotify Connect devices for the device menu, read lightly: they come and go.
    private(set) var devices: [SpotifyDevice] = []
    @ObservationIgnored private var devicesReadAt: Date?
    /// Speakers seen on the Wi-Fi, whoever they are connected to.
    private var speakers: [String] = []
    @ObservationIgnored private let speakerFinder = SpeakerFinder()
    /// The device that played last: its volume shows while nothing plays.
    @ObservationIgnored private var lastDevice = UserDefaults.standard.string(forKey: "spotify.device")
    /// The user's playlists, Liked Songs first, for the playlists menu.
    private(set) var playlists: [SpotifyPlaylist] = []
    @ObservationIgnored private var playlistsReadAt: Date?
    /// The clip's window is open: its key closes it.
    var isShowingClip = false
    /// The last song's clip that was looked for, else why there is none.
    private(set) var foundClip: FoundClip?
    /// The song that played at the last read.
    @ObservationIgnored private var lastClipSong: ClipSong?
    /// A radio takes a few seconds to find and queue its songs.
    private(set) var isRadioBusy = false
    /// The playing song's cover.
    private(set) var cover: NSImage?
    /// The new song's cover is on its way: `cover` is still the previous song's.
    private(set) var isCoverLoading = false
    @ObservationIgnored private var coverAddress: String?
    /// The agent has a Hue bridge, added from the web app's settings. Kept, so the panel opens with the right cards.
    private(set) var hasHue = UserDefaults.standard.bool(forKey: "hasHue")
    /// The Hue lights, and whether the bridge answers (nil until the first read).
    private(set) var lights: [HueLight] = []
    private(set) var isHueReachable: Bool?
    /// Whether the amp answers (nil until the first check).
    private(set) var isAmpOnline: Bool?
    /// The amp cannot say which input it is on, so the last one picked here is remembered.
    private(set) var lastSource = UserDefaults.standard.string(forKey: "hk.source")

    /// Says when the playback, the CD or the lyrics' delay changed.
    @ObservationIgnored private lazy var changes = Changes { [weak self] changed in self?.readAgain(changed) }
    /// The last read of the playback asked for: an older one that answers after it says nothing new.
    @ObservationIgnored private var refreshTurn = 0
    @ObservationIgnored private var lastRefresh = Date.distantPast
    @ObservationIgnored private var hasRefreshFailed = false
    @ObservationIgnored private var settling: Task<Void, Never>?

    /// Without the agent's word: a few Spotify calls a minute, far under its limit (the web app reads every 2 seconds
    /// while open), and every 3 seconds while a panel is on screen.
    private static let prefetchInterval: Duration = .seconds(20)
    private static let liveInterval: Duration = .seconds(3)
    /// With it: once a minute, as the prefetches go by.
    private static let safetyInterval: TimeInterval = 55
    /// A volume set here is kept for a few seconds: a read made before Spotify applies it would move the slider back.
    private static let volumeHold: TimeInterval = 4
    /// While the volume slider is dragged, reads leave it alone.
    var isDraggingVolume = false
    @ObservationIgnored private var volumeSetAt = Date.distantPast
    /// Where the amp and lights cards keep whether they are folded.
    static let ampFoldedKey = "ampFolded"
    static let lightsFoldedKey = "lightsFolded"

    init() {
        Task { await Theme.shared.read() }
        Task { await loadLists() }
        changes.listen(to: agent)
        Task { [weak self] in
            while let self {
                if !self.isTold || self.hasRefreshFailed || Date().timeIntervalSince(self.lastRefresh) > Self.safetyInterval {
                    await self.refreshPlayback()
                    await self.refreshLyricsDelay()
                    self.loadDevices()
                }
                await self.checkUnfoldedDevices()
                try? await Task.sleep(for: Self.prefetchInterval)
            }
        }
        Task { [weak self] in
            while let self {
                try? await Task.sleep(for: Self.liveInterval)
                if Self.isPanelOnScreen {
                    if !self.isTold || self.hasRefreshFailed { await self.refreshPlayback() }
                    if !self.changes.follows.contains(.delay) { await self.refreshLyricsDelay() }
                    self.lookForClipAhead()
                }
            }
        }
    }

    /// The agent tells of both players, Spotify and the CD's: whichever plays, there is no need to ask.
    private var isTold: Bool { changes.follows.isSuperset(of: [.playback, .heard]) }

    /// The agent says something changed.
    private func readAgain(_ changed: Set<Changes.Change>) {
        // What the Pi hears waits while Spotify plays, but for the battery of its CD player
        let isAside = !changed.contains(.playback) && playback?.isPlaying == true && piCD == nil

        if !changed.isDisjoint(with: [.playback, .heard]), !isAside {
            Task {
                await refreshPlayback()
                // With nothing playing, the volume comes from the list of devices
                if changed.contains(.playback), playback?.isPlaying != true { loadDevices() }
            }
        }
        if changed.contains(.heard), isAside { loadCharge() }
        if changed.contains(.delay) { Task { await refreshLyricsDelay() } }
    }

    /// The menu bar panel or the pinned window is open and not hidden behind other windows. The menu bar's own
    /// status item window is always visible, so it does not count.
    private static var isPanelOnScreen: Bool {
        NSApp.windows.contains { window in
            window.isVisible && window.occlusionState.contains(.visible)
                && !window.className.hasPrefix("NSStatusBar")
        }
    }

    private var agent: Agent? {
        guard let url = URL(string: agentURL), url.scheme?.hasPrefix("http") == true, let token, !token.isEmpty else {
            return nil
        }

        return Agent(baseURL: url, token: token)
    }

    /// What a clip is looked for by.
    struct ClipSong: Equatable, Sendable {
        let title: String
        let artist: String
    }

    /// The playing song, on Spotify or on a CD; nil while it is not known.
    var clipSong: ClipSong? {
        guard let track = playback?.track, piCD == nil || piCD?.song != nil else { return nil }

        return ClipSong(title: track.name, artist: track.artists)
    }

    /// What was found for a song: its clip, else why there is none.
    struct FoundClip: Sendable {
        let song: ClipSong
        var clip: Clip?
        var message: String?
        var hasFailed = false
    }

    /// The playing song has no clip, or one that only plays on YouTube.
    var hasNoClip: Bool {
        guard let foundClip, foundClip.song == clipSong else { return false }

        return foundClip.clip == nil && !foundClip.hasFailed
    }

    /// Before it is asked for, so its key opens it at once or is off when there is none. A song that did not last from
    /// one read to the next is not worth a search, and a search that failed is made again only when asked for.
    private func lookForClipAhead() {
        let song = playback?.isPlaying == true ? clipSong : nil
        defer { lastClipSong = song }

        guard hasAgent, let song, song == lastClipSong, song != foundClip?.song else { return }

        Task { await lookForClip() }
    }

    /// Looks for the playing song's clip on YouTube, once a song. While the next song is not known, the last clip stays.
    func lookForClip() async {
        guard let song = clipSong else { return }

        if let foundClip, foundClip.song == song, !foundClip.hasFailed { return }

        foundClip = nil
        var found = FoundClip(song: song)

        do {
            guard let agent else { throw Agent.Failure(errorDescription: "The clips need the agent") }

            let lengthS = (playback?.track?.durationMs ?? 0) / 1000
            found.clip = try await agent.get(
                "/clip", ["title": song.title, "artist": song.artist, "lengthS": "\(lengthS)"])
            found.message = found.clip == nil ? "No video clip for \(song.title)" : nil
        } catch {
            found.message = error.localizedDescription
            found.hasFailed = true
        }

        guard !Task.isCancelled, clipSong == song else { return }

        foundClip = found
    }

    /// Its owner lets it play on YouTube only, which is told once it is loaded.
    func refuseClip() {
        foundClip?.clip = nil
        foundClip?.message = "YouTube does not let this clip play here"
    }

    private var player: (any SpotifyPlayer)? { spotify ?? agent }

    /// The player works, through this Mac's own Spotify login or the agent.
    var isConfigured: Bool { player != nil }
    /// The amp, the lights, the radio and Volumio's restart need the agent.
    var hasAgent: Bool { agent != nil }
    var isSignedInToSpotify: Bool { spotify != nil }

    // MARK: Reads

    func panelOpened() {
        speakerFinder.start { [weak self] names in self?.speakers = names }
        Task { await Theme.shared.read() }
        Task {
            await refreshPlayback()
            await loadLists()
            loadDevices()
            if playlists.isEmpty { loadPlaylists() }
            await checkUnfoldedDevices()
        }
    }

    /// A folded card is not checked: away from home its device cannot answer anyway. It is checked again on unfolding.
    private func checkUnfoldedDevices() async {
        if !UserDefaults.standard.bool(forKey: Self.lightsFoldedKey) { await loadLights() }
        if !UserDefaults.standard.bool(forKey: Self.ampFoldedKey) { await checkAmp() }
    }

    /// Looks for a bridge added or removed since the app started, then reads its lights.
    func checkHue() async {
        await loadLists()
        await loadLights()
    }

    /// Reads the lights quietly: when the bridge does not answer, the lights card says so.
    func loadLights() async {
        guard let agent, hasHue else { return }

        do {
            lights = try await agent.get("/hue/lights")
            isHueReachable = true
        } catch {
            isHueReachable = false
        }
    }

    func checkAmp() async {
        guard let agent else { return }

        do {
            try await agent.post("/hk/status")
            isAmpOnline = true
        } catch {
            isAmpOnline = false
        }
    }

    func refreshPlayback() async {
        guard let player, cdSong == nil else { return }

        refreshTurn += 1
        let turn = refreshTurn
        lastRefresh = Date()

        do {
            let state = try await player.state()
            guard turn == refreshTurn else { return }

            hasRefreshFailed = false
            // Spotify playing comes first; else the CD on the Pi, if there is one
            if await followPiCD(orSpotify: state) { return }
            playback = state
            playbackReadAt = Date()
            if let device = state.device {
                show(volume: device.volume)

                if device.name != lastDevice {
                    lastDevice = device.name
                    UserDefaults.standard.set(device.name, forKey: "spotify.device")
                }
            }
            message = nil

            if state.track?.artwork != coverAddress {
                coverAddress = state.track?.artwork
                isCoverLoading = true
                Task { await loadCover(state.track?.artwork) }
            }

            if state.track?.id != queueTrackId {
                queueTrackId = state.track?.id
                await loadQueue()
            }

            // Lyrics are read again only for a new song, starting from an empty view
            if state.track?.id != lyricsTrackId {
                clearLyrics()
                await loadLyrics(for: state.track)
            }
        } catch {
            guard turn == refreshTurn else { return }

            hasRefreshFailed = true
            show(error)
        }
    }

    /// Reads the playback once more after a change made here, when Spotify has had its time and `volumeHold` is over.
    private func readOnceSettled() {
        settling?.cancel()
        settling = Task { [weak self] in
            try? await Task.sleep(for: .seconds(Self.volumeHold + 0.5))
            guard !Task.isCancelled else { return }

            await self?.refreshPlayback()
        }
    }

    /// Says when the song's last second starts, then reads the next song as soon as it plays.
    private func watchEnd() {
        endWatch?.cancel()

        guard let playback, playback.isPlaying, let durationMs = playback.track?.durationMs, durationMs > 0 else {
            isSongEnding = false
            return
        }

        let left = (Double(durationMs) - playback.positionMs(at: .now, readAt: playbackReadAt)) / 1000
        isSongEnding = left <= Disc.secondsToStop

        guard left > 0 else { return }

        endWatch = Task { [weak self] in
            try? await Task.sleep(for: .seconds(max(0, left - Disc.secondsToStop)))
            guard !Task.isCancelled else { return }
            self?.isSongEnding = true

            // The Pi hears the CD's next track by itself
            if self?.piCD != nil { return }

            // A CD goes on to its next track: listen again once it has started
            if self?.cdSong != nil {
                try? await Task.sleep(for: .seconds(min(left, Disc.secondsToStop)))
                guard !Task.isCancelled, let self else { return }
                self.cdSongEndedAt = Date()
                self.playback?.isPlaying = false
                self.isSongEnding = false
                try? await Task.sleep(for: .seconds(4))
                guard !Task.isCancelled, self.cdSong != nil, Self.isPanelOnScreen else { return }
                await self.listenToCD()
                return
            }

            // Spotify takes a moment to start the next one
            try? await Task.sleep(for: .seconds(min(left, Disc.secondsToStop) + 0.5))
            guard !Task.isCancelled, Self.isPanelOnScreen else { return }
            // On its own: the read starts a new watch, which cancels this one
            Task { await self?.refreshPlayback() }
        }
    }

    /// Shows a volume just read, unless it is being changed here.
    private func show(volume read: Int) {
        guard !isDraggingVolume, Date().timeIntervalSince(volumeSetAt) > Self.volumeHold else { return }

        volume = Double(read)
    }

    /// Shows an error. When Spotify no longer takes this Mac's login, the agent's session takes over again.
    private func show(_ error: any Error) {
        if error is SpotifyClient.LoginExpired { signOutOfSpotify() }
        message = error.localizedDescription
    }

    /// Reads the queue quietly: when that fails, the card shows `kept`, or no up next.
    private func loadQueue(else kept: [QueuedTrack] = []) async {
        queueReadAt = Date()
        let list = (try? await player?.queue()) ?? kept

        // A CD may have started meanwhile
        if piCD == nil && cdSong == nil { queue = list }
    }

    /// Reads the queue for its menu when the pointer reaches it, at most every few seconds: songs may have been added
    /// from another device.
    func refreshQueue() {
        guard piCD == nil, cdSong == nil, Date().timeIntervalSince(queueReadAt ?? .distantPast) > 5 else { return }

        Task { await loadQueue(else: queue) }
    }

    /// Plays a song of the queue. Spotify cannot jump into it, so this skips one song at a time.
    func skip(to song: QueuedTrack) {
        // Looked for again: the queue may have moved on while its menu was open
        guard let index = queue.firstIndex(where: { $0.id == song.id }) else { return }

        notice = "⏭️ \(song.name)"
        clearLyrics()
        control(refreshing: true) { player in
            for _ in 0...index { try await player.next() }
        }
    }

    private func loadLyrics(for track: PlaybackState.Track?) async {
        do {
            lyrics = try await findLyrics(for: track)
            lyricsError = nil
        } catch {
            lyrics = nil
            lyricsError = error.localizedDescription
        }
        lyricsTrackId = track?.id
        await refreshLyricsDelay()
    }

    /// LRCLIB straight from this Mac once signed in to Spotify, then the agent, which also looks on Genius.
    private func findLyrics(for track: PlaybackState.Track?) async throws -> LyricsResult? {
        guard let track else { return nil }
        guard spotify != nil else { return try await agent?.get("/lyrics") }

        if let found = try? await Lrclib.lyrics(for: track) { return found }

        let query = ["artist": track.firstArtist, "title": track.name]

        guard var result: LyricsResult = try? await agent?.get("/lyrics", query) else {
            throw Lrclib.Failure(errorDescription: "No lyrics found for this song")
        }

        result.trackId = track.id

        return result
    }

    /// Back to the loader, for a new song: the previous song's words never show under it.
    private func clearLyrics() {
        lyrics = nil
        lyricsError = nil
        lyricsTrackId = nil
    }

    /// Loads the cover once per song.
    private func loadCover(_ address: String?) async {
        guard let address, let url = URL(string: address) else {
            cover = nil
            isCoverLoading = false
            return
        }

        let data = try? await URLSession.shared.data(from: url).0

        guard address == coverAddress else { return }

        // A cover that does not load leaves its place empty
        cover = data.flatMap(NSImage.init(data:))
        isCoverLoading = false
    }

    private func loadLists() async {
        guard let agent else { return }

        if let info: AgentInfo = try? await agent.get("/") {
            sources = info.sources
            hasHue = info.hue?.configured ?? true
            UserDefaults.standard.set(hasHue, forKey: "hasHue")
        }

        guard hasHue else {
            lights = []
            scenes = []
            isHueReachable = nil
            return
        }

        if let bridgeScenes: [HueScene] = try? await agent.get("/hue/scenes") { scenes = bridgeScenes }
    }

    // MARK: Settings

    /// Saves the agent URL and, when one is typed, the token. A pasted setup link fills both.
    func save(url input: String, token newToken: String) {
        var url = input.trimmingCharacters(in: .whitespacesAndNewlines)
        var token = newToken.trimmingCharacters(in: .whitespacesAndNewlines)

        if let link = SetupLink(url) {
            url = link.agent
            token = link.token
        }

        agentURL = url
        UserDefaults.standard.set(url, forKey: "agentURL")

        if !token.isEmpty {
            Keychain.save(token, as: .agentToken)
            self.token = token
        }

        isEditingSettings = false
        changes.listen(to: agent)
        Task {
            await loadLists()
            await refreshPlayback()
        }
    }

    /// Signs this Mac in to Spotify in the browser. The client ID comes from the agent unless one is typed. A second
    /// click starts over, for a browser tab closed too early.
    func signInToSpotify(clientId typed: String) {
        let previous = signIn
        previous?.cancel()
        isSigningIn = true
        signIn = Task {
            await previous?.value

            guard !Task.isCancelled else { return }

            isSigningIn = true

            do {
                let login = try await SpotifyLogin.signIn(clientId: try await clientId(typed: typed))
                login.save()
                spotify = SpotifyClient(login: login)
                isEditingSettings = false
                notice = "✅ Signed in to Spotify"
                playerChanged()
            } catch {
                if !Task.isCancelled { message = error.localizedDescription }
            }
            isSigningIn = false
        }
    }

    private func clientId(typed: String) async throws -> String {
        let typed = typed.trimmingCharacters(in: .whitespacesAndNewlines)

        if !typed.isEmpty { return typed }

        guard let clientId = try? await agent?.spotifyClientId() else {
            throw Agent.Failure(errorDescription: "The agent does not answer: paste the Spotify app's client ID")
        }

        return clientId
    }

    /// Forgets this Mac's login: the player goes back to the agent's session.
    func signOutOfSpotify() {
        if let spotify { Task { await spotify.signOut() } }
        spotify = nil
        playerChanged()
    }

    /// Reads everything again from the new player.
    private func playerChanged() {
        devicesReadAt = nil
        playlistsReadAt = nil
        Task {
            await refreshPlayback()
            loadDevices()
            loadPlaylists()
        }
    }

    // MARK: Actions

    /// Runs one Spotify command; `refreshing` reads the playback again a moment later, for a new song.
    private func control(
        refreshing: Bool = false, _ action: @escaping @Sendable (any SpotifyPlayer) async throws -> Void
    ) {
        run(player, refreshing: refreshing, action)
        readOnceSettled()
    }

    /// Runs one command on the amp or the lights, through the agent.
    private func home(_ action: @escaping @Sendable (Agent) async throws -> Void) {
        run(agent, refreshing: false, action)
    }

    private func run<Target: Sendable>(
        _ target: Target?, refreshing: Bool, _ action: @escaping @Sendable (Target) async throws -> Void
    ) {
        guard let target else {
            isEditingSettings = true
            return
        }

        Task {
            do {
                try await action(target)
                message = nil

                if refreshing {
                    try? await Task.sleep(for: .milliseconds(800))
                    await refreshPlayback()
                }
            } catch {
                show(error)
            }
        }
    }

    /// The speakers on the Wi-Fi that Spotify does not list. They have to be picked once in Spotify: that connects them
    /// to this account, and they join the devices.
    var otherSpeakers: [String] {
        // Some names have a no-break space, like "SoundTouch 30"
        let plain = { (name: String) in name.replacingOccurrences(of: "\u{00A0}", with: " ").lowercased() }
        let listed = Set((devices.map(\.name) + [playback?.device?.name].compactMap { $0 }).map(plain))

        return speakers.filter { !listed.contains(plain($0)) }
    }

    func openSpotify() {
        if let spotify = URL(string: "spotify:") { NSWorkspace.shared.open(spotify) }
    }

    /// Shows the CD's album in the Spotify app, or a search for it when it was not found there.
    func openAlbum() {
        guard let song = piCD?.song, let album = song.albumName else { return }

        let words = "\(song.artist) \(album)".addingPercentEncoding(withAllowedCharacters: .alphanumerics) ?? ""
        let uri = foundAlbum?.name == album ? foundAlbum?.uri : nil
        if let page = URL(string: uri ?? "spotify:search:\(words)") { NSWorkspace.shared.open(page) }
    }

    /// Reads the devices for the menu, at most every few seconds: on the first panel open and when the pointer
    /// reaches the menu, so the list is fresh by the time it opens.
    func loadDevices() {
        guard let player, Date().timeIntervalSince(devicesReadAt ?? .distantPast) > 5 else { return }

        devicesReadAt = Date()
        Task {
            guard let list = try? await player.devices() else { return }

            devices = list

            // With nothing playing, Spotify names no current device, but still lists the open ones with their volume
            if playback?.device == nil, let idle = list.first(where: { $0.name == lastDevice }) ?? list.first {
                show(volume: idle.volume)
            }
        }
        // With Spotify quiet, the playback's own read has just asked
        if piCD == nil, playback?.isPlaying == true || cdSong != nil { loadCharge() }
    }

    private func loadCharge() {
        Task {
            let reply: HeardReply? = try? await agent?.get("/heard")
            isCDCharging = reply?.isCharging
        }
    }

    /// Charges the CD player on the Pi's USB, or stops.
    func toggleCDCharging() {
        guard let agent, let isCharging = isCDCharging else { return }

        isCDCharging = !isCharging
        Task {
            do {
                try await agent.post("/cd/charge")
                message = nil
            } catch {
                isCDCharging = isCharging
                message = error.localizedDescription
            }
        }
    }

    /// Reads the playlists for the menu on the first panel open and when the pointer reaches it, at most once a minute.
    func loadPlaylists() {
        guard let player, Date().timeIntervalSince(playlistsReadAt ?? .distantPast) > 60 else { return }

        playlistsReadAt = Date()
        Task {
            if let list = try? await player.playlists() { playlists = list }
        }
    }

    func play(_ playlist: SpotifyPlaylist) {
        control(refreshing: true) { try await $0.play(contextUri: playlist.uri) }
    }

    /// Queues songs like the playing one, found by the agent through Deezer.
    func startRadio() {
        guard let agent, let track = playback?.track, !isRadioBusy else { return }

        isRadioBusy = true
        Task {
            defer { isRadioBusy = false }

            do {
                let reply = try await agent.post(
                    "/spotify/radio", json(["trackId": track.id]), reading: RadioReply.self)
                notice = "📻 \(reply.queued) songs like \(track.name) queued"
                message = nil
                await loadQueue()
            } catch {
                message = error.localizedDescription
            }
        }
    }

    /// Restarts Volumio's player and its AirPlay receiver, for an AirPlay session left "playing" that keeps Volumio
    /// from playing anything else. The restart takes a while, so the request waits up to 2 minutes.
    func restartVolumio() {
        guard let agent, !isRestartingVolumio else { return }

        isRestartingVolumio = true
        Task {
            defer { isRestartingVolumio = false }

            do {
                try await agent.post("/volumio/restart", timeout: 120)
                notice = "✅ Volumio restarted"
                message = nil
            } catch {
                message = error.localizedDescription
            }
        }
    }

    /// Jumps in the song, moving the local clock at once so the bar and lyrics follow without waiting for a read. With a
    /// CD, only the lyrics move: a click on the line being sung puts them in step, and they follow from there.
    func seek(to positionMs: Int) {
        // The CD player has no way to jump in a track
        guard piCD == nil else { return }

        playback?.progressMs = positionMs
        if cdSong != nil { playback?.isPlaying = true }
        playbackReadAt = Date()
        guard cdSong == nil else { return }

        control { try await $0.seek(toMs: positionMs) }
    }

    /// The line clicked, given as where the song would have to be: the song moves there, or the lyrics to the CD, which
    /// cannot be moved.
    func pickLine(at positionMs: Int) {
        guard piCD != nil, let playback else { return seek(to: positionMs) }

        moveLyrics(by: (Double(positionMs) - playback.positionMs(at: Date(), readAt: playbackReadAt)) / 1000)
    }

    // MARK: Lyrics delay

    /// What the lyrics' delay is kept by, the same on every HK; for a song this Mac hears itself, only here.
    private var lyricsSongId: String? {
        if cdSong != nil { return lyricsTrackId }
        guard piCD != nil else { return playback?.track?.id }

        return piCD?.song.map { song in "cd:\(song.key):\(song.since.map { String(Int($0)) } ?? "")" }
    }

    /// Seconds the time-coded lines are moved forward (or back, below 0), for this song only. Once put in step by hand,
    /// they stay so, whatever Shazam says.
    var lyricsShift: Double {
        guard let lyricsDelay, lyricsDelay.id == lyricsSongId else { return 0 }

        return lyricsDelay.delayS - (piCD?.song?.correctedS ?? 0)
    }

    func moveLyrics(by seconds: Double) {
        guard let id = lyricsSongId else { return }

        let delay = LyricsDelay(id: id, delayS: lyricsShift + seconds + (piCD?.song?.correctedS ?? 0))
        lyricsDelay = delay
        lyricsMoves += 1
        guard cdSong == nil, let agent else { return }

        unsentLyricsDelay = delay
        guard !isSendingLyricsDelay else { return }

        isSendingLyricsDelay = true
        Task {
            while let next = unsentLyricsDelay, let body = try? JSONEncoder().encode(next) {
                unsentLyricsDelay = nil
                // without the agent, it stays on this Mac
                try? await agent.post("/lyrics/delay", body)
            }
            isSendingLyricsDelay = false
        }
    }

    /// Moved on another HK meanwhile.
    private func refreshLyricsDelay() async {
        guard cdSong == nil, !isSendingLyricsDelay, lyrics?.synced?.isEmpty == false, let agent else { return }

        let movesBefore = lyricsMoves
        guard let read: LyricsDelay = try? await agent.get("/lyrics/delay"), let id = read.id else { return }

        if id == lyricsSongId, movesBefore == lyricsMoves { lyricsDelay = read }
    }

    // MARK: CD player

    /// Names the song the Mac hears, finds its lyrics and where it is in them, and follows it instead of Spotify.
    func listenToCD() async {
        guard !isListening else { return }

        isListening = true
        defer { isListening = false }

        do {
            guard let heard = try await CDListener.listen() else {
                notice = "Shazam did not know this song"
                return
            }

            await follow(heard)
        } catch {
            message = error.localizedDescription
        }
    }

    /// Spotify again: the CD is left alone.
    func stopFollowingCD() {
        leavePiCD()
        cdSong = nil
        cdSongEndedAt = nil
        playback = nil
        clearLyrics()
        Task { await refreshPlayback() }
    }

    /// Back to Spotify, until the CD plays again: it stops.
    private func leavePiCD() {
        guard let heard = piCD else { return }

        if heard.isPlaying { pressCD("stop") }
        piCD = nil
        queue = []
        isPiCDLeft = true
    }

    /// Shows the CD playing on the Pi, or just stopped, unless Spotify plays. False when there is none to show.
    private func followPiCD(orSpotify state: PlaybackState) async -> Bool {
        let askedAt = Date()
        let reply: HeardReply? = state.isPlaying ? nil : try? await agent?.get("/heard")
        // The Pi told its time halfway through the call, more or less
        let toldAt = askedAt.addingTimeInterval(Date().timeIntervalSince(askedAt) / 2)
        if let reply { isCDCharging = reply.isCharging }
        let heard = reply?.heard.flatMap { $0.isCd ? $0 : nil }
        let isPlaying = heard?.isPlaying ?? false
        if isPlaying && !wasPiCDPlaying { isPiCDLeft = false }
        wasPiCDPlaying = isPlaying

        // Heard with this Mac's own mic meanwhile: that one stays
        guard cdSong == nil else { return true }
        guard let reply, let heard, !isPiCDLeft else {
            if piCD != nil { queue = [] }
            piCD = nil
            return false
        }

        let song = heard.song
        let id = song.map { "cd:\($0.artist)|\($0.title)" } ?? "cd:"
        let isNew = piCD == nil || lyricsTrackId != id
        piCD = heard
        message = nil
        if let volume = heard.volume { show(volume: volume) }

        if isNew {
            clearLyrics()
            lyricsTrackId = id
            queueTrackId = nil
        }
        queue = song?.disc?.next.map { [QueuedTrack(id: "", name: $0.title, artists: $0.artist)] } ?? []

        // Without a song, the name says what goes on
        let known = isNew || song == nil ? nil : playback?.track
        playback = PlaybackState(
            isPlaying: isPlaying, progressMs: Int((song?.positionS ?? 0) * 1000), device: nil,
            track: known
                ?? PlaybackState.Track(
                    id: id, name: song?.title ?? (heard.isUnknown ? "Unknown track" : isPlaying ? "Listening…" : "CD"),
                    artists: song?.artist ?? " ", artwork: song?.artwork, durationMs: 0, saved: false))
        // The Pi's clock may be off from this one
        playbackReadAt = toldAt.addingTimeInterval(((song?.heardAt ?? reply.nowMs) - reply.nowMs) / 1000)

        if song?.artwork != coverAddress {
            coverAddress = song?.artwork
            isCoverLoading = true
            Task { await loadCover(song?.artwork) }
        }

        if isNew, song != nil, let track = playback?.track { Task { await completePiCD(track) } }
        if song?.disc == nil || cds.isEmpty { Task { await readCDs() } }

        return true
    }

    /// The CDs to pick from, ready before their menu opens. Which ones are likely changes as the songs end.
    private func readCDs() async {
        guard let agent, Date().timeIntervalSince(cdsReadAt) > 15 else { return }

        cdsReadAt = Date()
        if let found: [CDChoice] = try? await agent.get("/cds") { cds = found }
    }

    /// The words of the CD's song, its length, and the same song on Spotify, so the Like key likes it there.
    private func completePiCD(_ track: PlaybackState.Track) async {
        let sleeve = piCD?.song?.disc?.lengthS
        let album = piCD?.song?.albumName
        async let match = try? await player?.find(title: track.name, artist: track.firstArtist, album: album)
        let words = await words(of: track, sleeve: sleeve)
        let song = await match
        if let album, let uri = song?.foundAlbumUri { foundAlbum = (album, uri) }

        guard piCD != nil, lyricsTrackId == track.id else { return }

        lyrics = words
        lyricsError = words == nil ? "No lyrics found for this song" : nil
        playback?.track = PlaybackState.Track(
            id: song?.id ?? track.id, name: track.name, artists: track.artists, artwork: track.artwork,
            durationMs: words?.durationMs ?? Int((sleeve ?? 0) * 1000), saved: song?.saved ?? false)
        watchEnd()
        await refreshLyricsDelay()
    }

    /// The lyrics of a CD's song: LRCLIB, then the agent.
    private func words(of track: PlaybackState.Track, sleeve: Double? = nil) async -> LyricsResult? {
        if let found = try? await Lrclib.lyrics(for: track, sleeve: sleeve) { return found }

        guard let agent else { return nil }

        let query = ["artist": track.firstArtist, "title": track.name]
        var found = try? await agent.get("/lyrics", query) as LyricsResult
        found?.trackId = track.id

        return found
    }

    /// Presses a key of the CD player on the Pi: play (which also pauses), stop, next, previous, recheck (names
    /// the song again), track/4 (the disc's fifth track), disc/123-0 (the CD that plays, by its id) or volume/45.
    func pressCD(_ key: String) {
        guard let agent else { return }

        readOnceSettled()
        Task {
            do {
                try await agent.post("/cd/\(key)")
                message = nil
                try? await Task.sleep(for: .milliseconds(300))
                await refreshPlayback()
            } catch {
                message = error.localizedDescription
            }
        }
    }

    /// A song heard just after the last one ended started then, and the lyrics follow it. Otherwise Shazam cannot say
    /// where the song is: the lyrics wait, dimmed, for a click on the line being sung.
    private func follow(_ found: CDListener.Heard) async {
        var heard = found
        // On Spotify too, so the Like key likes it there
        let song = try? await player?.find(title: heard.title, artist: heard.artist, album: nil)
        if heard.artwork == nil { heard.artwork = song?.artwork }
        if heard.artwork == nil { heard.artwork = await CDListener.cover(of: heard) }
        let id = "cd:\(heard.artist)|\(heard.title)"
        let asked = PlaybackState.Track(
            id: id, name: heard.title, artists: heard.artist, artwork: heard.artwork, durationMs: 0, saved: false)
        let words = await words(of: asked)

        var progressMs: Int?
        if let ended = cdSongEndedAt, heard.at.timeIntervalSince(ended) < 60 {
            progressMs = Int(heard.at.timeIntervalSince(ended) * 1000)
        } else if words?.synced?.isEmpty == false {
            notice = "Click the line being sung to follow along"
        }

        cdSong = heard
        cdSongEndedAt = nil
        queue = []
        queueTrackId = nil
        lyrics = words
        lyricsError = words == nil ? "No lyrics found for this song" : nil
        lyricsTrackId = id
        playback = PlaybackState(
            isPlaying: progressMs != nil, progressMs: progressMs ?? 0, device: nil,
            track: PlaybackState.Track(
                id: song?.id ?? id, name: heard.title, artists: heard.artist, artwork: heard.artwork,
                durationMs: words?.durationMs ?? 0, saved: song?.saved ?? false))
        playbackReadAt = heard.at
        message = nil
        if heard.artwork != coverAddress {
            coverAddress = heard.artwork
            isCoverLoading = true
            Task { await loadCover(heard.artwork) }
        }
    }

    /// Moves Spotify to the device, playing if it was playing.
    func transfer(to device: SpotifyDevice) {
        if cdSong != nil || piCD != nil {
            leavePiCD()
            cdSong = nil
            playback = nil
            clearLyrics()
        }
        guard device.id != playback?.device?.id else { return }

        let play = playback?.isPlaying ?? false
        control(refreshing: true) { try await $0.transfer(to: device.id, play: play) }
    }

    func togglePlay() {
        if piCD != nil { return pressCD("play") }

        let isPlaying = playback?.isPlaying ?? false
        // The CD player is paused on its own keys: the lyrics just stop and go on here
        if cdSong != nil, let playback {
            self.playback?.progressMs = Int(playback.positionMs(at: .now, readAt: playbackReadAt))
            self.playback?.isPlaying = !isPlaying
            playbackReadAt = Date()
            return
        }

        playback?.isPlaying = !isPlaying
        watchEnd()
        control { try await isPlaying ? $0.pause() : $0.resume() }
    }

    func next() {
        if piCD != nil { return pressCD("next") }

        if cdSong != nil { cdSong = nil }
        clearLyrics()
        control(refreshing: true) { try await $0.next() }
    }

    func previous() {
        if piCD != nil { return pressCD("previous") }

        if cdSong != nil { cdSong = nil }
        clearLyrics()
        control(refreshing: true) { try await $0.previous() }
    }

    /// Spotify's volume, or the Pi's while it plays a CD.
    var hasVolume: Bool { piCD.map { $0.volume != nil } ?? (playback?.device != nil) }

    /// One press of a volume key. The web app and the Mac's volume keys (hk-keys) move by as much.
    private static let volumeStep = 3.0

    func stepVolume(up: Bool) {
        volume = min(100, max(0, volume + (up ? Self.volumeStep : -Self.volumeStep)))
        commitVolume()
    }

    func commitVolume() {
        volumeSetAt = Date()
        let percent = Int(volume.rounded())
        if piCD != nil { return pressCD("volume/\(percent)") }

        control { try await $0.setVolume(percent) }
    }

    func toggleLike() {
        guard let track = playback?.track else { return }

        let saved = !track.saved
        playback?.track?.saved = saved
        control { try await $0.like(track.id, saved: saved) }
    }

    func amp(_ command: String) {
        home { try await $0.post("/hk/\(command)") }
    }

    func ampSource(_ source: String) {
        lastSource = source
        UserDefaults.standard.set(source, forKey: "hk.source")
        home { try await $0.post("/hk/source", json(["source": source])) }
    }

    /// Flips a light at once; the next read of the lights confirms it.
    func toggle(_ light: HueLight) {
        if let index = lights.firstIndex(where: { $0.id == light.id }) { lights[index].on.toggle() }
        home { try await $0.post("/hue/lights/\(light.id)/toggle") }
    }

    func recall(_ scene: HueScene) {
        home { try await $0.post("/hue/scenes/\(scene.id)") }
    }

    func lightsOff() {
        for index in lights.indices { lights[index].on = false }
        home { try await $0.post("/hue/all", json(["on": false])) }
    }
}
