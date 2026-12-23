import {useCallback, useEffect, useRef, useState} from 'react';
import type {Api, Clip, PlayingSong} from './api';

/** A song skipped before this is not worth a search; the length of one heard on a CD comes meanwhile too. */
const AHEAD_MS = 3000;

/** What was found for a song: its clip, else why there is none. A search that failed is made again only when asked for. */
export type FoundClip = {song: PlayingSong; clip: Clip | null; message: string | null; hasFailed: boolean};

/** What the clip's key needs. */
export type ClipControl = {isNone: boolean; open: () => void};

const isSame = (one: PlayingSong, other: PlayingSong) => one.title === other.title && one.artist === other.artist;

const isPageVisible = () => 'visible' === document.visibilityState;

/**
 * The playing song's clip, looked for once a song: ahead while it plays on a page that is seen, so its key opens it at
 * once or is off when there is none, else when asked for.
 */
export const useClip = (find: Api['clip'] | null, song: PlayingSong | null, isPlaying: boolean) => {
  const [found, setFound] = useState<FoundClip | null>(null);
  const [isOpen, setOpen] = useState(false);
  const [isVisible, setVisible] = useState(isPageVisible);
  const latest = useRef(song);
  latest.current = song;
  const title = song?.title;
  const artist = song?.artist;
  /** Null while the next song is not known: the last clip stays. */
  const current = found && (!song || isSame(found.song, song)) ? found : null;
  const isWanted = Boolean(find && song && !current && (isOpen || (isPlaying && isVisible)));

  useEffect(() => {
    const update = () => setVisible(isPageVisible());
    document.addEventListener('visibilitychange', update);

    return () => document.removeEventListener('visibilitychange', update);
  }, []);

  useEffect(() => {
    if (!isWanted || !find) return;

    let isCancelled = false;
    const timer = window.setTimeout(
      async () => {
        const wanted = latest.current;

        if (!wanted) return;

        try {
          const clip = await find(wanted);

          if (isCancelled) return;

          setFound({song: wanted, clip, message: clip ? null : `No video clip for ${wanted.title}`, hasFailed: false});
        } catch (error) {
          if (isCancelled) return;

          const message = `😩 ${error instanceof Error ? error.message : 'No answer'}`;
          setFound({song: wanted, clip: null, message, hasFailed: true});
        }
      },
      isOpen ? 0 : AHEAD_MS,
    );

    return () => {
      isCancelled = true;
      window.clearTimeout(timer);
    };
  }, [find, title, artist, isWanted, isOpen]);

  const open = () => {
    if (found?.hasFailed) setFound(null);
    setOpen(true);
  };
  const close = useCallback(() => setOpen(false), []);
  /** Its owner lets it play on YouTube only, which is told once it is loaded. */
  const refuse = useCallback(
    () => setFound(last => last && {...last, clip: null, message: 'YouTube does not let this clip play here'}),
    [],
  );

  return {
    isOpen,
    open,
    close,
    refuse,
    found: current,
    isNone: Boolean(song && current && !current.clip && !current.hasFailed),
  };
};
