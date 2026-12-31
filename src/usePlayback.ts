import {useCallback, useEffect, useRef, useState} from 'react';
import type {PlaybackState, SpotifyPlayer} from './api';
import {SAFETY_MS, type Changes} from './changes';
import {attempt} from './toast';
import {useFollowed} from './useChanges';

const POLL_MS = 2000;
const AFTER_ACTION_MS = 400;
/** Then once more, for a change Spotify took longer to make. */
const SETTLED_MS = 2500;
export const VOLUME_DEBOUNCE_MS = 300;
/** One tap on a volume key. The Mac app and its volume keys (hk-keys) move by as much. */
export const VOLUME_STEP = 3;
/** The end of a song, while its disc slows down. */
export const ENDING_MS = 1000;
/** The next song is read this long after the end: Spotify takes a moment to start it. */
const AFTER_END_MS = 500;
/** How long a play or pause tap wins over reads that do not show it yet: Spotify takes a moment to catch up. */
const PENDING_PLAY_MS = 3000;

/**
 * Spotify's playback, read when the agent says it changed, or every few seconds when it cannot say, while the app is
 * visible; a local clock follows the position in between. Actions run through `act`, which reads the state again a
 * moment later; play and pause flip at once.
 */
export const usePlayback = (
  spotify: SpotifyPlayer,
  connected: boolean,
  changes: Changes | null,
  idlePollMs = POLL_MS,
) => {
  const [state, setState] = useState<PlaybackState | null>(null);
  const [progress, setProgress] = useState(0);
  const [volume, setVolume] = useState<number | null>(null);
  const [isEnding, setEnding] = useState(false);
  const volumeTimer = useRef<number | undefined>(undefined);
  const settledTimer = useRef<number | undefined>(undefined);
  /** Its timer reads again once the tap has had its time. */
  const pendingPlay = useRef<{isPlaying: boolean; until: number; timer?: number} | null>(null);
  /** Read less often while nothing plays: a screen that is always on would otherwise ask all day. */
  const isPlayingRef = useRef(false);
  /** The last read asked for: an older one that answers after it says nothing new. */
  const lastRead = useRef(0);
  const hasFailed = useRef(false);
  const readNow = useRef<(() => void) | null>(null);

  const refresh = useCallback(async () => {
    const read = ++lastRead.current;

    try {
      const next = await spotify.state();
      if (read !== lastRead.current) return;

      hasFailed.current = false;
      const pending = pendingPlay.current;

      if (pending && next.isPlaying !== pending.isPlaying && Date.now() < pending.until) {
        window.clearTimeout(pending.timer);
        pending.timer = window.setTimeout(refresh, pending.until - Date.now());

        return;
      }

      pendingPlay.current = null;
      isPlayingRef.current = next.isPlaying;
      setState(next);
      setVolume(current =>
        null === current || undefined === volumeTimer.current ? (next.device?.volume ?? current) : current,
      );
    } catch (error) {
      // keep the last known state, the next poll retries
      hasFailed.current = true;
      console.warn(error);
    }
  }, [spotify]);

  const isFollowed = useFollowed(changes, 'playback', () => readNow.current?.());

  // Poll while visible
  useEffect(() => {
    if (!connected) return;

    let isCancelled = false;
    let timer: number | undefined;
    const read = async () => {
      if ('visible' === document.visibilityState) await refresh();
      if (isCancelled) return;

      window.clearTimeout(timer);
      timer = window.setTimeout(
        read,
        isFollowed && !hasFailed.current ? SAFETY_MS : isPlayingRef.current ? POLL_MS : idlePollMs,
      );
    };

    read();
    readNow.current = read;
    document.addEventListener('visibilitychange', read);

    return () => {
      isCancelled = true;
      readNow.current = null;
      window.clearTimeout(timer);
      document.removeEventListener('visibilitychange', read);
    };
  }, [connected, refresh, idlePollMs, isFollowed]);

  // Local progress between polls
  useEffect(() => {
    if (!state) return;

    const update = () => setProgress(state.isPlaying ? state.progressMs + Date.now() - state.readAt : state.progressMs);
    update();
    const timer = window.setInterval(update, 500);

    return () => window.clearInterval(timer);
  }, [state]);

  // The song's last second, then the next song as soon as it plays, without waiting for the next poll
  useEffect(() => {
    const left =
      state?.isPlaying && state.track ? state.track.durationMs - state.progressMs - Date.now() + state.readAt : null;
    setEnding(null !== left && left <= ENDING_MS);

    if (null === left || left <= 0) return;

    const ending = window.setTimeout(() => setEnding(true), left - ENDING_MS);
    const ended = window.setTimeout(() => {
      if ('visible' === document.visibilityState) refresh();
    }, left + AFTER_END_MS);

    return () => {
      window.clearTimeout(ending);
      window.clearTimeout(ended);
    };
  }, [state, refresh]);

  const act = useCallback(
    (action: () => Promise<unknown>, label?: string) =>
      attempt(async () => {
        await action();
        window.setTimeout(refresh, AFTER_ACTION_MS);
        window.clearTimeout(settledTimer.current);
        settledTimer.current = window.setTimeout(refresh, SETTLED_MS);
      }, label),
    [refresh],
  );

  // Flips at once: the button, the paused look and the clock change before Spotify answers; a failure puts them back
  const togglePlay = () => {
    if (!state) return act(() => spotify.play());

    const wasPlaying = state.isPlaying;
    const now = Date.now();
    const position = wasPlaying ? state.progressMs + now - state.readAt : state.progressMs;
    pendingPlay.current = {isPlaying: !wasPlaying, until: now + PENDING_PLAY_MS};
    setState(current => current && {...current, isPlaying: !wasPlaying, progressMs: position, readAt: now});

    return act(async () => {
      try {
        await (wasPlaying ? spotify.pause() : spotify.play());
      } catch (error) {
        pendingPlay.current = null;
        setState(current => current && {...current, isPlaying: wasPlaying});
        throw error;
      }
    });
  };

  /** Jumps in the song; the clock moves there at once, before Spotify answers. */
  const seekTo = (positionMs: number) => {
    setState(current => current && {...current, progressMs: positionMs, readAt: Date.now()});

    return act(() => spotify.seek(positionMs));
  };

  const changeVolume = (value: number) => {
    setVolume(value);
    window.clearTimeout(volumeTimer.current);
    volumeTimer.current = window.setTimeout(() => {
      volumeTimer.current = undefined;
      act(() => spotify.volume(value));
    }, VOLUME_DEBOUNCE_MS);
  };

  const stepVolume = (delta: number) =>
    changeVolume(Math.min(100, Math.max(0, (volume ?? state?.device?.volume ?? 50) + delta)));

  return {state, setState, progress, isEnding, volume, refresh, act, togglePlay, seekTo, changeVolume, stepVolume};
};
