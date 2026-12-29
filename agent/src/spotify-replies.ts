import {matchScore, withoutVersionNotes} from './lrclib.js';
import type {FoundTrack, PlaybackState, SongNames, SpotifyDevice, SpotifyPlaylist, SpotifyTrack} from './types.js';

/**
 * Spotify's replies trimmed down to what the app shows, shared by the agent and the web app (which asks Spotify itself
 * once signed in): nothing here may use Node.
 */
export const SPOTIFY_SCOPES = [
  'user-read-playback-state',
  'user-modify-playback-state',
  'user-read-currently-playing',
  'playlist-read-private',
  'user-library-read',
  'user-library-modify',
];

const joinArtists = (artists: Array<{name: string}> | undefined) =>
  (artists ?? []).map(artist => artist.name).join(', ');

const smallestImage = (images: Array<{url: string; width?: number}> | undefined, minWidth: number): string | null => {
  const sorted = [...(images ?? [])].sort((left, right) => (left.width ?? 0) - (right.width ?? 0));

  return (sorted.find(image => (image.width ?? 0) >= minWidth) ?? sorted[sorted.length - 1])?.url ?? null;
};

export type RawTrack = {
  id: string;
  uri: string;
  name: string;
  duration_ms: number;
  artists?: Array<{name: string}>;
  album?: {name: string; uri?: string; images?: Array<{url: string; width?: number}>};
};

export const toTrack = (raw: RawTrack): SpotifyTrack => ({
  id: raw.id,
  uri: raw.uri,
  name: raw.name,
  artists: joinArtists(raw.artists),
  album: raw.album?.name ?? '',
  albumUri: raw.album?.uri,
  artwork: smallestImage(raw.album?.images, 300),
});

/** Spotify's search for one song, by its names. */
export const songQuery = ({title, artist}: SongNames) => ({
  q: `track:${withoutVersionNotes(title)} artist:${artist}`,
  type: 'track',
  limit: 10,
});

/** The songs found that are this one: a search always finds something. */
export const sameSongs = (raw: unknown, {title, artist}: SongNames): SpotifyTrack[] =>
  ((raw as {tracks?: {items?: Array<RawTrack | null>}} | null)?.tracks?.items ?? [])
    .filter((item): item is RawTrack => Boolean(item?.id))
    .map(toTrack)
    .filter(track => matchScore(track.artists, track.name, artist, title) > 0);

/** The asked album, among those the songs are on; null when it is none of them. */
const albumOf = (songs: SpotifyTrack[], {artist, album}: SongNames): string | null => {
  const scores = songs.map(song => (album && song.albumUri ? matchScore(song.artists, song.album, artist, album) : 0));
  const best = Math.max(0, ...scores);

  return best ? (songs[scores.findIndex(score => score === best)].albumUri ?? null) : null;
};

/** A song comes out on several albums: the one in Liked Songs if any, else the first. */
export const likedFirst = (songs: SpotifyTrack[], areSaved: boolean[], asked: SongNames): FoundTrack | null => {
  const at = Math.max(0, areSaved.indexOf(true));

  return songs.length ? {...songs[at], saved: areSaved[at] ?? false, foundAlbumUri: albumOf(songs, asked)} : null;
};

/** Trim Spotify's playback object down to what the app shows. Exported for tests. */
export const toPlaybackState = (raw: unknown): PlaybackState => {
  const empty: PlaybackState = {
    isPlaying: false,
    progressMs: 0,
    readAt: Date.now(),
    shuffle: false,
    repeat: 'off',
    device: null,
    track: null,
    contextUri: null,
  };

  if (!raw || 'object' !== typeof raw) return empty;

  const state = raw as {
    is_playing?: boolean;
    progress_ms?: number | null;
    shuffle_state?: boolean;
    repeat_state?: PlaybackState['repeat'];
    device?: {id: string; name: string; volume_percent?: number | null} | null;
    item?: (RawTrack & {type?: string}) | null;
    context?: {uri: string} | null;
  };

  return {
    ...empty,
    isPlaying: state.is_playing ?? false,
    progressMs: state.progress_ms ?? 0,
    shuffle: state.shuffle_state ?? false,
    repeat: state.repeat_state ?? 'off',
    device: state.device
      ? {id: state.device.id, name: deviceName(state.device.name), volume: state.device.volume_percent ?? 0}
      : null,
    track:
      state.item && 'track' === (state.item.type ?? 'track')
        ? {...toTrack(state.item), durationMs: state.item.duration_ms, saved: false}
        : null,
    contextUri: state.context?.uri ?? null,
  };
};

/** The work Mac calls itself by its owner and its serial number (Some-Name-AB12CD34EF): it has a nicer name here. */
export const deviceName = (name: string) => (/-(?=[A-Z]*\d)[A-Z\d]{10}$/.test(name) ? 'MacMumble Pro' : name);

export const toDevices = (raw: unknown): SpotifyDevice[] => {
  const reply = raw as {
    devices?: Array<{id: string; name: string; is_active: boolean; volume_percent?: number | null}>;
  };

  return (reply.devices ?? []).map(device => ({
    id: device.id,
    name: deviceName(device.name),
    isActive: device.is_active,
    volume: device.volume_percent ?? 0,
  }));
};

/** The playlists, after Liked Songs: not a playlist, but the "collection" context plays it. */
export const toPlaylists = (raw: unknown, userId: string): SpotifyPlaylist[] => {
  const reply = raw as {
    items?: Array<{id: string; uri: string; name: string; images?: Array<{url: string; width?: number}>} | null>;
  };
  const playlists = (reply.items ?? [])
    .filter((item): item is NonNullable<typeof item> => null !== item)
    .map(item => ({id: item.id, uri: item.uri, name: item.name, image: smallestImage(item.images, 60)}));

  return [{id: 'liked', uri: `spotify:user:${userId}:collection`, name: '💚 Liked Songs', image: null}, ...playlists];
};

export const toQueue = (raw: unknown): SpotifyTrack[] =>
  ((raw as {queue?: RawTrack[]}).queue ?? [])
    .filter(item => item && item.id)
    .slice(0, 30)
    .map(toTrack);
