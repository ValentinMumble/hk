import Network

/// Looks for Spotify Connect speakers on the Wi-Fi. Spotify only lists the devices connected to this account: a speaker
/// nobody picked lately, or last used by someone else, is missing from its list.
@MainActor
final class SpeakerFinder {
    private var browser: NWBrowser?

    /// Keeps looking once started, and gives the names again each time a speaker comes or goes.
    func start(onChange: @escaping @MainActor ([String]) -> Void) {
        guard browser == nil else { return }

        let browser = NWBrowser(for: .bonjour(type: "_spotify-connect._tcp", domain: nil), using: .tcp)
        browser.browseResultsChangedHandler = { results, _ in
            let names = results.compactMap { result -> String? in
                guard case .service(let name, _, _, _) = result.endpoint else { return nil }

                return name
            }
            MainActor.assumeIsolated { onChange(Set(names).sorted()) }
        }
        browser.stateUpdateHandler = { [weak self] state in
            guard case .failed = state else { return }

            // The next start looks again
            MainActor.assumeIsolated {
                self?.browser?.cancel()
                self?.browser = nil
            }
        }
        browser.start(queue: .main)
        self.browser = browser
    }
}
