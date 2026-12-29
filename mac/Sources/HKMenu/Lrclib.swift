import Foundation

/// Lyrics from LRCLIB, an open database with time-coded lines and no key. The same matching as the agent's
/// `lyrics.ts`: a search always returns something, and another song's lyrics are worse than none.
enum Lrclib {
    struct Hit: Decodable {
        let id: Int
        let trackName: String
        let artistName: String
        let duration: Double
        let instrumental: Bool
        let plainLyrics: String?
        let syncedLyrics: String?
    }

    /// One entry of an answer, nil when it lacks something: some have no length, and the others must still be read.
    private struct Entry: Decodable {
        let hit: Hit?

        init(from decoder: any Decoder) throws { hit = try? Hit(from: decoder) }
    }

    struct Failure: LocalizedError {
        let errorDescription: String?
    }

    /// Time-coded lines only line up with a recording of the same length, give or take this.
    private static let syncTolerance = 3.0
    /// A sleeve's length is rounded, and may count the silence after the song: further off, it is another recording.
    private static let sleeveTolerance = 10.0

    /// The song's lyrics, or nil when LRCLIB does not have them. For a song heard from a CD, `sleeve` is its length in
    /// seconds, when the disc tells it.
    static func lyrics(for track: PlaybackState.Track, sleeve: Double? = nil) async throws -> LyricsResult? {
        let url = URL(string: "https://lrclib.net/api/search")!.appending(queryItems: [
            URLQueryItem(name: "artist_name", value: track.firstArtist),
            URLQueryItem(name: "track_name", value: withoutVersionNotes(track.name)),
        ])
        var request = URLRequest(url: url, timeoutInterval: 10)
        request.setValue("HKMenu/1.0", forHTTPHeaderField: "User-Agent")

        let (data, response) = try await URLSession.shared.data(for: request)
        let status = (response as? HTTPURLResponse)?.statusCode ?? 0

        guard status < 400 else { throw Failure(errorDescription: "LRCLIB: search failed (HTTP \(status))") }

        return pick(from: try hits(in: data), for: track, sleeve: sleeve)
    }

    static func hits(in data: Data) throws -> [Hit] {
        try JSONDecoder().decode([Entry].self, from: data).compactMap(\.hit)
    }

    /// When the first and the last words of time-coded lines are sung, in ms.
    private static func span(of hit: Hit) -> (first: Int, last: Int) {
        let sung = syncedLines(hit.syncedLyrics ?? "").filter { !$0.text.isEmpty }

        return (sung.first?.timeMs ?? 0, sung.last?.timeMs ?? 0)
    }

    /// The hit whose times most of the others agree with, the first one when they are even: anyone can send lyrics to
    /// LRCLIB, and some are timed on another recording than the one they name.
    static func mostAgreed(_ hits: [Hit]) -> Hit? {
        let spans = hits.map(span)
        let apart = spans.map { one in
            spans.reduce(0) { $0 + abs(one.first - $1.first) + abs(one.last - $1.last) }
        }

        return apart.min().flatMap { least in apart.firstIndex(of: least) }.map { hits[$0] }
    }

    /// How long a song heard is, in seconds, from its hits with time-coded lines: of those closest to the length on the
    /// sleeve, which may be a few seconds off, or of all of them without one. Nil when none is this recording.
    static func heardLength(of matching: [Hit], sleeve: Double?) -> Double? {
        let gap = { (hit: Hit) in sleeve.map { abs(hit.duration - $0) } ?? 0 }
        let timed = matching.filter { $0.syncedLyrics?.isEmpty == false }

        guard let closest = timed.map(gap).min(), closest <= sleeveTolerance else { return nil }

        return mostAgreed(timed.filter { gap($0) <= closest + syncTolerance })?.duration
    }

