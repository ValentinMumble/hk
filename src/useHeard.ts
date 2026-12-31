import {useCallback, useEffect, useMemo, useRef, useState} from 'react';
import {fromLrclib, heardLengthMs, lrclibSearchUrl, matchScore, type LrclibHit} from '../agent/src/lrclib';
import type {Api, CdKey, HeardDiscChoice, HeardNow, HeardReply, HeardSong, Playhead} from './api';
import {SAFETY_MS, type Changes} from './changes';
import {IS_SCREEN} from './screenMode';
import {timeoutSignal} from './timeout';
import {attempt} from './toast';
import {useFollowed} from './useChanges';
import type {SongLyrics} from './useLyrics';
import {VOLUME_DEBOUNCE_MS} from './usePlayback';

/** The Pi's meter service (screen/meter), asked by the Pi's own screen; anywhere else, the agent passes it on. */
const METER_URL = 'http://127.0.0.1:8097';
/** While something is heard, and while nothing is, when the agent does not tell: a CD started shows after this at most. */
const READ_EVERY_MS = 2000;
const IDLE_EVERY_MS = IS_SCREEN ? READ_EVERY_MS : 6000;
/** While Spotify plays: only for the Charge key. */
const ASIDE_EVERY_MS = 30_000;
/** An agent that does not answer, or too old to know. */
const FAILED_EVERY_MS = 60_000;
/** After a key: the player takes a moment to do it. */
const AFTER_KEY_MS = 300;
const TIMEOUT_MS = 8000;
/** A song heard this long after its end is over, even if nothing else was heard since. */
const ENDED_MS = 3000;

/** Reads what the Pi hears, and presses the CD player's keys. */
export type HeardSource = {
  read: () => Promise<HeardReply>;
  press: (key: CdKey) => Promise<void>;
  setVolume: (volume: number) => Promise<void>;
  /** The owner's CDs, to pick the one that plays. */
  discs: () => Promise<HeardDiscChoice[]>;
};

/** The meter service on the Pi's own screen, else the agent; null without one. */
export const heardSource = (api: Api | null): HeardSource | null => {
  if (!IS_SCREEN) return api && {read: api.heard, press: api.pressCd, setVolume: api.setCdVolume, discs: api.cds};

  const post = async (path: string, refusal: string) => {
    const response = await fetch(`${METER_URL}${path}`, {method: 'POST', signal: timeoutSignal(TIMEOUT_MS)});

    if (!response.ok) throw new Error(refusal);
  };

  return {
    read: async () => (await fetch(`${METER_URL}/heard`, {signal: timeoutSignal(TIMEOUT_MS)})).json(),
    press: key => post(`/cd/${key}`, 'The CD player is off, or not plugged in'),
    setVolume: volume => post(`/cd/volume/${volume}`, 'The Pi does not play the CD'),
    discs: async () => (await (await fetch(`${METER_URL}/cds`, {signal: timeoutSignal(TIMEOUT_MS)})).json()).discs,
  };
};

/** Two readings saying the same: the first is kept, so nothing redraws until something changes. */
const isSame = (one: HeardNow, other: HeardNow) =>
  one.isPlaying === other.isPlaying &&
  one.isStarting === other.isStarting &&
  one.isUnknown === other.isUnknown &&
  one.volume === other.volume &&
  one.song?.key === other.song?.key &&
  one.song?.since === other.song?.since &&
  one.song?.positionS === other.song?.positionS &&
  one.song?.heardAt === other.song?.heardAt;

/** What the Pi hears, with the song's time on this device's clock. */
export type Hearing = HeardNow & {
  readAt: number;
  press: (key: CdKey) => void;
  setVolume: (volume: number) => void;
  discs: HeardSource['discs'];
  /** Back to Spotify's player, until the CD plays again: it stops. */
  leave: () => void;
};

/** The CD player's battery, charged by the Pi's USB only when asked. */
export type Charge = {isCharging: boolean; toggle: () => void};

