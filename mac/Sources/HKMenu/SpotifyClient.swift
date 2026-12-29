import Foundation

/// Spotify's Web API, straight from this Mac with its own login, so the player works without the HK agent.
actor SpotifyClient: SpotifyPlayer {
    struct Failure: LocalizedError {
        let status: Int
        let errorDescription: String?
        var reason: String?
    }

    /// Spotify no longer accepts the login: only a new sign-in helps.
    struct LoginExpired: LocalizedError {
        var errorDescription: String? { "Spotify signed this Mac out, sign in again in the settings" }
    }

    private static let api = URL(string: "https://api.spotify.com/v1")!
    private static let timeout: TimeInterval = 10
    private static let renewalMargin: TimeInterval = 30

    private var login: SpotifyLogin
    /// One renewal at a time: each gives a new refresh token and ends the previous one.
    private var renewal: Task<Void, any Error>?
    /// Set when Spotify says too many requests came in: nothing is asked before then.
    private var pausedUntil = Date.distantPast
    /// Whether songs are in Liked Songs, remembered so that following the playback does not ask each time.
    private var savedSongs: [String: Bool] = [:]
    private var lastDeviceId: String?
    private var userId: String?
    private var isSignedOut = false

    init(login: SpotifyLogin) {
        self.login = login
    }

    // MARK: Reads

    func state() async throws -> PlaybackState {
        let data = try await send("GET", "/me/player")

        guard !data.isEmpty else { return .nothing }

        let raw = try Self.decode(RawPlayback.self, from: data)
        var state = raw.state
        if let device = state.device { lastDeviceId = device.id }
        // A failed look at Liked Songs only leaves the heart empty
        if let songId = raw.item?.id, state.track != nil {
            state.track?.saved = (try? await isSaved(songId)) ?? false
        }

        return state
    }

    func devices() async throws -> [SpotifyDevice] {
        try await rawDevices().compactMap { device in
            device.id.map { SpotifyDevice(id: $0, name: device.label, volume: device.volumePercent ?? 0) }
        }
    }

    func playlists() async throws -> [SpotifyPlaylist] {
        let reply: RawPlaylists = try await get("/me/playlists", ["limit": "50"])
        // Liked Songs is not a playlist, but the "collection" context plays it
        let liked = SpotifyPlaylist(
            id: "liked", uri: "spotify:user:\(try await currentUserId()):collection", name: "💚 Liked Songs")

        return [liked] + reply.items.compactMap { $0 }
    }

    func queue() async throws -> [QueuedTrack] {
        let reply: RawQueue = try await get("/me/player/queue")

        return (reply.queue ?? []).compactMap { $0 }.map {
            QueuedTrack(id: $0.songId, name: $0.name, artists: $0.artistNames)
        }
    }

    private func isSaved(_ songId: String) async throws -> Bool {
        if let saved = savedSongs[songId] { return saved }

        let reply: [Bool] = try await get("/me/tracks/contains", ["ids": songId])
        let saved = reply.first ?? false
        if savedSongs.count > 50 { savedSongs.removeAll() }
        savedSongs[songId] = saved

        return saved
    }

    private func currentUserId() async throws -> String {
        if let userId { return userId }

        let user: RawUser = try await get("/me")
        userId = user.id

        return user.id
    }

    private func rawDevices() async throws -> [RawDevice] {
        let reply: RawDevices = try await get("/me/player/devices")

        return reply.devices
    }

    // MARK: Commands

    func resume() async throws { try await command("PUT", "/me/player/play") }
    func pause() async throws { try await command("PUT", "/me/player/pause") }
    func next() async throws { try await command("POST", "/me/player/next") }
    func previous() async throws { try await command("POST", "/me/player/previous") }

    func play(contextUri: String) async throws {
        try await command("PUT", "/me/player/play", body: json(["context_uri": contextUri]))
    }

    func seek(toMs positionMs: Int) async throws {
        try await command("PUT", "/me/player/seek", ["position_ms": String(max(0, positionMs))])
    }

    func setVolume(_ percent: Int) async throws {
        try await command("PUT", "/me/player/volume", ["volume_percent": String(min(100, max(0, percent)))])
    }

    func transfer(to deviceId: String, play: Bool) async throws {
        _ = try await send("PUT", "/me/player", body: json(["device_ids": [deviceId], "play": play]))
    }

    func like(_ trackId: String, saved: Bool) async throws {
        _ = try await send(saved ? "PUT" : "DELETE", "/me/tracks", ["ids": trackId])
        savedSongs[trackId] = saved
    }

    /// A song comes out on several albums: the version in Liked Songs is picked when there is one.
    func find(title: String, artist: String, album: String?) async throws -> FoundSong? {
        let reply: RawSearch = try await get(
            "/search", ["q": "track:\(title) artist:\(artist)", "type": "track", "limit": "10"])
        // A search always finds something: only this song counts
        let wanted = PlaybackState.Track(
            id: "", name: title, artists: artist, artwork: nil, durationMs: 0, saved: false)
        let songs = (reply.tracks?.items ?? []).filter { song in
            let artists = (song.artists ?? []).map(\.name).joined(separator: ", ")

            return song.id != nil && Lrclib.isSameSong(artist: artists, title: song.name, as: wanted)
        }

        guard let first = songs.first, let firstId = first.id else { return nil }

        let foundAlbum = album.flatMap { Self.album($0, by: artist, among: songs) }
        let ids = songs.compactMap(\.id)
        let liked: [Bool] = (try? await get("/me/tracks/contains", ["ids": ids.joined(separator: ",")])) ?? []

        guard let index = liked.firstIndex(of: true), index < songs.count, let id = songs[index].id else {
            return FoundSong(id: firstId, artwork: first.artwork, saved: false, foundAlbumUri: foundAlbum)
        }

        savedSongs[id] = true

        return FoundSong(id: id, artwork: songs[index].artwork, saved: true, foundAlbumUri: foundAlbum)
    }

    /// The asked album among those the songs are on, by its exact name first; nil when it is none of them.
    static func album(_ name: String, by artist: String, among songs: [RawTrack]) -> String? {
        let wanted = PlaybackState.Track(id: "", name: name, artists: artist, artwork: nil, durationMs: 0, saved: false)
        let same = songs.filter {
            $0.album?.uri != nil
                && Lrclib.isSameSong(artist: $0.artistNames, title: $0.album?.name ?? "", as: wanted)
        }
        let exact = same.first { $0.album?.name?.lowercased() == name.lowercased() }

        return (exact ?? same.first)?.album?.uri
    }

    /// A player command. Spotify refuses it when no device is active, so one is woken up and the command sent again.
    private func command(
        _ method: String, _ path: String, _ query: [String: String] = [:], body: Data? = nil
    ) async throws {
        do {
            _ = try await send(method, path, query, body: body)
        } catch let failure as Failure where failure.reason == "NO_ACTIVE_DEVICE" {
            guard let deviceId = Self.deviceToWake(try await rawDevices(), last: lastDeviceId) else {
                throw Failure(status: 404, errorDescription: "No Spotify device found: open Spotify on one first")
            }

            try await transfer(to: deviceId, play: false)
            try await Task.sleep(for: .milliseconds(800))
            _ = try await send(method, path, query, body: body)
        }
    }

    /// The device used last, else a computer (this Mac, most of the time), else the first one.
    static func deviceToWake(_ devices: [RawDevice], last: String?) -> String? {
        let usable = devices.filter { $0.id != nil }

        return (usable.first { $0.id == last } ?? usable.first { $0.type == "Computer" } ?? usable.first)?.id
    }

    // MARK: Requests

    private func get<Value: Decodable>(_ path: String, _ query: [String: String] = [:]) async throws -> Value {
        try Self.decode(Value.self, from: try await send("GET", path, query))
    }

    static func decode<Value: Decodable>(_ type: Value.Type, from data: Data) throws -> Value {
        let decoder = JSONDecoder()
        decoder.keyDecodingStrategy = .convertFromSnakeCase

        return try decoder.decode(type, from: data)
    }

    private func send(
        _ method: String, _ path: String, _ query: [String: String] = [:], body: Data? = nil, isRetry: Bool = false
    ) async throws -> Data {
        guard Date() >= pausedUntil else { throw Self.tooManyRequests }

        if login.expiresAt.timeIntervalSinceNow < Self.renewalMargin { try await renewLogin() }

        let accessToken = login.accessToken
        var url = Self.api.appending(path: path)
        if !query.isEmpty { url.append(queryItems: query.map { URLQueryItem(name: $0.key, value: $0.value) }) }
        var request = URLRequest(url: url, cachePolicy: .reloadIgnoringLocalCacheData, timeoutInterval: Self.timeout)
        request.httpMethod = method
        request.setValue("Bearer \(accessToken)", forHTTPHeaderField: "Authorization")

        if method != "GET" {
            // Spotify wants a length even on an empty body
            request.httpBody = body ?? Data()
            if body != nil { request.setValue("application/json", forHTTPHeaderField: "Content-Type") }
        }

        let (data, response) = try await URLSession.shared.data(for: request)
        let reply = response as? HTTPURLResponse
        let status = reply?.statusCode ?? 0

        switch status {
        case 401 where !isRetry:
            // Another request may have renewed the login meanwhile
            if accessToken == login.accessToken { try await renewLogin() }

            return try await send(method, path, query, body: body, isRetry: true)
        case 429:
            let wait = reply?.value(forHTTPHeaderField: "Retry-After").flatMap(TimeInterval.init) ?? 30
            pausedUntil = Date().addingTimeInterval(wait)

            throw Self.tooManyRequests
        case 400...:
            let error = (try? Self.decode(RawError.self, from: data))?.error

            throw Failure(
                status: status, errorDescription: "Spotify: \(error?.message ?? "HTTP \(status)")",
                reason: error?.reason)
        default:
            return data
        }
    }

    private static let tooManyRequests = Failure(
        status: 429, errorDescription: "Spotify: too many requests, trying again later")

    private func renewLogin() async throws {
        if let renewal { return try await renewal.value }

        let task = Task {
            let renewed = try await login.renewed()

            guard !isSignedOut else { throw CancellationError() }

            login = renewed
            login.save()
        }
        renewal = task
        defer { renewal = nil }
        try await task.value
    }

    /// Forgets the login, even one being renewed right now.
    func signOut() {
        isSignedOut = true
        Keychain.delete(.spotifyLogin)
    }
}

