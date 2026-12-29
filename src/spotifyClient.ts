import {fromLrclib, lrclibSearchUrl, type LrclibHit} from '../agent/src/lrclib';
import {
  likedFirst,
  sameSongs,
  songQuery,
  toDevices,
  toPlaybackState,
  toPlaylists,
  toQueue,
} from '../agent/src/spotify-replies';
import {Unreachable, type LyricsResult, type SpotifyPlayer} from './api';
import {forgetLogin, loadLogin, LoginExpired, renewLogin, type SpotifyLogin} from './spotifyLogin';
import {timeoutSignal} from './timeout';

/** Spotify's Web API and LRCLIB, straight from this device, so the player and the lyrics work without the agent. */
const API = 'https://api.spotify.com/v1';
const TIMEOUT_MS = 10_000;
const RENEWAL_MARGIN_MS = 30_000;
/** How long to stay quiet when Spotify says too many requests came in, and not for how long. */
const PAUSE_MS = 30_000;
const DEVICE_KEY = 'hk.spotify.device';
const WAKE_MS = 800;

class SpotifyError extends Error {
  constructor(
    message: string,
    public reason?: string,
  ) {
    super(message);
  }
}

type Options = {query?: Record<string, string | number>; body?: unknown};

export type DirectPlayer = SpotifyPlayer & {
  /** The playing song's words from LRCLIB, or null when it does not have them. */
  lyrics: () => Promise<LyricsResult | null>;
};

