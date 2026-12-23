import {useCallback, useEffect, useRef, useState} from 'react';
import {positionOf, type Api, type Clip, type PlayingSong, type Playhead} from './api';
import './ClipView.css';

/** YouTube's player, on its address that keeps no cookies until something plays. */
const YOUTUBE = 'https://www.youtube-nocookie.com';
/** A clip this close to the song's length is cut to the same recording: it can follow the song. */
const SAME_LENGTH_S = 15;
/** Further than this from the song, the clip is moved; a move takes a moment to load, so not again at once. */
const OFF_S = 0.7;
const BETWEEN_MOVES_MS = 6000;
/** How far ahead a move aims, at most: it plays once it is loaded, the song goes on meanwhile. */
const MOST_AHEAD_S = 5;
/** No picture after this long: the browser waits for a tap on YouTube's own play key. */
const STUCK_MS = 8000;
/** YouTube's states of a clip. */
const ENDED = 0;
const PLAYING = 1;

type ClipFrameProps = {clip: Clip; lengthMs: number | null; playhead: Playhead; onRefused: () => void};

/** The clip without its sound, which comes from the speakers: it plays, pauses and moves with the song. */
const ClipFrame = ({clip, lengthMs, playhead, onRefused}: ClipFrameProps) => {
  const frame = useRef<HTMLIFrameElement>(null);
  const isInStep = null !== lengthMs && Math.abs(clip.lengthS - lengthMs / 1000) <= SAME_LENGTH_S;
  const latest = useRef({playhead, isInStep});
  latest.current = {playhead, isInStep};
  const [hasPlayed, setHasPlayed] = useState(false);
  const [isStuck, setStuck] = useState(false);
  // where it starts, asked once: the player is loaded again when its address changes
  const [address] = useState(() => {
    const startS = isInStep ? Math.max(0, Math.floor(positionOf(playhead, Date.now()) / 1000)) : 0;

    return `${YOUTUBE}/embed/${clip.id}?${new URLSearchParams({
      autoplay: '1',
      mute: '1',
      playsinline: '1',
      controls: '0',
      disablekb: '1',
      fs: '0',
      iv_load_policy: '3',
      rel: '0',
      enablejsapi: '1',
      origin: window.location.origin,
      start: String(startS),
    })}`;
  });

  const tell = useCallback((func: string, args: unknown[] = []) => {
    frame.current?.contentWindow?.postMessage(JSON.stringify({event: 'command', func, args}), YOUTUBE);
  }, []);

  useEffect(() => {
    let movedAt = 0;
    let aheadS = 0;

    const onMessage = ({source, origin, data}: MessageEvent) => {
      if (source !== frame.current?.contentWindow || YOUTUBE !== origin) return;

      const {event, info} = JSON.parse(String(data)) as {
        event: string;
        info?: {currentTime?: number; playerState?: number} | number;
      };

      if ('onError' === event) onRefused();
      if ('infoDelivery' !== event || !info || 'object' !== typeof info) return;

      const {playhead: now, isInStep: follows} = latest.current;

      if (PLAYING === info.playerState) {
        setHasPlayed(true);
        setStuck(false);
        // it starts by itself, even when the song is paused
        if (!now.isPlaying) tell('pauseVideo');
      }

      // shorter than the song: again from its start
      if (ENDED === info.playerState && !follows) tell('seekTo', [0, true]);
      if (undefined === info.currentTime || !follows || !now.isPlaying) return;

      const songS = positionOf(now, Date.now()) / 1000;
      const offS = songS - info.currentTime;

      if (Math.abs(offS) < OFF_S || Date.now() - movedAt < BETWEEN_MOVES_MS || songS > clip.lengthS - 1) return;

      // late again after a move: that is how long it takes to load, so the next one aims further
      aheadS = Math.min(MOST_AHEAD_S, Math.max(0, movedAt && Math.abs(offS) < MOST_AHEAD_S ? aheadS + offS : aheadS));
      movedAt = Date.now();
      tell('seekTo', [songS + aheadS, true]);
    };
    window.addEventListener('message', onMessage);

    return () => window.removeEventListener('message', onMessage);
  }, [clip, onRefused, tell]);

  useEffect(() => {
    if (hasPlayed) tell(playhead.isPlaying ? 'playVideo' : 'pauseVideo');
  }, [hasPlayed, playhead.isPlaying, tell]);

  useEffect(() => {
    if (hasPlayed) return;

    const timer = window.setTimeout(() => setStuck(true), STUCK_MS);

    return () => window.clearTimeout(timer);
  }, [hasPlayed]);

  /** Asks the player to tell how it goes. */
  const listen = () => {
    frame.current?.contentWindow?.postMessage(JSON.stringify({event: 'listening', id: clip.id}), YOUTUBE);
    tell('addEventListener', ['onError']);
  };

  return (
    <iframe
      ref={frame}
      className={isStuck ? 'touchable' : ''}
      src={address}
      title={clip.title}
      allow="autoplay; encrypted-media"
      referrerPolicy="strict-origin-when-cross-origin"
      onLoad={listen}
    />
  );
};

type ClipViewProps = {
  find: Api['clip'];
  /** Null while the next song is not known: the last clip stays. */
  song: PlayingSong | null;
  playhead: Playhead;
  onClose: () => void;
};

/** The playing song's video clip over everything; the next song brings its own. A tap closes it. */
export const ClipView = ({find, song, playhead, onClose}: ClipViewProps) => {
  const [found, setFound] = useState<{clip: Clip; song: PlayingSong} | null>(null);
  const [message, setMessage] = useState<string | null>('Looking for the clip…');
  const refuse = useCallback(() => {
    setFound(null);
    setMessage('YouTube does not let this clip play here');
  }, []);
  const title = song?.title;
  const artist = song?.artist;
  const latest = useRef(song);
  latest.current = song;

  useEffect(() => {
    const wanted = latest.current;

    if (!wanted) return;

    let isCancelled = false;
    setFound(null);
    setMessage('Looking for the clip…');

    (async () => {
      try {
        const clip = await find(wanted);

        if (isCancelled) return;

        setFound(clip && {clip, song: wanted});
        setMessage(clip ? null : `No video clip for ${wanted.title}`);
      } catch (error) {
        if (!isCancelled) setMessage(`😩 ${error instanceof Error ? error.message : 'No answer'}`);
      }
    })();

    return () => {
      isCancelled = true;
    };
  }, [find, title, artist]);

  // nothing under it is seen: the Pi has better to do than to draw it
  useEffect(() => {
    document.documentElement.classList.add('showing-clip');

    const onKey = ({key}: KeyboardEvent) => {
      if ('Escape' === key) onClose();
    };
    window.addEventListener('keydown', onKey);

    return () => {
      document.documentElement.classList.remove('showing-clip');
      window.removeEventListener('keydown', onKey);
    };
  }, [onClose]);

  return (
    <div className="clip" role="dialog" aria-label="Video clip" onClick={onClose}>
      {found && (
        <ClipFrame
          key={found.clip.id}
          clip={found.clip}
          lengthMs={song?.title === found.song.title ? song.lengthMs : found.song.lengthMs}
          playhead={playhead}
          onRefused={refuse}
        />
      )}
      {message && (
        <p className="status" role="status">
          {message}
        </p>
      )}
      <button type="button" className="key main sheet-action">
        Done
      </button>
    </div>
  );
};
