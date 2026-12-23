import {get} from './http.js';
import {normalize, withoutVersionNotes} from './lrclib.js';

/**
 * Songs that go with a given one, from Deezer's public API (no key). It stands in for Spotify's recommendations, which
 * Spotify closed to apps in development mode, and for Last.fm's, kept for its Pro subscribers since December 2026.
 * Deezer has a radio per artist, not per song: songs by the artist and by similar ones, other ones each time.
 */
const API = 'https://api.deezer.com';
/** More than a radio needs: many are by the artist itself, and Spotify lacks a few. */
const RADIO_LIMIT = 60;

/** A song to look up on Spotify. */
export type SimilarSong = {artist: string; title: string};

type Artist = {id: number; name: string; nb_fan?: number};
type Song = {title: string; title_short?: string; artist: Artist};
/** Deezer answers 200 even when it refuses, with an error in place of the data. */
type Reply<Item> = {data?: Item[]; error?: {message?: string}};

/** Names in other alphabets have nothing left once normalized: compared as they are. */
const nameKey = (value: string) => normalize(value) || value.trim().toLowerCase();
const same = (left: string, right: string) => nameKey(left) === nameKey(right);

/**
 * The songs for a radio, in the order given: without the seed song itself, and at most `perArtist` songs by the same
 * artist so the mix stays varied. Exported for tests.
 */
export const pickRadioSongs = (
  songs: SimilarSong[],
  seed: {artist: string; title: string},
  {max = 30, perArtist = 2} = {},
): SimilarSong[] => {
  const counts = new Map<string, number>();
  const picked: SimilarSong[] = [];

  for (const song of songs) {
    if (picked.length >= max) break;
    if (same(song.artist, seed.artist) && same(song.title, seed.title)) continue;

    const key = nameKey(song.artist);
    const count = counts.get(key) ?? 0;

    if (count >= perArtist) continue;

    counts.set(key, count + 1);
    picked.push(song);
  }

  return picked;
};

export const createDeezer = (userAgent: string) => {
  const call = async <Item>(route: string, query: Record<string, string>): Promise<Item[]> => {
    const reply = await get(`${API}/${route}?${new URLSearchParams(query)}`, {'user-agent': userAgent});

    if (reply.status >= 400) throw new Error(`Deezer: HTTP ${reply.status}`);

    const {data, error} = JSON.parse(reply.body) as Reply<Item>;

    if (!data) throw new Error(`Deezer: ${error?.message ?? 'no answer'}`);

    return data;
  };

  /** Bands can share a name: the one with this song, else the one with the most fans. */
  const findArtist = async (name: string, title: string): Promise<Artist | undefined> => {
    const unquoted = (value: string) => value.replace(/"/g, '');
    const q = `artist:"${unquoted(name)}" track:"${unquoted(title)}"`;
    const songs = await call<Song>('search', {q, limit: '10'});
    const song = songs.find(found => same(found.artist.name, name));

    if (song) return song.artist;

    const artists = await call<Artist>('search/artist', {q: name, limit: '15'});

    return artists
      .filter(artist => same(artist.name, name))
      .sort((first, second) => (second.nb_fan ?? 0) - (first.nb_fan ?? 0))[0];
  };

  return {
    similarSongs: async (artist: string, title: string): Promise<SimilarSong[]> => {
      const found = await findArtist(artist, title);

      if (!found) return [];

      const songs = await call<Song>(`artist/${found.id}/radio`, {limit: String(RADIO_LIMIT)});

      return songs.map(song => ({
        artist: song.artist.name,
        title: withoutVersionNotes(song.title_short || song.title),
      }));
    },
  };
};
