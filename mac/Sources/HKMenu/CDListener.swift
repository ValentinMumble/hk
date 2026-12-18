import Foundation

/// Names the song playing on a CD player (or anything else the Mac hears) with Shazam, through the "HK Listen" shortcut.
/// macOS lets Shortcuts recognise music with no setup, where ShazamKit itself needs the app registered with Apple.
enum CDListener {
    static let shortcutName = "HK Listen"

    struct Heard: Sendable {
        let title: String
        let artist: String
        var artwork: String?
        /// When the shortcut ended.
        let at: Date
    }

    struct Failure: LocalizedError {
        let errorDescription: String?
    }

    /// The shortcut listens until Shazam knows the song or gives up, which takes up to about 15 seconds.
    private static let timeout: Duration = .seconds(40)

    /// The song heard, or nil when Shazam did not know it.
    static func listen() async throws -> Heard? {
        let output = FileManager.default.temporaryDirectory.appending(path: "hk-listen-\(UUID().uuidString).txt")
        defer { try? FileManager.default.removeItem(at: output) }

        let (status, errors) = try await shortcuts(["run", shortcutName, "--output-path", output.path])
        let text = (try? String(contentsOf: output, encoding: .utf8)) ?? ""

        if status != 0 {
            if errors.localizedCaseInsensitiveContains("recogni") { return nil }
            if errors.localizedCaseInsensitiveContains("find") || errors.localizedCaseInsensitiveContains("exist") {
                throw Failure(errorDescription: "Make the \"\(shortcutName)\" shortcut first, as HK's README shows")
            }

            throw Failure(errorDescription: errors.isEmpty ? "The \"\(shortcutName)\" shortcut failed" : errors)
        }

        return heard(from: text, at: Date())
    }

    /// The shortcut's text: the title, the artist and the cover's address on the first three lines. Any words after
    /// them are left: Shazam's lyrics snippet is the song's opening lines, not the words being sung.
    static func heard(from text: String, at date: Date) -> Heard? {
        let lines = text.components(separatedBy: .newlines).map { $0.trimmingCharacters(in: .whitespaces) }

        guard lines.count >= 2, !lines[0].isEmpty, !lines[1].isEmpty else { return nil }

        let artwork = lines.count > 2 && lines[2].hasPrefix("http") ? lines[2] : nil

        return Heard(title: lines[0], artist: lines[1], artwork: artwork, at: date)
    }

    /// The cover from Apple's free iTunes search, when the shortcut gives none.
    static func cover(of heard: Heard) async -> String? {
        struct Answer: Decodable {
            struct Song: Decodable { let artworkUrl100: String? }
            let results: [Song]
        }

        var address = URLComponents(string: "https://itunes.apple.com/search")
        address?.queryItems = [
            URLQueryItem(name: "term", value: "\(heard.artist) \(heard.title)"),
            URLQueryItem(name: "entity", value: "song"), URLQueryItem(name: "limit", value: "1"),
        ]

        guard let url = address?.url, let data = try? await URLSession.shared.data(from: url).0,
            let small = (try? JSONDecoder().decode(Answer.self, from: data))?.results.first?.artworkUrl100
        else { return nil }

        // The same picture at about 300 px, as Spotify's covers
        return small.replacingOccurrences(of: "100x100bb", with: "300x300bb")
    }

    /// Runs the Shortcuts command, which asks for the microphone the first time.
    private static func shortcuts(_ arguments: [String]) async throws -> (Int32, String) {
        let process = Process()
        process.executableURL = URL(fileURLWithPath: "/usr/bin/shortcuts")
        process.arguments = arguments
        let errors = Pipe()
        process.standardError = errors
        process.standardOutput = FileHandle.nullDevice

        let stopper = Task {
            try await Task.sleep(for: timeout)
            process.terminate()
        }
        defer { stopper.cancel() }

        return try await withCheckedThrowingContinuation { continuation in
            process.terminationHandler = { finished in
                let text = String(data: errors.fileHandleForReading.readDataToEndOfFile(), encoding: .utf8) ?? ""
                continuation.resume(
                    returning: (finished.terminationStatus, text.trimmingCharacters(in: .whitespacesAndNewlines)))
            }

            do {
                try process.run()
            } catch {
                process.terminationHandler = nil
                continuation.resume(throwing: error)
            }
        }
    }
}
