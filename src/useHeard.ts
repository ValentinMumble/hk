import {useEffect, useState} from 'react';
import {fromLrclib, lrclibSearchUrl, matchScore, type LrclibHit} from '../agent/src/lrclib';
import type {Playhead} from './api';
import {timeoutSignal} from './timeout';
import type {SongLyrics} from './useLyrics';

/** The Pi's meter service (screen/meter): hear.py leaves there the song the microphone heard. */
const HEARD_URL = 'http://127.0.0.1:8097/heard';
const READ_EVERY_MS = 2000;
const TIMEOUT_MS = 8000;
/** A song heard this long after its end is over, even if nothing else was heard since. */
const ENDED_MS = 3000;

/** A song the Pi's microphone heard (a CD through the speakers, say), as Shazam knows it. */
export type HeardSong = {
  title: string;
  artist: string;
  album: string | null;
  artwork: string | null;
  key: string;
  /** Where the song stood at heardAt, in seconds. */
  positionS: number;
  /** When, in ms since 1970. */
  heardAt: number;
};

/** The song the microphone hears, read from the meter service every 2 seconds while `isOn`; null for none. */
export const useHeard = (isOn: boolean): HeardSong | null => {
  const [song, setSong] = useState<HeardSong | null>(null);

  useEffect(() => {
    if (!isOn) {
      setSong(null);
      return;
    }

    let isCancelled = false;
    const read = async () => {
      try {
        const response = await fetch(HEARD_URL, {signal: timeoutSignal(TIMEOUT_MS)});
        const next = (await response.json()) as HeardSong | null;
        // the same song keeps its object, so nothing redraws until it is heard again
        if (!isCancelled)
          setSong(current =>
            current && next && current.key === next.key && current.heardAt === next.heardAt ? current : next,
          );
      } catch {
        // no meter service (not on the Pi): nothing heard
        if (!isCancelled) setSong(null);
      }
    };

    read();
    const timer = window.setInterval(read, READ_EVERY_MS);

    return () => {
      isCancelled = true;
      window.clearInterval(timer);
    };
  }, [isOn]);

  return song;
};

/** The heard song as a playhead for the lyrics: it plays on from where Shazam placed it. */
export const heardPlayhead = (song: HeardSong): Playhead => ({
  trackId: `heard:${song.key}`,
  progressMs: song.positionS * 1000,
  readAt: song.heardAt,
  isPlaying: true,
});

/**
 * The heard song's words from LRCLIB, and its length. Shazam gives no length, so the time-coded lines of the first
 * LRCLIB hit of this song that has them are taken, with that hit's length.
 */
export const useHeardLyrics = (song: HeardSong | null): SongLyrics & {durationMs: number | null} => {
  const [found, setFound] = useState<{key: string; lyrics: SongLyrics; durationMs: number | null} | null>(null);
  const artist = song?.artist;
  const title = song?.title;
  const key = song?.key;

  useEffect(() => {
    if (!artist || !title || !key) return;

    let isCancelled = false;

    (async () => {
      try {
        const response = await fetch(lrclibSearchUrl({artist, title}), {signal: timeoutSignal(TIMEOUT_MS)});
        const hits = (await response.json()) as LrclibHit[];
        const ofThisSong = hits.filter(hit => matchScore(hit.artistName, hit.trackName, artist, title) > 0);
        const timed = ofThisSong.find(hit => hit.syncedLyrics) ?? ofThisSong[0];
        const durationMs = timed ? timed.duration * 1000 : null;
        const result = fromLrclib(hits, {artist, title, durationMs: durationMs ?? undefined});
        const lyrics = result
          ? {shown: {...result, trackId: `heard:${key}`}, error: null}
          : {shown: null, error: 'No lyrics found for this song'};

        if (!isCancelled) setFound({key, lyrics, durationMs});
      } catch {
        if (!isCancelled) setFound({key, lyrics: {shown: null, error: 'LRCLIB unreachable'}, durationMs: null});
      }
    })();

    return () => {
      isCancelled = true;
    };
  }, [artist, title, key]);

  return found && found.key === key
    ? {...found.lyrics, durationMs: found.durationMs}
    : {shown: null, error: null, durationMs: null};
};

/** Where the heard song is now, in ms, ticking every half second; null once it is over. */
export const useHeardPosition = (song: HeardSong | null, durationMs: number | null): number | null => {
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    if (!song) return;

    const timer = window.setInterval(() => setNow(Date.now()), 500);

    return () => window.clearInterval(timer);
  }, [song]);

  if (!song) return null;

  const position = song.positionS * 1000 + Math.max(0, now - song.heardAt);

  return durationMs && position > durationMs + ENDED_MS ? null : position;
};
