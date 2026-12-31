import AppKit

/// The agent's stream: it says what changes as it changes, so nothing has to be asked every few seconds. While it is
/// out of reach, or too old to have one, nothing is followed and the app asks by itself.
@MainActor
final class Changes {
    enum Change: String, Sendable { case playback, heard, delay }

    /// One message: what the agent watches at the moment, and what has just changed of it.
    struct News: Decodable, Sendable {
        let follows: Set<Change>
        let changed: Set<Change>

        private enum Keys: CodingKey { case follows, changed }

        /// A newer agent may tell of more than this app knows.
        init(from decoder: any Decoder) throws {
            let values = try decoder.container(keyedBy: Keys.self)
            follows = Set(try values.decode([String].self, forKey: .follows).compactMap(Change.init))
            changed = Set(try values.decode([String].self, forKey: .changed).compactMap(Change.init))
        }
    }

    /// The agent gives a sign of life every 15 seconds: nothing for this long, and the line is dead.
    nonisolated static let silence: TimeInterval = 35
    private static let retry: Duration = .seconds(2)
    private static let maxRetry: Duration = .seconds(60)
    /// An agent from before the stream: it may be updated meanwhile.
    private static let tooOldRetry: Duration = .seconds(600)

    private(set) var follows: Set<Change> = []
    /// Called with what changed, and with what has just started being followed: it may have changed before.
    private let onChange: (Set<Change>) -> Void
    private var agent: Agent?
    private var listening: Task<Void, Never>?

    init(onChange: @escaping (Set<Change>) -> Void) {
        self.onChange = onChange
        // The line did not outlive the sleep, which nothing says before `silence`
        NSWorkspace.shared.notificationCenter.addObserver(
            forName: NSWorkspace.didWakeNotification, object: nil, queue: .main
        ) { [weak self] _ in
            MainActor.assumeIsolated { self?.connect() }
        }
    }

    func listen(to agent: Agent?) {
        self.agent = agent
        connect()
    }

    private func connect() {
        listening?.cancel()
        follows = []
        guard let agent else { return }

        listening = Task { [weak self] in
            var failedWait = Self.retry

            while !Task.isCancelled {
                var wait: Duration?

                do {
                    for try await news in agent.changes() {
                        guard !Task.isCancelled else { return }

                        wait = Self.retry
                        self?.take(news)
                    }
                } catch is Agent.TooOld {
                    wait = Self.tooOldRetry
                } catch {
                    // out of reach, or cut
                }

                guard !Task.isCancelled else { return }

                self?.follows = []
                try? await Task.sleep(for: wait ?? failedWait)
                failedWait = wait == nil ? min(Self.maxRetry, failedWait * 2) : Self.retry
            }
        }
    }

    private func take(_ news: News) {
        let changed = news.changed.intersection(news.follows).union(news.follows.subtracting(follows))
        follows = news.follows
        if !changed.isEmpty { onChange(changed) }
    }
}
