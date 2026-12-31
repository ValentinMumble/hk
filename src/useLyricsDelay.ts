import {useCallback, useEffect, useRef, useState} from 'react';
import type {Api, LyricsDelay as AgentLyricsDelay} from './api';
import {SAFETY_MS, type Changes} from './changes';
import {useFollowed} from './useChanges';

/** While lyrics are on screen, from an agent that does not tell: another HK may move them. */
const READ_EVERY_MS = 3000;

/** How far a song's lyrics were moved by hand, in seconds, null while they were not; and moving them. */
export type LyricsDelay = {delayS: number | null; setDelay: (delayS: number) => void};

/**
 * The delay of this song's lyrics, the same on every HK through the agent; without one, on this page only. Another song
 * starts without any.
 */
export const useLyricsDelay = (
  api: Api | null,
  changes: Changes | null,
  songId: string | null,
  isShown: boolean,
): LyricsDelay => {
  const [moved, setMoved] = useState<{id: string; delayS: number} | null>(null);
  /** Goes up with each move made here: a delay read before it is out of date. */
  const moves = useRef(0);
  /** Sent one at a time, so the last move is the one that stays. */
  const unsent = useRef<AgentLyricsDelay | null>(null);
  const isSending = useRef(false);
  const readNow = useRef<(() => void) | null>(null);
  const isFollowed = useFollowed(changes, 'delay', () => readNow.current?.());

  useEffect(() => {
    if (!api || !songId || !isShown) return;

    let isCancelled = false;
    const read = async () => {
      if (document.hidden || isSending.current) return;

      const movesBefore = moves.current;
      try {
        const {id, delayS} = await api.lyricsDelay();

        if (isCancelled || id !== songId || movesBefore !== moves.current) return;

        setMoved(current => (current?.id === id && current.delayS === delayS ? current : {id, delayS}));
      } catch {
        // no agent, or an older one
      }
    };

    read();
    readNow.current = read;
    const timer = window.setInterval(read, isFollowed ? SAFETY_MS : READ_EVERY_MS);
    document.addEventListener('visibilitychange', read);

    return () => {
      isCancelled = true;
      readNow.current = null;
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', read);
    };
  }, [api, songId, isShown, isFollowed]);

  const setDelay = useCallback(
    (delayS: number) => {
      if (!songId) return;

      moves.current += 1;
      setMoved({id: songId, delayS});
      unsent.current = {id: songId, delayS};
      if (isSending.current) return;

      isSending.current = true;
      (async () => {
        while (unsent.current) {
          const next = unsent.current;
          unsent.current = null;

          try {
            await api?.setLyricsDelay(next);
          } catch {
            // it stays on this page
          }
        }
        isSending.current = false;
      })();
    },
    [api, songId],
  );

  return {delayS: moved && moved.id === songId ? moved.delayS : null, setDelay};
};
