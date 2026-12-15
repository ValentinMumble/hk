import {get} from './http.js';
import {cleanTitle, fromLrclib, lrclibSearchUrl, matchScore, type LrclibHit} from './lrclib.js';
import type {Lyrics, LyricsResult, Song} from './types.js';

/**
 * Lyrics from LRCLIB first: an open database with time-coded lines and no key. Genius is the fallback when a token
 * is set: its API finds the song and the song page holds the text (Genius does not serve lyrics through its API), so
 * the page is fetched and its lyrics blocks extracted.
 */
const GENIUS_API = 'https://api.genius.com';
const CACHE_SIZE = 10;
const NOT_FOUND = 'No lyrics found for this song';

export type Hit = {result: {title: string; url: string; primary_artist: {name: string}}};
/** The Genius hit to use, or null when no hit is this song by this artist. Exported for tests. */
export const pickHit = (hits: Hit[], artist: string, title: string): Hit | null => {
  let best: Hit | null = null;
  let bestScore = 0;

  for (const hit of hits) {
    const score = matchScore(hit.result.primary_artist.name, hit.result.title, artist, title);

    if (score > bestScore) {
      best = hit;
      bestScore = score;
    }
  }

  return best;
};

const decodeEntities = (value: string) =>
  value
    .replace(/&#x([0-9a-f]+);/gi, (_match, hex: string) => String.fromCodePoint(Number.parseInt(hex, 16)))
    .replace(/&#(\d+);/g, (_match, code: string) => String.fromCodePoint(Number(code)))
    .replace(/&quot;/g, '"')
    .replace(/&#?apos;|&#39;/g, "'")
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&nbsp;/g, ' ');

const DIV_TAG = /<\/?div\b[^>]*>/g;

/** Inner HTML of the div whose opening tag starts at `openStart`, and the index after its closing tag. */
const balancedDiv = (html: string, openStart: number): {inner: string; end: number} | null => {
  DIV_TAG.lastIndex = openStart;
  let depth = 0;
  let innerStart = -1;
  let match: RegExpExecArray | null;

  while ((match = DIV_TAG.exec(html))) {
    if (match[0].startsWith('</')) {
      depth -= 1;
      if (0 === depth) return {inner: html.slice(innerStart, match.index), end: DIV_TAG.lastIndex};
    } else {
      depth += 1;
      if (1 === depth) innerStart = DIV_TAG.lastIndex;
    }
  }

  return null;
};

/** Genius nests header and footer chrome in divs inside the lyrics container; the lyrics themselves are not in divs. */
const dropNestedDivs = (html: string): string => {
  let result = html;
  let openStart = result.indexOf('<div');

  while (-1 !== openStart) {
    const block = balancedDiv(result, openStart);

    if (!block) break;

    result = result.slice(0, openStart) + result.slice(block.end);
    openStart = result.indexOf('<div', openStart);
  }

  return result;
};

/** Lyrics text from a Genius song page. Exported for tests. */
export const extractLyrics = (html: string): string => {
  const blocks: string[] = [];
  const container = /<div\b[^>]*data-lyrics-container="true"[^>]*>/g;
  let match: RegExpExecArray | null;

  while ((match = container.exec(html))) {
    const block = balancedDiv(html, match.index);

    if (!block) break;

    blocks.push(dropNestedDivs(block.inner));
    container.lastIndex = block.end;
  }

  if (0 === blocks.length) return '';

  return decodeEntities(
    blocks
      .join('\n')
      .replace(/<br\s*\/?>/gi, '\n')
      .replace(/<[^>]+>/g, ''),
  )
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
};

const searchLrclib = async (song: Song, userAgent: string): Promise<LrclibHit[]> => {
  const search = await get(lrclibSearchUrl(song), {'user-agent': userAgent});

  if (search.status >= 400) throw new Error(`LRCLIB: search failed (HTTP ${search.status})`);

  return JSON.parse(search.body) as LrclibHit[];
};

/** Lyrics from Genius, or null when it has no such song or no words on its page. */
const fromGenius = async (token: string, {artist, title}: Song): Promise<LyricsResult | null> => {
  const query = encodeURIComponent(`${cleanTitle(artist)} ${cleanTitle(title)}`);
  const search = await get(`${GENIUS_API}/search?q=${query}`, {authorization: `Bearer ${token}`});

  if (search.status >= 400) throw new Error(`Genius: search failed (HTTP ${search.status})`);

  const hits = (JSON.parse(search.body) as {response?: {hits?: Hit[]}}).response?.hits ?? [];
  const hit = pickHit(hits, artist, title);

  if (!hit) return null;

  const page = await get(hit.result.url, {'user-agent': 'Mozilla/5.0 (hk agent)'});
  const lyrics = extractLyrics(page.body);

  if (!lyrics) return null;

  return {
    title: hit.result.title,
    artist: hit.result.primary_artist.name,
    source: 'Genius',
    url: hit.result.url,
    lyrics,
    synced: null,
    instrumental: false,
  };
};

export const createLyrics = ({geniusToken, userAgent}: {geniusToken: string | null; userAgent: string}): Lyrics => {
  // null marks a song no source has lyrics for, so the app does not search again each time it asks
  const cache = new Map<string, LyricsResult | null>();
  const remember = (key: string, result: LyricsResult | null) => {
    cache.set(key, result);
    if (cache.size > CACHE_SIZE) cache.delete(cache.keys().next().value as string);
  };

  return {
    lookup: async song => {
      const key = `${song.artist}|${song.title}`.toLowerCase();
      const cached = cache.get(key);

      if (cached) return cached;
      if (null === cached) throw new Error(NOT_FOUND);

      // When LRCLIB is down, Genius still answers, but that answer is not kept: the next try may get timed lines
      let isLrclibUp = true;
      const hits = await searchLrclib(song, userAgent).catch(() => {
        isLrclibUp = false;

        return [];
      });
      const result = fromLrclib(hits, song) ?? (geniusToken ? await fromGenius(geniusToken, song) : null);

      if (isLrclibUp) remember(key, result);
      if (!result) throw new Error(NOT_FOUND);

      return result;
    },
  };
};