/** `onExpired` is told when Spotify ended the login, which is then forgotten. */
export const createSpotifyClient = (onExpired: () => void): DirectPlayer => {
  let pausedUntil = 0;
  let userId: string | null = null;
  /** Whether songs are in Liked Songs, remembered so that following the playback does not ask each time. */
  const savedSongs = new Map<string, boolean>();

  /** A fresh login in place of `stale`; one that Spotify ended is forgotten. */
  const renewed = async (stale: SpotifyLogin | null) => {
    try {
      if (!stale) throw new LoginExpired();

      return await renewLogin(stale);
    } catch (error) {
      if (error instanceof LoginExpired) {
        forgetLogin();
        onExpired();
      }
      throw error;
    }
  };

  const send = async (method: string, path: string, {query, body}: Options = {}, isRetry = false): Promise<string> => {
    if (Date.now() < pausedUntil) throw new SpotifyError('Spotify: too many requests, trying again later');

    const kept = loadLogin();
    const login = kept && kept.expiresAt - Date.now() > RENEWAL_MARGIN_MS ? kept : await renewed(kept);
    const search = query
      ? `?${new URLSearchParams(Object.entries(query).map(([name, value]): [string, string] => [name, String(value)]))}`
      : '';
    let response: Response;

    try {
      response = await fetch(`${API}${path}${search}`, {
        method,
        headers: {
          authorization: `Bearer ${login.accessToken}`,
          ...(undefined === body ? {} : {'content-type': 'application/json'}),
        },
        body: undefined === body ? undefined : JSON.stringify(body),
        signal: timeoutSignal(TIMEOUT_MS),
      });
    } catch {
      throw new Unreachable('Spotify unreachable: check the connection');
    }

    if (401 === response.status && !isRetry) {
      // Past its time for Spotify, whatever the clock here says
      await renewed(login);

      return send(method, path, {query, body}, true);
    }

    if (429 === response.status) {
      pausedUntil = Date.now() + (Number(response.headers.get('retry-after')) * 1000 || PAUSE_MS);
      throw new SpotifyError('Spotify: too many requests, trying again later');
    }

    const text = await response.text();

    if (!response.ok) {
      let error: {message?: string; reason?: string} | undefined;

      try {
        error = JSON.parse(text).error;
      } catch {
        // No details: the status says it
      }

      throw new SpotifyError(`Spotify: ${error?.message ?? `HTTP ${response.status}`}`, error?.reason);
    }

    return text;
  };

  /** Nothing at all is an answer too: that is how Spotify says that nothing plays. */
  const get = async (path: string, query?: Options['query']): Promise<unknown> => {
    const text = await send('GET', path, {query});

    return text ? JSON.parse(text) : null;
  };

  const devices = async () => toDevices(await get('/me/player/devices')).filter(device => device.id);

  const transfer = async (deviceId: string, play: boolean) => {
    await send('PUT', '/me/player', {body: {device_ids: [deviceId], play}});
  };

  /** A player command. Spotify refuses it when no device is active: the last one used is woken up, else the first. */
  const command = async (method: string, path: string, options?: Options) => {
    try {
      await send(method, path, options);
    } catch (error) {
      if (!(error instanceof SpotifyError) || 'NO_ACTIVE_DEVICE' !== error.reason) throw error;

      const found = await devices();
      const last = window.localStorage.getItem(DEVICE_KEY);
      const target = found.find(device => device.id === last) ?? found[0];

      if (!target) throw new Error('No Spotify device found: open Spotify on one first');

      await transfer(target.id, false);
      await new Promise(resolve => setTimeout(resolve, WAKE_MS));
      await send(method, path, options);
    }
  };

  const isSaved = async (trackId: string) => {
    const known = savedSongs.get(trackId);

    if (undefined !== known) return known;

    const [saved = false] = (await get('/me/tracks/contains', {ids: trackId})) as boolean[];
    if (savedSongs.size > 50) savedSongs.clear();
    savedSongs.set(trackId, saved);

    return saved;
  };

  const state = async () => {
    const playback = toPlaybackState(await get('/me/player'));

    if (playback.device?.id) window.localStorage.setItem(DEVICE_KEY, playback.device.id);

    if (playback.track?.id) {
      try {
        playback.track.saved = await isSaved(playback.track.id);
      } catch {
        // A failed look at Liked Songs only leaves the heart empty
      }
    }

    return playback;
  };

  return {
    state,
    play: ({uri, contextUri} = {}) =>
      command('PUT', '/me/player/play', {
        body: uri ? {uris: [uri]} : contextUri ? {context_uri: contextUri} : undefined,
      }),
    pause: () => command('PUT', '/me/player/pause'),
    next: () => command('POST', '/me/player/next'),
    previous: () => command('POST', '/me/player/previous'),
    seek: positionMs => command('PUT', '/me/player/seek', {query: {position_ms: Math.max(0, Math.round(positionMs))}}),
    volume: percent =>
      command('PUT', '/me/player/volume', {
        query: {volume_percent: Math.min(100, Math.max(0, Math.round(percent)))},
      }),
    transfer,
    like: async (trackId, saved) => {
      await send(saved ? 'PUT' : 'DELETE', '/me/tracks', {query: {ids: trackId}});
      savedSongs.set(trackId, saved);
    },
    queue: async () => toQueue((await get('/me/player/queue')) ?? {}),
    devices,
    playlists: async () => {
      userId ??= ((await get('/me')) as {id: string}).id;

      return toPlaylists(await get('/me/playlists', {limit: 50}), userId);
    },
    find: async song => {
      const songs = sameSongs(await get('/search', songQuery(song)), song);
      if (!songs.length) return null;

      const ids = songs.map(({id}) => id).join(',');
      const found = likedFirst(songs, (await get('/me/tracks/contains', {ids})) as boolean[], song);
      if (found) savedSongs.set(found.id, found.saved);

      return found;
    },
    logout: async () => forgetLogin(),
    lyrics: async () => {
      const {track} = await state();

      if (!track) throw new Error('Nothing is playing');

      const song = {artist: track.artists.split(',')[0].trim(), title: track.name, durationMs: track.durationMs};
      let response: Response;

      try {
        response = await fetch(lrclibSearchUrl(song), {signal: timeoutSignal(TIMEOUT_MS)});
      } catch {
        throw new Unreachable('LRCLIB unreachable: check the connection');
      }

      if (!response.ok) throw new Error(`LRCLIB: search failed (HTTP ${response.status})`);

      const found = fromLrclib((await response.json()) as LrclibHit[], song);

      return found && {trackId: track.id, ...found};
    },
  };
};