// MARK: Spotify's replies

struct RawPlayback: Decodable {
    let isPlaying: Bool?
    let progressMs: Int?
    let device: RawDevice?
    let item: RawTrack?

    /// Trimmed to what the panel shows. A podcast episode shows as nothing playing, like in the web app.
    var state: PlaybackState {
        PlaybackState(
            isPlaying: isPlaying ?? false,
            progressMs: progressMs ?? 0,
            device: device.flatMap { device in
                device.id.map { .init(id: $0, name: device.label, volume: device.volumePercent ?? 0) }
            },
            track: item.flatMap { item in
                guard item.type ?? "track" == "track" else { return nil }

                return .init(
                    id: item.songId, name: item.name, artists: item.artistNames, artwork: item.artwork,
                    durationMs: item.durationMs ?? 0, saved: false)
            }
        )
    }
}

struct RawDevice: Decodable {
    let id: String?
    let name: String
    let type: String?
    let volumePercent: Int?

    /// The work Mac calls itself by its owner and its serial number (Some-Name-AB12CD34EF): it has a nicer name here.
    var label: String {
        name.range(of: "-(?=[A-Z]*[0-9])[A-Z0-9]{10}$", options: .regularExpression) == nil ? name : "MacMumble Pro"
    }
}

struct RawTrack: Decodable {
    struct Artist: Decodable { let name: String }
    struct Album: Decodable {
        let name: String?
        let uri: String?
        let images: [Image]?
    }

    struct Image: Decodable {
        let url: String
        let width: Int?
    }

    /// A file played from this Mac has none.
    let id: String?
    let uri: String
    let type: String?
    let name: String
    let durationMs: Int?
    let artists: [Artist]?
    let album: Album?

    var songId: String { id ?? uri }
    var artistNames: String { (artists ?? []).map(\.name).joined(separator: ", ") }

    /// The smallest cover of at least 300 px, else the largest.
    var artwork: String? {
        let images = (album?.images ?? []).sorted { ($0.width ?? 0) < ($1.width ?? 0) }

        return (images.first { ($0.width ?? 0) >= 300 } ?? images.last)?.url
    }
}

private struct RawDevices: Decodable { let devices: [RawDevice] }
private struct RawPlaylists: Decodable { let items: [SpotifyPlaylist?] }
private struct RawQueue: Decodable { let queue: [RawTrack?]? }
private struct RawUser: Decodable { let id: String }
private struct RawSearch: Decodable {
    struct Tracks: Decodable { let items: [RawTrack] }
    let tracks: Tracks?
}

private struct RawError: Decodable {
    struct Detail: Decodable {
        let message: String?
        let reason: String?
    }

    let error: Detail
}
