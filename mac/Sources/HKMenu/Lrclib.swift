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

    struct Failure: LocalizedError {
        let errorDescription: String?
    }

    /// Time-coded lines only line up with a recording of the same length, give or take this.
    private static let syncTolerance = 3.0

    /// The song's lyrics, or nil when LRCLIB does not have them.
    static func lyrics(for track: PlaybackState.Track) async throws -> LyricsResult? {
        let url = URL(string: "https://lrclib.net/api/search")!.appending(queryItems: [
            URLQueryItem(name: "artist_name", value: track.firstArtist),
            URLQueryItem(name: "track_name", value: withoutVersionNotes(track.name)),
        ])
        var request = URLRequest(url: url, timeoutInterval: 10)
        request.setValue("HKMenu/1.0", forHTTPHeaderField: "User-Agent")

        let (data, response) = try await URLSession.shared.data(for: request)
        let status = (response as? HTTPURLResponse)?.statusCode ?? 0

        guard status < 400 else { throw Failure(errorDescription: "LRCLIB: search failed (HTTP \(status))") }

        return pick(from: try JSONDecoder().decode([Hit].self, from: data), for: track)
    }

    /// Time-coded lines come from the hit whose length is closest to the recording's, within a few seconds; otherwise
    /// the plain words of the closest hit. A song heard from a CD has no known length: the first hit with time-coded
    /// lines is taken.
    static func pick(from hits: [Hit], for track: PlaybackState.Track) -> LyricsResult? {
        let gap = { (hit: Hit) in track.durationMs > 0 ? abs(hit.duration - Double(track.durationMs) / 1000) : 0 }
        let matching =
            hits
            .filter { isSameSong(artist: $0.artistName, title: $0.trackName, as: track) }
            .sorted { gap($0) < gap($1) }
        let timed = matching.first { $0.syncedLyrics?.isEmpty == false && gap($0) <= syncTolerance }

        guard let closest = timed ?? matching.first else { return nil }

        let result = { (words: String, synced: [LyricsResult.Line]?, instrumental: Bool) in
            LyricsResult(
                trackId: track.id, source: "LRCLIB", url: "https://lrclib.net/tracks/\(closest.id)", lyrics: words,
                synced: synced, instrumental: instrumental,
                durationMs: Int(((timed ?? closest).duration * 1000).rounded()))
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
        let notes = "remaster|version|edit|mix|live|mono|stereo|deluxe"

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
