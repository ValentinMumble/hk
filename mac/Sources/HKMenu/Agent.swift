import Foundation

/// The HK agent's HTTP API: every request carries the bearer token, bodies are JSON.
struct Agent: Sendable {
    let baseURL: URL
    let token: String

    struct Failure: LocalizedError {
        let errorDescription: String?
    }

    /// An agent from before the stream of changes.
    struct TooOld: Error {}

    /// The agent's stream of changes, which stays open; it ends with an error once the line is dead.
    func changes() -> AsyncThrowingStream<Changes.News, any Error> {
        AsyncThrowingStream { news in
            let reading = Task {
                do {
                    var request = URLRequest(url: baseURL.appending(path: "/changes"), timeoutInterval: Changes.silence)
                    request.setValue("Bearer \(token)", forHTTPHeaderField: "Authorization")
                    let (bytes, response) = try await URLSession.shared.bytes(for: request)
                    let status = (response as? HTTPURLResponse)?.statusCode ?? 0

                    guard status == 200 else {
                        throw status == 404 ? TooOld() : Failure(errorDescription: "HTTP \(status)")
                    }

                    for try await line in bytes.lines where line.hasPrefix("data: ") {
                        news.yield(try JSONDecoder().decode(Changes.News.self, from: Data(line.dropFirst(6).utf8)))
                    }
                    news.finish()
                } catch {
                    news.finish(throwing: error)
                }
            }
            news.onTermination = { _ in reading.cancel() }
        }
    }

    func get<Value: Decodable & Sendable>(_ path: String, _ query: [String: String] = [:]) async throws -> Value {
        try JSONDecoder().decode(Value.self, from: try await send("GET", path, query, body: nil))
    }

    func post(_ path: String, _ body: Data = Data("{}".utf8), timeout: TimeInterval = 15) async throws {
        _ = try await send("POST", path, body: body, timeout: timeout)
    }

    /// A POST whose reply is read.
    func post<Value: Decodable & Sendable>(_ path: String, _ body: Data, reading: Value.Type) async throws -> Value {
        try JSONDecoder().decode(Value.self, from: try await send("POST", path, body: body))
    }

    /// The client ID of the Spotify app the agent uses, so this Mac can sign in with the same one.
    func spotifyClientId() async throws -> String {
        let query = ["redirect": SpotifyLogin.redirectURI, "state": "client-id"]
        let reply: [String: String] = try await get("/spotify/auth-url", query)
        let items = reply["url"].flatMap { URLComponents(string: $0)?.queryItems }

        guard let clientId = items?.first(where: { $0.name == "client_id" })?.value else {
            throw Failure(errorDescription: "The agent has no Spotify app set up")
        }

        return clientId
    }

    private func send(
        _ method: String, _ path: String, _ query: [String: String] = [:], body: Data?, timeout: TimeInterval = 15
    ) async throws -> Data {
        var url = baseURL.appending(path: path)
        if !query.isEmpty { url.append(queryItems: query.map { URLQueryItem(name: $0.key, value: $0.value) }) }
        var request = URLRequest(url: url, timeoutInterval: timeout)
        request.httpMethod = method
        request.setValue("Bearer \(token)", forHTTPHeaderField: "Authorization")

        if let body {
            request.httpBody = body
            request.setValue("application/json", forHTTPHeaderField: "Content-Type")
        }

        let (data, response) = try await URLSession.shared.data(for: request)
        let status = (response as? HTTPURLResponse)?.statusCode ?? 0

        guard status < 400 else {
            let message = (try? JSONDecoder().decode([String: String].self, from: data))?["error"]
            throw Failure(errorDescription: message ?? "HTTP \(status)")
        }

        return data
    }
}

/// A JSON body from a few plain values.
func json(_ values: [String: Any]) -> Data {
    (try? JSONSerialization.data(withJSONObject: values)) ?? Data("{}".utf8)
}

/// What the panel shows of the Spotify playback. The agent sends more; the rest is ignored.
struct PlaybackState: Decodable, Sendable {
    struct Device: Decodable, Sendable {
        let id: String
        let name: String
        let volume: Int
    }

    struct Track: Decodable, Sendable {
        let id: String
        let name: String
        let artists: String
        /// Album cover, about 300 px.
        let artwork: String?
        let durationMs: Int
        var saved: Bool

        /// The main artist, to look the lyrics up.
        var firstArtist: String { artists.components(separatedBy: ",")[0] }
    }

    static let nothing = PlaybackState(isPlaying: false, progressMs: 0, device: nil, track: nil)

    var isPlaying: Bool
    /// Where the song was when it was read.
    var progressMs: Int
    let device: Device?
    var track: Track?

    /// Where the song is at `date`, counting on from the read at `readAt` while it plays.
    func positionMs(at date: Date, readAt: Date) -> Double {
        Double(progressMs) + (isPlaying ? date.timeIntervalSince(readAt) * 1000 : 0)
    }
}

/// The playing song's lyrics. `synced` holds time-coded lines when LRCLIB has them for this recording.
struct LyricsResult: Decodable, Sendable {
    struct Line: Decodable, Sendable {
        let timeMs: Int
        let text: String
    }

    var trackId: String?
    let source: String
    let url: String
    let lyrics: String
    let synced: [Line]?
    let instrumental: Bool
    /// The recording's length, for a song heard from a CD, which comes with none.
    var durationMs: Int? = nil
}