    /// Time-coded lines come from the hits as long as the recording, give or take a few seconds; otherwise the plain
    /// words of the closest hit. A song heard from a CD is as long as its sleeve tells, or as most hits agree.
    static func pick(from hits: [Hit], for track: PlaybackState.Track, sleeve: Double? = nil) -> LyricsResult? {
        let ofThisSong = hits.filter { isSameSong(artist: $0.artistName, title: $0.trackName, as: track) }
        let length =
            track.durationMs > 0
            ? Double(track.durationMs) / 1000 : heardLength(of: ofThisSong, sleeve: sleeve) ?? sleeve
        let gap = { (hit: Hit) in length.map { abs(hit.duration - $0) } ?? 0 }
        let matching = ofThisSong.sorted { gap($0) < gap($1) }
        let timed = mostAgreed(matching.filter { $0.syncedLyrics?.isEmpty == false && gap($0) <= syncTolerance })

        guard let closest = timed ?? matching.first else { return nil }

        let result = { (words: String, synced: [LyricsResult.Line]?, instrumental: Bool) in
            LyricsResult(
                trackId: track.id, source: "LRCLIB", url: "https://lrclib.net/tracks/\(closest.id)", lyrics: words,
                synced: synced, instrumental: instrumental,
                durationMs: Int(((timed?.duration ?? sleeve ?? closest.duration) * 1000).rounded()))
        }

        if let text = timed?.syncedLyrics {
            let lines = syncedLines(text)

            return result(timed?.plainLyrics ?? lines.map(\.text).joined(separator: "\n"), lines, false)
        }

        if closest.instrumental { return result("", nil, true) }

        let words = matching.lazy.compactMap { hit -> String? in
            if let plain = hit.plainLyrics, !plain.isEmpty { return plain }

            return hit.syncedLyrics.map { syncedLines($0).map(\.text).joined(separator: "\n") }
        }.first { !$0.isEmpty }

        return words.map { result($0, nil, false) }
    }

    /// "[01:02.34] words" lines to time-coded lines, in order. Tags such as "[ar: …]" are skipped.
    static func syncedLines(_ text: String) -> [LyricsResult.Line] {
        let timeTag = /\[(\d+):(\d+(?:\.\d+)?)\]/
        let lines = text.components(separatedBy: .newlines).flatMap { raw in
            let words = raw.replacing(timeTag, with: "").trimmingCharacters(in: .whitespaces)

            return raw.matches(of: timeTag).map { tag in
                let seconds = (Double(tag.1) ?? 0) * 60 + (Double(tag.2) ?? 0)

                return LyricsResult.Line(timeMs: Int((seconds * 1000).rounded()), text: words)
            }
        }

        return lines.sorted { $0.timeMs < $1.timeMs }
    }

    // MARK: Matching

    /// Same artist and same title, version notes and bracketed parts aside.
    static func isSameSong(artist: String, title: String, as track: PlaybackState.Track) -> Bool {
        guard overlaps(loose(artist), loose(track.firstArtist)) else { return false }
        if loose(title) == loose(track.name) { return true }

        let wanted = bare(withoutVersionNotes(track.name))

        return !wanted.isEmpty && bare(title) == wanted
    }

    /// Drops version notes such as "(feat. X)" or "- 2011 Remaster", which confuse searches and comparisons.
    static func withoutVersionNotes(_ value: String) -> String {
        let notes = "master|version|edit|mix|live|mono|stereo|deluxe"

        return
            value
            .removing(#"\s*[(\[].*?(feat|\bwith\b|\bft\b|\#(notes)).*?[)\]]"#)
            .removing(#"\s+-\s+.*(\#(notes)).*$"#)
            .replacingOccurrences(of: #"\s+"#, with: " ", options: .regularExpression)
            .trimmingCharacters(in: .whitespaces)
    }

    /// Lowercase, no accents, no punctuation, no leading "the": enough to compare names loosely.
    private static func normalize(_ value: String) -> String {
        let letters = value.decomposedStringWithCanonicalMapping.unicodeScalars.filter {
            !("\u{300}"..."\u{36F}").contains($0)
        }

        return String(String.UnicodeScalarView(letters))
            .lowercased()
            .removing(#"^the\s+"#)
            .replacingOccurrences(of: "&", with: " and ")
            .replacingOccurrences(of: "[^a-z0-9]+", with: " ", options: .regularExpression)
            .trimmingCharacters(in: .whitespaces)
    }

    private static func loose(_ value: String) -> String { normalize(withoutVersionNotes(value)) }

    /// The title without any bracketed part, for "Song (with X)" against "Song".
    private static func bare(_ value: String) -> String { normalize(value.removing(#"\s*[(\[].*?[)\]]"#)) }

    /// Whole words either way, so "Daft Punk" matches "Daft Punk & Pharrell" but "Air" not "Fairground".
    private static func overlaps(_ left: String, _ right: String) -> Bool {
        guard !left.isEmpty, !right.isEmpty else { return false }

        return " \(left) ".contains(" \(right) ") || " \(right) ".contains(" \(left) ")
    }
}

extension String {
    fileprivate func removing(_ pattern: String) -> String {
        replacingOccurrences(of: pattern, with: "", options: [.regularExpression, .caseInsensitive])
    }
}
