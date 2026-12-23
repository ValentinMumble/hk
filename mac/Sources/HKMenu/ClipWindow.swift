import SwiftUI
import WebKit

/// A song's video clip on YouTube, found by the agent.
struct Clip: Decodable, Sendable, Equatable {
    let id: String
    let title: String
    let lengthS: Double

    /// A clip this close to the song's length is cut to the same recording: it can follow the song.
    private static let sameLengthS = 15.0

    func isInStep(withSongOf lengthMs: Int) -> Bool {
        lengthMs > 0 && abs(lengthS - Double(lengthMs) / 1000) <= Self.sameLengthS
    }
}

/// The playing song's video clip in a small window above the others; the next song brings its own.
struct ClipWindow: View {
    let store: Store
    @State private var clip: Clip?
    @State private var message: String?

    var body: some View {
        ZStack {
            Color.black
            if let clip, let playback = store.playback {
                ClipPlayer(clip: clip, playback: playback, readAt: store.playbackReadAt) {
                    self.clip = nil
                    message = "YouTube does not let this clip play here"
                }
                .id(clip.id)
            }
            if let message {
                Text(message).font(.words(13)).foregroundStyle(Machine.muted).padding(20)
            }
            // Over YouTube's own controls: the clip follows the song, and its window moves from anywhere
            Color.clear.contentShape(.rect).gesture(WindowDragGesture())
        }
        .frame(minWidth: 240, maxWidth: .infinity, minHeight: 135, maxHeight: .infinity)
        .ignoresSafeArea()
        .environment(\.colorScheme, .dark)
        .onAppear { store.isShowingClip = true }
        .onDisappear { store.isShowingClip = false }
        .task(id: store.clipSong) { await find() }
    }

    /// While the next song is not known, the last clip stays.
    private func find() async {
        guard let song = store.clipSong else { return }

        clip = nil
        message = "Looking for the clip…"

        do {
            let found = try await store.findClip(song)

            guard !Task.isCancelled else { return }

            clip = found
            message = found == nil ? "No video clip for \(song.title)" : nil
        } catch {
            if !Task.isCancelled { message = error.localizedDescription }
        }
    }
}

/// YouTube's player without its sound, which comes from the speakers: it plays, pauses and moves with the song.
private struct ClipPlayer: NSViewRepresentable {
    let clip: Clip
    let playback: PlaybackState
    let readAt: Date
    let onRefused: () -> Void

    /// YouTube only plays inside a page that has an address.
    private static let page = URL(string: "https://hk.vumble.dev/")

    final class Coordinator: NSObject, WKScriptMessageHandler {
        var onRefused: () -> Void = {}

        func userContentController(_ controller: WKUserContentController, didReceive message: WKScriptMessage) {
            onRefused()
        }
    }

    func makeCoordinator() -> Coordinator { Coordinator() }

    func makeNSView(context: Context) -> WKWebView {
        let settings = WKWebViewConfiguration()
        settings.websiteDataStore = .nonPersistent()
        settings.mediaTypesRequiringUserActionForPlayback = []
        settings.userContentController.add(context.coordinator, name: "refused")
        let view = WKWebView(frame: .zero, configuration: settings)
        view.underPageBackgroundColor = .black
        view.loadHTMLString(Self.html(clip: clip, song: song), baseURL: Self.page)

        return view
    }

    func updateNSView(_ view: WKWebView, context: Context) {
        context.coordinator.onRefused = onRefused
        view.window?.contentAspectRatio = NSSize(width: 16, height: 9)
        view.evaluateJavaScript("song = \(song)")
    }

    static func dismantleNSView(_ view: WKWebView, coordinator: Coordinator) {
        view.configuration.userContentController.removeAllScriptMessageHandlers()
        view.loadHTMLString("", baseURL: nil)
    }

    /// Where the song is, as the page reads it.
    private var song: String {
        let isInStep = clip.isInStep(withSongOf: playback.track?.durationMs ?? 0)

        return "{isPlaying: \(playback.isPlaying), isInStep: \(isInStep),"
            + " positionS: \(Double(playback.progressMs) / 1000), readAt: \(readAt.timeIntervalSince1970 * 1000)}"
    }

    /// The same following as the web app's ClipView.tsx.
    private static func html(clip: Clip, song: String) -> String {
        """
        <!doctype html>
        <meta name="referrer" content="strict-origin-when-cross-origin">
        <style>
          html, body, iframe { width: 100%; height: 100%; margin: 0; border: 0; background: #000; overflow: hidden; }
        </style>
        <script>
          let song = \(song);
          const lengthS = \(clip.lengthS), youtube = 'https://www.youtube-nocookie.com';
          const songAt = () => song.positionS + (song.isPlaying ? (Date.now() - song.readAt) / 1000 : 0);
          const frame = document.createElement('iframe');
          frame.allow = 'autoplay; encrypted-media';
          frame.src = `${youtube}/embed/\(clip.id)?` + new URLSearchParams({
            autoplay: 1, mute: 1, playsinline: 1, controls: 0, disablekb: 1, fs: 0, iv_load_policy: 3, rel: 0,
            enablejsapi: 1, origin: location.origin, start: song.isInStep ? Math.max(0, Math.floor(songAt())) : 0,
          });
          const send = message => frame.contentWindow.postMessage(JSON.stringify(message), youtube);
          const tell = (func, args = []) => send({event: 'command', func, args});
          frame.onload = () => { send({event: 'listening', id: 1}); tell('addEventListener', ['onError']); };
          let movedAt = 0, aheadS = 0, state = null;

          addEventListener('message', ({source, origin, data}) => {
            if (source !== frame.contentWindow || origin !== youtube) return;

            const {event, info} = JSON.parse(data);

            if (event === 'onError') webkit.messageHandlers.refused.postMessage('');
            if (event !== 'infoDelivery' || !info) return;
            if (info.playerState !== undefined) state = info.playerState;
            // 0 ended, 1 playing, 2 paused
            if (state === 0 && !song.isInStep) tell('seekTo', [0, true]);
            if (state === 1 && !song.isPlaying) tell('pauseVideo');
            if (info.currentTime === undefined || !song.isInStep || !song.isPlaying) return;

            const offS = songAt() - info.currentTime;

            if (Math.abs(offS) < 0.7 || Date.now() - movedAt < 6000 || songAt() > lengthS - 1) return;

            // late again after a move: that is how long it takes to load, so the next one aims further
            if (movedAt && Math.abs(offS) < 5) aheadS = Math.min(5, Math.max(0, aheadS + offS));
            movedAt = Date.now();
            tell('seekTo', [songAt() + aheadS, true]);
          });
          setInterval(() => { if (state === 2 && song.isPlaying) tell('playVideo'); }, 500);
          document.addEventListener('DOMContentLoaded', () => document.body.append(frame));
        </script>
        <body></body>
        """
    }
}
