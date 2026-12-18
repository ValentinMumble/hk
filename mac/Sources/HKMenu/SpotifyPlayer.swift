import Foundation

/// What the panel asks of Spotify. Answered by Spotify itself once this Mac is signed in (`SpotifyClient`), else by the
/// HK agent, which holds its own Spotify session.
protocol SpotifyPlayer: Sendable {
    func state() async throws -> PlaybackState
    func devices() async throws -> [SpotifyDevice]
    /// Liked Songs first, then the user's playlists.
    func playlists() async throws -> [SpotifyPlaylist]
    func queue() async throws -> [QueuedTrack]
    func resume() async throws
    func play(contextUri: String) async throws
    func pause() async throws
    func next() async throws
    func previous() async throws
    func seek(toMs positionMs: Int) async throws
    func setVolume(_ percent: Int) async throws
    func transfer(to deviceId: String, play: Bool) async throws
    func like(_ trackId: String, saved: Bool) async throws
    /// Spotify's best match for a song heard with the mic, so it can be liked.
    func find(title: String, artist: String) async throws -> FoundSong?
}

struct FoundSong: Decodable, Sendable {
    let id: String
    let artwork: String?
    /// Unknown through the agent, which does not say: shown as not liked.
    var saved = false

    private enum CodingKeys: String, CodingKey { case id, artwork }
}

extension Agent: SpotifyPlayer {
    func state() async throws -> PlaybackState { try await get("/spotify/state") }
    func devices() async throws -> [SpotifyDevice] { try await get("/spotify/devices") }
    func playlists() async throws -> [SpotifyPlaylist] { try await get("/spotify/playlists") }
    func queue() async throws -> [QueuedTrack] { try await get("/spotify/queue") }
    func resume() async throws { try await post("/spotify/play") }
    func play(contextUri: String) async throws { try await post("/spotify/play", json(["contextUri": contextUri])) }
    func pause() async throws { try await post("/spotify/pause") }
    func next() async throws { try await post("/spotify/next") }
    func previous() async throws { try await post("/spotify/previous") }

    func seek(toMs positionMs: Int) async throws {
        try await post("/spotify/seek", json(["positionMs": positionMs]))
    }

    func setVolume(_ percent: Int) async throws {
        try await post("/spotify/volume", json(["percent": percent]))
    }

    func transfer(to deviceId: String, play: Bool) async throws {
        try await post("/spotify/transfer", json(["deviceId": deviceId, "play": play]))
    }

    func like(_ trackId: String, saved: Bool) async throws {
        try await post("/spotify/like", json(["trackId": trackId, "saved": saved]))
    }

    func find(title: String, artist: String) async throws -> FoundSong? {
        let songs: [FoundSong] = try await get("/spotify/search", ["q": "track:\(title) artist:\(artist)"])

        return songs.first
    }
}
