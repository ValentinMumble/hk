import type {Settings} from './settings';

// The agent's own types, so the two sides cannot drift apart; type-only, nothing of the agent ends up in the bundle
import type {
  Clip,
  FoundTrack,
  HeardDiscChoice,
  HeardNow,
  HeardReply,
  HeardSong,
  HueScene,
  HueState,
  Light,
  LyricsDelay,
  LyricsLine,
  LyricsResult as AgentLyricsResult,
  PlaybackState,
  SongNames,
  SpotifyDevice,
  SpotifyPlaylist,
  SpotifyTrack,
} from '../agent/src/types';
import {timeoutSignal} from './timeout';

export type {
  Clip,
  FoundTrack,
  HeardDiscChoice,
  HeardNow,
  HeardReply,
  HeardSong,
  HueScene,
  HueState,
  Light,
  LyricsDelay,
  LyricsLine,
  PlaybackState,
  SpotifyDevice,
  SpotifyPlaylist,
  SpotifyTrack,
};
/** The CD player's keys; play also pauses. */
export type CdKey = 'play' | 'stop' | 'next' | 'previous' | 'charge' | 'recheck' | `track/${number}` | `disc/${string}`;
export type RepeatState = PlaybackState['repeat'];

/** Lyrics as the agent's route sends them: with the song they belong to. */
export type LyricsResult = AgentLyricsResult & {trackId: string | null};
/** Where the player is in the song, as last read: enough to follow it between reads. */
export type Playhead = {
  trackId: string | null;
  progressMs: number;
  readAt: number;
  isPlaying: boolean;
  /** How far Shazam has moved a song heard since it began, in seconds: lyrics moved by hand do not follow it. */
  correctedS?: number;
  /** Which song, to look for its clip. */
  song?: PlayingSong | null;
};
export type PlayingSong = {title: string; artist: string; lengthMs: number | null};

/** Where the song is now, in ms. */
export const positionOf = (playhead: Playhead, now: number) =>
  playhead.isPlaying ? playhead.progressMs + now - playhead.readAt : playhead.progressMs;

export type AgentInfo = {
  ok: boolean;
  mock: boolean;
  sources: string[];
  version?: string;
  build?: {sha: string; date: string} | null;
  uptime?: number;
  /** Missing from an older agent, which always had a bridge. */
  hue?: {configured: boolean};
  spotify: {configured: boolean; connected: boolean};
  lyrics?: {configured: boolean; genius?: boolean};
};

/** What the player needs from Spotify: answered by Spotify itself once signed in on this device, else by the agent. */
export type SpotifyPlayer = {
  state: () => Promise<PlaybackState>;
  play: (what?: {uri?: string; contextUri?: string}) => Promise<void>;
  pause: () => Promise<void>;
  next: () => Promise<void>;
  previous: () => Promise<void>;
  seek: (positionMs: number) => Promise<void>;
  volume: (percent: number) => Promise<void>;
  transfer: (deviceId: string, play: boolean) => Promise<void>;
  like: (trackId: string, saved: boolean) => Promise<void>;
  queue: () => Promise<SpotifyTrack[]>;
  devices: () => Promise<SpotifyDevice[]>;
  playlists: () => Promise<SpotifyPlaylist[]>;
  /** A song heard from a CD, to like it; null when Spotify lacks it. */
  find: (song: SongNames) => Promise<FoundTrack | null>;
  logout: () => Promise<void>;
};

/** No answer at all, so what is on screen may still be right. */
export class Unreachable extends Error {}

/** Reads give up after this, so a switched-off agent shows as offline instead of "checking". */
const READ_TIMEOUT_MS = 10_000;
/** The agent asks YouTube for the results, then whether the clip may play here. */
const CLIP_TIMEOUT_MS = 20_000;
/** The agent may ask LRCLIB, then Genius twice. */
const LYRICS_TIMEOUT_MS = 20_000;