/**
 * What the Pi hears (a CD, say) while `isOn`, null for nothing: read when the agent says it changed, or every 2 seconds
 * when it cannot say. And its CD player's battery, null without a player, or when the Pi cannot switch its USB power.
 * `isAround` even once left: a CD player is on.
 */
export const useHeard = (
  source: HeardSource | null,
  changes: Changes | null,
  isOn: boolean,
): {hearing: Hearing | null; charge: Charge | null; isAround: boolean} => {
  const [reading, setReading] = useState<{now: HeardNow; clockOffset: number} | null>(null);
  const [isCharging, setCharging] = useState<boolean | null>(null);
  const [isLeft, setLeft] = useState(false);
  const readSoon = useRef<(() => void) | null>(null);
  /** Set while a volume waits to be sent. */
  const volumeTimer = useRef<number | undefined>(undefined);
  const isFollowed = useFollowed(changes, 'heard', () => readSoon.current?.());

  useEffect(() => {
    if (!isOn || !source) setReading(null);
    if (!source) {
      setCharging(null);

      return;
    }

    let isCancelled = false;
    let timer: number | undefined;
    /** The last read asked for: an older one that answers after it says nothing new. */
    let lastRead = 0;
    const read = async () => {
      window.clearTimeout(timer);
      const turn = ++lastRead;
      let next = FAILED_EVERY_MS;

      // a page in the background asks nothing; it reads again when it comes back
      if (document.hidden && !IS_SCREEN) return;

      try {
        const askedAt = Date.now();
        const {heard, isCharging: isChargingNow = null, nowMs} = await source.read();
        if (isCancelled || turn !== lastRead) return;

        setCharging(isChargingNow);
        if (!isOn) {
          timer = window.setTimeout(read, isFollowed ? SAFETY_MS : ASIDE_EVERY_MS);

          return;
        }

        // the Pi told its time halfway through the call, more or less
        const clockOffset = (askedAt + Date.now()) / 2 - nowMs;
        setReading(current => {
          if (!heard) return null;

          // the knob is being turned: what the Pi still says would bring it back
          const isTurning = undefined !== volumeTimer.current && current;
          const now = isTurning ? {...heard, volume: current.now.volume} : heard;

          return current && isSame(current.now, now) ? current : {now, clockOffset};
        });
        next = isFollowed ? SAFETY_MS : heard ? READ_EVERY_MS : IDLE_EVERY_MS;
      } catch {
        if (isCancelled || turn !== lastRead) return;

        setReading(null);
        setCharging(null);
        if (IS_SCREEN) next = READ_EVERY_MS;
      }

      window.clearTimeout(timer);
      timer = window.setTimeout(read, next);
    };

    read();
    readSoon.current = read;
    document.addEventListener('visibilitychange', read);

    return () => {
      isCancelled = true;
      readSoon.current = null;
      window.clearTimeout(timer);
      document.removeEventListener('visibilitychange', read);
    };
  }, [source, isOn, isFollowed]);

  const isPlaying = reading?.now.isPlaying ?? false;

  // Left: a CD started again comes back
  useEffect(() => {
    if (isPlaying) setLeft(false);
  }, [isPlaying]);

  const press = useCallback(
    (key: CdKey) => {
      if (!source) return;

      attempt(async () => {
        try {
          await source.press(key);
        } finally {
          // refused too: the Charge key lights before the answer
          window.setTimeout(() => readSoon.current?.(), AFTER_KEY_MS);
        }
      });
    },
    [source],
  );
  const setVolume = useCallback(
    (volume: number) => {
      if (!source) return;

      // shown at once, so quick taps add up
      setReading(current => current && {...current, now: {...current.now, volume}});
      window.clearTimeout(volumeTimer.current);
      volumeTimer.current = window.setTimeout(() => {
        volumeTimer.current = undefined;
        attempt(() => source.setVolume(volume));
      }, VOLUME_DEBOUNCE_MS);
    },
    [source],
  );
  const charge = useMemo(() => {
    if (null === isCharging) return null;

    return {
      isCharging,
      toggle: () => {
        setCharging(!isCharging);
        press('charge');
      },
    };
  }, [isCharging, press]);

  const hearing = useMemo(() => {
    if (!reading || isLeft || !source) return null;

    const {now, clockOffset} = reading;

    const leave = () => {
      setLeft(true);
      if (now.isCd && now.isPlaying) press('stop');
    };

    return {...now, readAt: (now.song?.heardAt ?? 0) + clockOffset, press, setVolume, discs: source.discs, leave};
  }, [reading, isLeft, source, press, setVolume]);

  return {hearing, charge, isAround: null !== reading};
};