struct SpotifyDevice: Decodable, Sendable, Identifiable {
    let id: String
    let name: String
    let volume: Int
}

/// A playlist for the playlists menu, where Liked Songs comes first.
struct SpotifyPlaylist: Decodable, Sendable, Identifiable {
    let id: String
    let uri: String
    let name: String
}

/// A song waiting in the queue: the first one shows as up next, the others in its menu.
struct QueuedTrack: Decodable, Sendable {
    let id: String
    let name: String
    let artists: String
}

/// How many songs a radio queued.
struct RadioReply: Decodable, Sendable {
    let queued: Int
}

/// The agent's info: only the amp's inputs are needed here.
struct AgentInfo: Decodable, Sendable {
    let sources: [String]
    /// Missing from an older agent, which always had a bridge.
    let hue: Hue?

    struct Hue: Decodable, Sendable {
        let configured: Bool
    }
}

/// What the Pi hears: the CD player plugged into it, or a microphone.
struct HeardNow: Decodable, Sendable {
    /// The CD player's name, as printed on it.
    static let playerName = "EP/BC-1"

    struct Song: Decodable, Sendable {
        let title: String
        let artist: String
        let artwork: String?
        let key: String
        /// Where the song stood at `heardAt`, in seconds.
        let positionS: Double
        /// When, in ms since 1970 on the Pi's clock.
        let heardAt: Double
        /// When this song began to show: tells two plays of the same song apart.
        let since: Double?
        /// How far Shazam has moved the song since, in seconds: lyrics put in step by hand do not follow it.
        let correctedS: Double?
        let album: String?
        /// The disc it is on, when it is one of the owner's CDs.
        let disc: Disc?

        /// The disc's own name, else the album Shazam names.
        var albumName: String? { disc?.title ?? album }
    }

    struct Disc: Decodable, Sendable {
        struct Track: Decodable, Sendable {
            let title: String
            let artist: String
            /// As printed on the sleeve.
            let lengthS: Double?
        }

        let title: String
        let artist: String
        /// When the album first came out: "1973-03-24", "1979-06-00" or "1970".
        let released: String?
        let tracks: [Track]
        /// The song's place in the tracks, from 0.
        let at: Int

        var lengthS: Double? { tracks.indices.contains(at) ? tracks[at].lengthS : nil }
        var next: Track? { tracks.indices.contains(at + 1) ? tracks[at + 1] : nil }

        /// "Unknown Pleasures, June 1979", with as much of the date as is known.
        var heading: String {
            let parts = (released ?? "").split(separator: "-").compactMap { Int($0) }

            guard let year = parts.first else { return title }

            var calendar = Calendar(identifier: .gregorian)
            calendar.locale = Locale(identifier: "en_GB")
            let month = parts.count > 1 && (1...12).contains(parts[1]) ? "\(calendar.monthSymbols[parts[1] - 1]) " : ""
            let day = !month.isEmpty && parts.count > 2 && parts[2] > 0 ? "\(parts[2]) " : ""

            return "\(title), \(day)\(month)\(year)"
        }
    }

    let isCd: Bool
    let isPlaying: Bool
    /// Play was pressed and the disc is not heard yet.
    let isStarting: Bool?
    /// Nil until Shazam names it.
    let song: Song?
    /// Shazam does not know this one.
    let isUnknown: Bool
    /// Volumio's volume, 0 to 100, when the Pi plays the CD's sound.
    let volume: Int?
}

/// One of the owner's CDs, to pick the one that plays when Shazam does not know its songs.
struct CDChoice: Decodable, Sendable, Identifiable {
    let id: String
    let title: String
    let artist: String
    /// Which disc of its album, from 1; nil when it is the only one.
    let number: Int?
    /// Its first songs are as long as the ones just heard.
    let isLikely: Bool

    var name: String { "\(artist) · \(title)" + (number.map { " (CD \($0))" } ?? "") }
}

/// How far the time-coded lyrics of a song were moved by hand, in seconds: the same on every HK.
struct LyricsDelay: Codable, Sendable {
    let id: String?
    let delayS: Double
}

struct HeardReply: Decodable, Sendable {
    let heard: HeardNow?
    /// Whether the CD player charges on the Pi's USB; nil when the Pi cannot switch that power, or for no player.
    let isCharging: Bool?
    let nowMs: Double
}

/// A Hue light as the agent lists it: brightness 0 to 100, colour as hex (its white when it has no colour).
struct HueLight: Decodable, Sendable, Identifiable {
    let id: String
    let name: String
    var on: Bool
    let reachable: Bool
    let brightness: Int
    let color: String
}

struct HueScene: Decodable, Sendable, Identifiable {
    let id: String
    let name: String
    let room: String?
}

/// The setup link the web app uses (`https://hk.vumble.dev/#agent=…&token=…`), so pasting it fills both fields.
struct SetupLink {
    let agent: String
    let token: String

    init?(_ text: String) {
        guard let fragment = URLComponents(string: text.trimmingCharacters(in: .whitespacesAndNewlines))?.fragment,
            let items = URLComponents(string: "?\(fragment)")?.queryItems,
            let agent = items.first(where: { $0.name == "agent" })?.value,
            let token = items.first(where: { $0.name == "token" })?.value
        else { return nil }

        self.agent = agent
        self.token = token
    }
}
