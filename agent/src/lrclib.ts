import type {LyricsLine, LyricsResult, Song} from './types.js';

/**
 * Finding a song in LRCLIB's search results, shared by the agent and the web app (which asks LRCLIB itself once signed in
 * to Spotify): nothing here may use Node.
 */
/** Time-coded lines only line up with a recording of the same length, give or take this. */
const SYNC_TOLERANCE_S = 3;

export type LrclibHit = {
  id: number;
  trackName: string;
  artistName: string;
  duration: number;
  instrumental: boolean;
  plainLyrics: string | null;
  syncedLyrics: string | null;
};

/** Lowercase, no accents, no punctuation, no leading "the": enough to compare names loosely. */
export const normalize = (value: string) =>
  value
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/^the\s+/, '')
    .replace(/&/g, ' and ')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();

/** Version notes such as "(feat. X)" or "- 2011 Remaster", which confuse searches and comparisons. */
export const withoutVersionNotes = (value: string) =>
  value
    .replace(/\s*[([].*?(feat|\bwith\b|\bft\b|remaster|version|edit|mix|live|mono|stereo|deluxe).*?[)\]]/gi, '')
    .replace(/\s+-\s+.*(remaster|version|edit|mix|live|mono|stereo|deluxe).*$/i, '')
    .replace(/\s+/g, ' ')
    .trim();

/** Strip accents and the version notes. */
export const cleanTitle = (value: string) => withoutVersionNotes(value.normalize('NFD').replace(/[̀-ͯ]/g, ''));

/** Same as normalize, with version notes removed first. */
const loose = (value: string) => normalize(cleanTitle(value));

/** Whole-word containment either way, so "Daft Punk" matches "Daft Punk & Pharrell" but "Air" not "Fairground". */
const overlaps = (left: string, right: string) =>
  Boolean(left && right) && (` ${left} `.includes(` ${right} `) || ` ${right} `.includes(` ${left} `));

/** Title without any bracketed part, for "Song (with X)" against "Song", or "(Pts. 1-5)" against "(Parts I-V)". */
const bare = (value: string) => normalize(value.replace(/\s*[([].*?[)\]]/g, ''));

/**
 * How well a found song matches the wanted one: 3 for the same title, 2 once version notes are removed, 1 once every
 * bracketed part is removed, 0 for another title or another artist. Both must match: searches always return
 * something, and another song's lyrics (even by the same artist) are worse than none.
 */
export const matchScore = (foundArtist: string, foundTitle: string, artist: string, title: string) => {
  if (!overlaps(loose(foundArtist), loose(artist))) return 0;
  if (normalize(foundTitle) === loose(title)) return 3;
  if (loose(foundTitle) === loose(title)) return 2;

  const wantedBare = bare(cleanTitle(title));

  return wantedBare && bare(foundTitle) === wantedBare ? 1 : 0;
};

/** LRCLIB's search for a song, without its version notes. */
export const lrclibSearchUrl = ({artist, title}: Song) =>
  `https://lrclib.net/api/search?${new URLSearchParams({artist_name: artist, track_name: withoutVersionNotes(title)})}`;

const TIME_TAG = /\[(\d+):(\d+(?:\.\d+)?)\]/g;

/** "[01:02.34] words" lines to time-coded lines, in order. Tags such as "[ar: …]" are skipped. Exported for tests. */
export const parseSynced = (text: string): LyricsLine[] => {
  const lines: LyricsLine[] = [];

  for (const raw of text.split(/\r?\n/)) {
    const words = raw.replace(TIME_TAG, '').trim();

    for (const [, minutes, seconds] of raw.matchAll(TIME_TAG)) {
      lines.push({timeMs: Math.round((Number(minutes) * 60 + Number(seconds)) * 1000), text: words});
    }
  }

  return lines.sort((left, right) => left.timeMs - right.timeMs);
};

/**
 * Lyrics from LRCLIB search hits, or null when none is this song. Time-coded lines come from the hit whose length is
 * closest to the recording's, within a few seconds; otherwise the plain words of the closest hit. Exported for tests.
 */
export const fromLrclib = (hits: LrclibHit[], {artist, title, durationMs}: Song): LyricsResult | null => {
  const gap = (hit: LrclibHit) => (undefined === durationMs ? Infinity : Math.abs(hit.duration - durationMs / 1000));
  const matching = hits
    .filter(hit => matchScore(hit.artistName, hit.trackName, artist, title) > 0)
    .sort((left, right) => gap(left) - gap(right));
  const timed = matching.find(hit => hit.syncedLyrics && gap(hit) <= SYNC_TOLERANCE_S);
  const closest = timed ?? matching[0];

  if (!closest) return null;

  const base = {
    title: closest.trackName,
    artist: closest.artistName,
    source: 'LRCLIB' as const,
    url: `https://lrclib.net/tracks/${closest.id}`,
  };

  if (timed?.syncedLyrics) {
    const synced = parseSynced(timed.syncedLyrics);

    return {
      ...base,
      lyrics: timed.plainLyrics ?? synced.map(line => line.text).join('\n'),
      synced,
      instrumental: false,
    };
  }

  if (closest.instrumental) return {...base, lyrics: '', synced: null, instrumental: true};

  const worded = matching.find(hit => hit.plainLyrics || hit.syncedLyrics);
  const words =
    worded?.plainLyrics ??
    (worded?.syncedLyrics
      ? parseSynced(worded.syncedLyrics)
          .map(line => line.text)
          .join('\n')
      : '');

  return words ? {...base, lyrics: words, synced: null, instrumental: false} : null;
};