/** The heard song as a playhead for the lyrics: it goes on from where Shazam placed it. */
export const heardPlayhead = ({song, readAt, isPlaying}: Hearing): Playhead => ({
  trackId: song ? `heard:${song.key}` : null,
  progressMs: (song?.positionS ?? 0) * 1000,
  readAt,
  isPlaying,
  correctedS: song?.correctedS,
});

/** This play of the heard song, the same on every HK: what its lyrics' delay is kept by. */
export const heardId = ({song}: Hearing): string | null => (song ? `cd:${song.key}:${song.since ?? ''}` : null);

/**
 * The heard song's words from LRCLIB, and its length. Shazam gives no length: the sleeve does, on a disc the owner has,
 * and tells which recording's lines to take; otherwise, the length most of LRCLIB's lines agree with.
 */
export const useHeardLyrics = (song: HeardSong | null): SongLyrics & {durationMs: number | null} => {
  const [found, setFound] = useState<{key: string; lyrics: SongLyrics; durationMs: number | null} | null>(null);
  const artist = song?.artist;
  const title = song?.title;
  const key = song?.key;
  const sleeveS = song?.disc?.tracks[song.disc.at]?.lengthS ?? null;

  useEffect(() => {
    if (!artist || !title || !key) return;

    let isCancelled = false;

    (async () => {
      try {
        const response = await fetch(lrclibSearchUrl({artist, title}), {signal: timeoutSignal(TIMEOUT_MS)});
        const hits = (await response.json()) as LrclibHit[];
        const first = hits.find(hit => matchScore(hit.artistName, hit.trackName, artist, title) > 0);
        const lengthS = sleeveS ?? first?.duration;
        const durationMs = heardLengthMs(hits, {artist, title}, sleeveS) ?? (lengthS ? lengthS * 1000 : null);
        const result = fromLrclib(hits, {artist, title, durationMs: durationMs ?? undefined});
        const lyrics = result
          ? {shown: {...result, trackId: `heard:${key}`}, error: null}
          : {shown: null, error: 'No lyrics found for this song'};

        if (!isCancelled) setFound({key, lyrics, durationMs});
      } catch {
        const durationMs = sleeveS && sleeveS * 1000;
        if (!isCancelled) setFound({key, lyrics: {shown: null, error: 'LRCLIB unreachable'}, durationMs});
      }
    })();

    return () => {
      isCancelled = true;
    };
  }, [artist, title, key, sleeveS]);

  return found && found.key === key
    ? {...found.lyrics, durationMs: found.durationMs}
    : {shown: null, error: null, durationMs: null};
};

/** Where the heard song is now, in ms, ticking every half second while it plays; null for none, or once it is over. */
export const useHeardPosition = (hearing: Hearing | null, durationMs: number | null): number | null => {
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    if (!hearing?.song || !hearing.isPlaying) return;

    setNow(Date.now());
    const timer = window.setInterval(() => setNow(Date.now()), 500);

    return () => window.clearInterval(timer);
  }, [hearing]);

  if (!hearing?.song) return null;

  const {song, readAt, isPlaying} = hearing;
  const position = song.positionS * 1000 + (isPlaying ? Math.max(0, now - readAt) : 0);

  return durationMs && position > durationMs + ENDED_MS ? null : position;
};