export const createApi = ({agentUrl, token}: Settings) => {
  const call = async <T = void>(
    method: 'GET' | 'POST',
    path: string,
    body?: unknown,
    timeoutMs = 'GET' === method ? READ_TIMEOUT_MS : undefined,
  ): Promise<T> => {
    let response: Response;

    try {
      response = await fetch(`${agentUrl}${path}`, {
        method,
        headers: {
          authorization: `Bearer ${token}`,
          ...(body === undefined ? {} : {'content-type': 'application/json'}),
        },
        body: body === undefined ? undefined : JSON.stringify(body),
        signal: timeoutMs ? timeoutSignal(timeoutMs) : undefined,
      });
    } catch {
      throw new Unreachable('Agent unreachable');
    }

    if (204 === response.status) return undefined as T;

    const data = await response.json().catch(() => undefined);

    if (!response.ok) throw new Error(data?.error ?? `HTTP ${response.status}`);
    // A page instead of data (a café's or a hotel's Wi-Fi login): an error, never empty data shown.
    if (undefined === data) throw new Error('No answer from the agent: check the connection');

    return data as T;
  };

  return {
    /** The agent's stream of changes, which stays open (changes.ts). */
    changes: (signal: AbortSignal) =>
      fetch(`${agentUrl}/changes`, {headers: {authorization: `Bearer ${token}`}, signal}),
    info: () => call<AgentInfo>('GET', '/'),
    hk: (command: string) => call('POST', `/hk/${command}`),
    hkSource: (source: string) => call('POST', '/hk/source', {source}),
    hkStatus: () => call<{response: string}>('POST', '/hk/status', undefined, READ_TIMEOUT_MS),
    pairHue: () => call('POST', '/hue/pair', {}),
    forgetHue: () => call('POST', '/hue/forget', {}),
    lights: () => call<Light[]>('GET', '/hue/lights'),
    allLights: (state: HueState) => call('POST', '/hue/all', state),
    setLight: (id: string, state: HueState) => call('POST', `/hue/lights/${id}`, state),
    toggleLight: (id: string) => call<{on: boolean}>('POST', `/hue/lights/${id}/toggle`),
    scenes: () => call<HueScene[]>('GET', '/hue/scenes'),
    recallScene: (id: string) => call('POST', `/hue/scenes/${encodeURIComponent(id)}`),
    heard: () => call<HeardReply>('GET', '/heard'),
    pressCd: (key: CdKey) => call('POST', `/cd/${key}`),
    cds: () => call<HeardDiscChoice[]>('GET', '/cds'),
    /** The song's video clip on YouTube, null for none. */
    clip: ({title, artist, lengthMs}: PlayingSong) =>
      call<Clip | null>(
        'GET',
        `/clip?${new URLSearchParams({title, artist, lengthS: String(Math.round((lengthMs ?? 0) / 1000))})}`,
        undefined,
        CLIP_TIMEOUT_MS,
      ),
    setCdVolume: (volume: number) => call('POST', `/cd/volume/${volume}`),
    lyricsDelay: () => call<LyricsDelay>('GET', '/lyrics/delay'),
    setLyricsDelay: (delay: LyricsDelay) => call('POST', '/lyrics/delay', delay),
    lyrics: () => call<LyricsResult>('GET', '/lyrics', undefined, LYRICS_TIMEOUT_MS),
    update: () => call<{sha: string; date: string}>('POST', '/update', {}),
    restartVolumio: () => call('POST', '/volumio/restart', {}),
    spotify: {
      authUrl: (redirect: string, state: string) =>
        call<{url: string}>('GET', `/spotify/auth-url?${new URLSearchParams({redirect, state})}`),
      authorize: (code: string, redirectUri: string) => call('POST', '/spotify/authorize', {code, redirectUri}),
      state: () => call<PlaybackState>('GET', '/spotify/state'),
      play: (body: {uri?: string; contextUri?: string} = {}) => call('POST', '/spotify/play', body),
      pause: () => call('POST', '/spotify/pause', {}),
      next: () => call('POST', '/spotify/next', {}),
      previous: () => call('POST', '/spotify/previous', {}),
      seek: (positionMs: number) => call('POST', '/spotify/seek', {positionMs}),
      volume: (percent: number) => call('POST', '/spotify/volume', {percent}),
      shuffle: (state: boolean) => call('POST', '/spotify/shuffle', {state}),
      repeat: (state: RepeatState) => call('POST', '/spotify/repeat', {state}),
      transfer: (deviceId: string, play: boolean) => call('POST', '/spotify/transfer', {deviceId, play}),
      like: (trackId: string, saved: boolean) => call('POST', '/spotify/like', {trackId, saved}),
      queue: () => call<SpotifyTrack[]>('GET', '/spotify/queue'),
      radio: (trackId: string) => call<{queued: number}>('POST', '/spotify/radio', {trackId}),
      addToQueue: (uri: string) => call('POST', '/spotify/queue', {uri}),
      logout: () => call('POST', '/spotify/logout', {}),
      devices: () => call<SpotifyDevice[]>('GET', '/spotify/devices'),
      playlists: () => call<SpotifyPlaylist[]>('GET', '/spotify/playlists'),
      find: ({title, artist, album = ''}: SongNames) =>
        call<FoundTrack | null>('GET', `/spotify/find?${new URLSearchParams({title, artist, album})}`),
      search: (query: string) => call<SpotifyTrack[]>('GET', `/spotify/search?${new URLSearchParams({q: query})}`),
    },
  };
};

export type Api = ReturnType<typeof createApi>;
