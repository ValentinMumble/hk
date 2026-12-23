import SwiftUI
import WebKit

/// A song's video clip on YouTube, found by the agent.
struct Clip: Decodable, Sendable, Equatable {
    let id: String
    let title: String
    let lengthS: Double
    /// Where its music is, from and to in seconds; nil when it is all music, as far as is known.
    let parts: [[Double]]?
}

/// The playing song's video clip in a small window above the others; the next song brings its own.
struct ClipWindow: View {
    let store: Store

    var body: some View {
        ZStack {
            Color.black
            if let clip = store.foundClip?.clip, let playback = store.playback {
                ClipPlayer(
                    clip: clip, playback: playback, readAt: store.playbackReadAt, onRefused: store.refuseClip
                )
                .id(clip.id)
            }
            if let message = store.foundClip == nil ? "Looking for the clip…" : store.foundClip?.message {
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
        .task(id: store.clipSong) { await store.lookForClip() }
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
        let lengthS = Double(playback.track?.durationMs ?? 0) / 1000

        return "{isPlaying: \(playback.isPlaying), lengthS: \(lengthS),"
            + " positionS: \(Double(playback.progressMs) / 1000), readAt: \(readAt.timeIntervalSince1970 * 1000)}"
    }

    /// The same following as the web app's ClipView.tsx and clipPosition.ts.
    private static func html(clip: Clip, song: String) -> String {
        """
        <!doctype html>
        <meta name="referrer" content="strict-origin-when-cross-origin">
        <style>
          html, body, iframe { width: 100%; height: 100%; margin: 0; border: 0; background: #000; overflow: hidden; }
        </style>
        <script>
          let song = \(song);
          const parts = \(clip.parts ?? [[0, clip.lengthS]]), youtube = 'https://www.youtube-nocookie.com';
          const songAt = () => song.positionS + (song.isPlaying ? (Date.now() - song.readAt) / 1000 : 0);
          const musicS = parts.reduce((sum, [from, to]) => sum + to - from, 0);
          const isRepeated = songS => (song.lengthS || songS) - musicS > 20;
          const clipAt = songS => {
            let left = isRepeated(songS) ? songS % musicS : songS;
            if (left > musicS - 1) return null;
            for (const [from, to] of parts) {
              if (left < to - from) return from + left;
              left -= to - from;
            }
            return null;
          };
          const frame = document.createElement('iframe');
          frame.allow = 'autoplay; encrypted-media';
          frame.src = `${youtube}/embed/\(clip.id)?` + new URLSearchParams({
            autoplay: 1, mute: 1, playsinline: 1, controls: 0, disablekb: 1, fs: 0, iv_load_policy: 3, rel: 0,
            enablejsapi: 1, origin: location.origin, start: Math.round(clipAt(songAt() + (song.isPlaying ? 2 : 0)) ?? 0),
          });
          const send = message => frame.contentWindow.postMessage(JSON.stringify(message), youtube);
          const tell = (func, args = []) => send({event: 'command', func, args});
          frame.onload = () => { send({event: 'listening', id: 1}); tell('addEventListener', ['onError']); };
          let movedAt = 0, aheadS = 1, state = null;

          addEventListener('message', ({source, origin, data}) => {
            if (source !== frame.contentWindow || origin !== youtube) return;

            const {event, info} = JSON.parse(data);

            if (event === 'onError') webkit.messageHandlers.refused.postMessage('');
            // its subtitles have loaded: a clip without sound shows them unasked
            if (event === 'apiInfoDelivery') {
              tell('setOption', ['captions', 'track', {}]);
              tell('unloadModule', ['captions']);
            }
            if (event !== 'infoDelivery' || !info) return;
            if (info.playerState !== undefined) state = info.playerState;
            // 0 ended, 1 playing, 2 paused
            const songS = songAt(), wantedS = clipAt(songS);
            if (state === 0 && isRepeated(songS)) tell('seekTo', [wantedS ?? parts[0][0], true]);
            if (state === 1 && !song.isPlaying) tell('pauseVideo');
            // while it loads, a move would only make it load again
            if (info.currentTime === undefined || wantedS === null || !song.isPlaying || state !== 1) return;

            const offS = wantedS - info.currentTime;

            if (Math.abs(offS) < 0.7 || Date.now() - movedAt < 6000) return;

            // late again after a move: that is how long it takes to load, so the next one aims further
            if (movedAt && Math.abs(offS) < 5) aheadS = Math.min(5, Math.max(0, aheadS + offS));
            movedAt = Date.now();
            tell('seekTo', [clipAt(songS + aheadS) ?? wantedS, true]);
          });
          setInterval(() => { if (state === 2 && song.isPlaying) tell('playVideo'); }, 500);
          document.addEventListener('DOMContentLoaded', () => document.body.append(frame));
        </script>
        <body></body>
        """
    }
}
